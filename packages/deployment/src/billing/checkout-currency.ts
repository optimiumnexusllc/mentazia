/**
 * Which currency Stripe Checkout should charge in. When the customer picked a
 * currency on the pricing page, honor it, provided the plan's Stripe price has
 * that currency (a price without it would make Checkout fail). Otherwise send
 * nothing: Checkout then presents the local currency from the customer's IP.
 */

import { CURRENCY_COOKIE, type Currency, isCurrency } from "@workspace/config/currency";
import type Stripe from "stripe";

export function chosenCurrency(cookieHeader: string | null | undefined): Currency | null {
	if (!cookieHeader) return null;
	for (const part of cookieHeader.split(";")) {
		const [key, ...value] = part.trim().split("=");
		if (key === CURRENCY_COOKIE) {
			const currency = decodeURIComponent(value.join("="));
			return isCurrency(currency) ? currency : null;
		}
	}
	return null;
}

const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { at: number; currencies: Set<string> }>();

/** The currencies a price can be charged in, by lookup key or id; cached because Checkout is latency-sensitive. */
export async function priceCurrencies(
	stripe: Pick<Stripe, "prices">,
	price: { lookupKey?: string; priceId?: string },
	now = Date.now(),
): Promise<Set<string>> {
	const key = price.lookupKey ?? price.priceId ?? "";
	const hit = cache.get(key);
	if (hit && now - hit.at < CACHE_MS) return hit.currencies;
	let found: Stripe.Price | undefined;
	if (price.lookupKey) {
		const list = await stripe.prices.list({
			lookup_keys: [price.lookupKey],
			expand: ["data.currency_options"],
			limit: 1,
		});
		found = list.data[0];
	} else if (price.priceId) {
		found = await stripe.prices.retrieve(price.priceId, { expand: ["currency_options"] });
	}
	const currencies = new Set<string>(found ? [found.currency, ...Object.keys(found.currency_options ?? {})] : []);
	cache.set(key, { at: now, currencies });
	return currencies;
}

export async function checkoutCurrency(
	stripe: Pick<Stripe, "prices">,
	cookieHeader: string | null | undefined,
	price: { lookupKey?: string; priceId?: string },
): Promise<Currency | null> {
	const chosen = chosenCurrency(cookieHeader);
	if (!chosen) return null;
	try {
		const currencies = await priceCurrencies(stripe, price);
		return currencies.has(chosen) ? chosen : null;
	} catch {
		// Never block a checkout over a currency preference.
		return null;
	}
}

export function clearPriceCurrencyCache(): void {
	cache.clear();
}
