/**
 * Provisions a Stripe account (test or live) with the plans.ts catalog. Safe to
 * re-run: only missing lookup keys are created. Stripe prices are immutable, so
 * a changed amount gets a new price and the lookup key moves to it; existing
 * subscriptions keep their old price.
 *
 * Usage:
 *   STRIPE_SECRET_KEY=sk_test_... pnpm -C packages/deployment exec tsx scripts/bootstrap-stripe.ts
 */

import {
	CURRENCIES,
	type Currency,
	planPrice,
	premiumAddonPrice,
	priceFor,
	stripeUnitAmount,
} from "@workspace/config/currency";
import {
	type BillingInterval,
	PLAN_KEYS,
	PLANS,
	PREMIUM_ADDON_ANNUAL_USD,
	PREMIUM_ADDON_LOOKUP_KEYS,
	PREMIUM_ADDON_MONTHLY_USD,
	stripePlanLookupKey,
} from "@workspace/config/plans";
import Stripe from "stripe";
import { pricesByLookupKey } from "../src/billing/catalog";

interface DesiredPrice {
	lookupKey: string;
	productName: string;
	productKey: string;
	unitAmountUsd: number;
	interval: "month" | "year";
	/** The same price in the other currencies Checkout can present (euros, CFA francs). */
	local: Partial<Record<Currency, number>>;
}

/** Every non-dollar currency, in Stripe's minor units. */
function localAmounts(amountIn: (currency: Currency) => number): Partial<Record<Currency, number>> {
	const local: Partial<Record<Currency, number>> = {};
	for (const currency of CURRENCIES) {
		if (currency !== "usd") local[currency] = stripeUnitAmount(amountIn(currency), currency);
	}
	return local;
}

function currencyOptions(local: DesiredPrice["local"]) {
	return Object.fromEntries(Object.entries(local).map(([currency, amount]) => [currency, { unit_amount: amount }]));
}

function desiredCatalog(): DesiredPrice[] {
	const prices: DesiredPrice[] = [];
	for (const key of PLAN_KEYS) {
		const plan = PLANS[key];
		const entries: [BillingInterval, number, "month" | "year"][] = [
			["monthly", plan.monthlyPriceUsd, "month"],
			["annual", plan.annualPriceUsd, "year"],
		];
		for (const [interval, usd, stripeInterval] of entries) {
			prices.push({
				lookupKey: stripePlanLookupKey(key, interval),
				productName: `Mentazia ${plan.name}`,
				productKey: key,
				unitAmountUsd: usd,
				interval: stripeInterval,
				local: localAmounts((currency) => priceFor(planPrice(key, currency), interval)),
			});
		}
	}
	prices.push({
		lookupKey: PREMIUM_ADDON_LOOKUP_KEYS.monthly,
		productName: "Mentazia · Prompts premium supplémentaires",
		productKey: "premium-addon",
		unitAmountUsd: PREMIUM_ADDON_MONTHLY_USD,
		interval: "month",
		local: localAmounts((currency) => premiumAddonPrice(currency).monthly),
	});
	prices.push({
		lookupKey: PREMIUM_ADDON_LOOKUP_KEYS.annual,
		productName: "Mentazia · Prompts premium supplémentaires",
		productKey: "premium-addon",
		unitAmountUsd: PREMIUM_ADDON_ANNUAL_USD,
		interval: "year",
		local: localAmounts((currency) => premiumAddonPrice(currency).annual),
	});
	return prices;
}

async function main() {
	const key = process.env.STRIPE_SECRET_KEY;
	if (!key) {
		console.error("STRIPE_SECRET_KEY is required");
		process.exit(1);
	}
	const stripe = new Stripe(key);
	const catalog = desiredCatalog();

	const existingPrices = await pricesByLookupKey(
		stripe,
		catalog.map((p) => p.lookupKey),
		["data.currency_options"],
	);
	const existingByLookupKey = new Map(existingPrices.map((p) => [p.lookup_key, p]));

	const products = await stripe.products.list({ limit: 100, active: true });
	const productByKey = new Map(
		products.data.filter((p) => p.metadata.elmo_catalog_key).map((p) => [p.metadata.elmo_catalog_key, p]),
	);

	for (const desired of catalog) {
		const existing = existingByLookupKey.get(desired.lookupKey);
		if (existing) {
			// Currencies can be added to a live price; existing subscriptions are untouched.
			const missing = Object.entries(desired.local).filter(
				([currency, amount]) => existing.currency_options?.[currency]?.unit_amount !== amount,
			);
			if (missing.length > 0) {
				await stripe.prices.update(existing.id, { currency_options: currencyOptions(Object.fromEntries(missing)) });
				console.log(`~ ${desired.lookupKey} → ${existing.id} (+ ${missing.map(([c]) => c.toUpperCase()).join(", ")})`);
			} else {
				console.log(`= ${desired.lookupKey} → ${existing.id} (exists)`);
			}
			continue;
		}

		let product = productByKey.get(desired.productKey);
		if (!product) {
			product = await stripe.products.create({
				name: desired.productName,
				metadata: { elmo_catalog_key: desired.productKey },
			});
			productByKey.set(desired.productKey, product);
			console.log(`+ product ${desired.productName} → ${product.id}`);
		}

		const price = await stripe.prices.create({
			product: product.id,
			currency: "usd",
			unit_amount: Math.round(desired.unitAmountUsd * 100),
			recurring: { interval: desired.interval },
			currency_options: currencyOptions(desired.local),
			lookup_key: desired.lookupKey,
			transfer_lookup_key: true,
		});
		console.log(`+ ${desired.lookupKey} → ${price.id} ($${desired.unitAmountUsd}/${desired.interval})`);
	}

	console.log("\nStripe catalog is in sync with packages/config/src/plans.ts");
	console.log("Remember to configure the webhook endpoint: <APP_URL>/api/auth/stripe/webhook");
	console.log("Events: checkout.session.completed, customer.subscription.created,");
	console.log("        customer.subscription.updated, customer.subscription.deleted");
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
