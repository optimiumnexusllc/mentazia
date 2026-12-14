/**
 * The premium slots add-on is a second item on the org's subscription, which
 * @better-auth/stripe doesn't manage, so this calls Stripe directly. Every
 * subscription webhook re-derives the stored quantity from the items, so
 * changes made anywhere converge.
 */

import { type BillingInterval, PREMIUM_ADDON_LOOKUP_KEYS } from "@workspace/config/plans";
import {
	catalogPriceKey,
	catalogPriceRole,
	type KnownCatalogPrices,
	knownCatalogPrices,
	type PriceLike,
} from "@workspace/lib/billing/catalog-prices";
import { db } from "@workspace/lib/db/db";
import { organizationSettings } from "@workspace/lib/db/schema";
import type Stripe from "stripe";
import { getStripeClient } from "./stripe-client";

export interface SubscriptionItemLike {
	id: string;
	quantity?: number | undefined;
	price: PriceLike & { recurring?: { interval?: string | null } | null };
}

/** By lookup key, price metadata or recorded price id, so an add-on item stays one after its price is replaced. */
export function isPremiumAddonItem(item: SubscriptionItemLike, known?: KnownCatalogPrices): boolean {
	return catalogPriceRole(catalogPriceKey(item.price, known))?.kind === "addon";
}

export function extractPremiumAddonQuantity(items: SubscriptionItemLike[], known?: KnownCatalogPrices): number {
	return items.filter((item) => isPremiumAddonItem(item, known)).reduce((sum, item) => sum + (item.quantity ?? 0), 0);
}

/** The add-on must share the base item's interval: Stripe rejects mixed-interval subscriptions. */
export function baseItemInterval(items: SubscriptionItemLike[], known?: KnownCatalogPrices): BillingInterval {
	const base = items.find((item) => !isPremiumAddonItem(item, known));
	return base?.price.recurring?.interval === "year" ? "annual" : "monthly";
}

/** An unreadable table only loses the id fallback: lookup keys and metadata still recognize the add-on. */
async function knownPrices(): Promise<KnownCatalogPrices> {
	return knownCatalogPrices().catch((error: unknown) => {
		console.error("[billing] catalog prices unavailable:", error instanceof Error ? error.message : error);
		return new Map<string, string>();
	});
}

/** Upserts, because most orgs have no settings row. */
export async function savePremiumAddonQuantity(organizationId: string, quantity: number): Promise<void> {
	await db
		.insert(organizationSettings)
		.values({ organizationId, premiumAddonQuantity: quantity })
		.onConflictDoUpdate({
			target: organizationSettings.organizationId,
			set: { premiumAddonQuantity: quantity, updatedAt: new Date() },
		});
}

export async function syncPremiumAddonFromSubscription(
	organizationId: string,
	stripeSubscription: Pick<Stripe.Subscription, "items">,
): Promise<void> {
	const items = stripeSubscription.items.data;
	await savePremiumAddonQuantity(organizationId, extractPremiumAddonQuantity(items, await knownPrices()));
}

/** The caller checks authorization and that the org's plan sells the add-on. */
export async function setPremiumAddonQuantity(input: {
	stripeSubscriptionId: string;
	organizationId: string;
	quantity: number;
}): Promise<number> {
	const quantity = Math.floor(input.quantity);
	if (quantity < 0 || !Number.isFinite(quantity)) {
		throw new Error("Add-on quantity must be a non-negative integer");
	}

	const stripe = getStripeClient();
	const subscription = await stripe.subscriptions.retrieve(input.stripeSubscriptionId);
	const items = subscription.items.data;
	const known = await knownPrices();
	const existing = items.find((item) => isPremiumAddonItem(item, known));

	if (quantity === 0) {
		if (existing) {
			await stripe.subscriptionItems.del(existing.id, { proration_behavior: "create_prorations" });
		}
	} else if (existing) {
		if ((existing.quantity ?? 0) !== quantity) {
			await stripe.subscriptionItems.update(existing.id, {
				quantity,
				proration_behavior: "create_prorations",
			});
		}
	} else {
		const lookupKey = PREMIUM_ADDON_LOOKUP_KEYS[baseItemInterval(items, known)];
		const prices = await stripe.prices.list({ lookup_keys: [lookupKey], limit: 1 });
		const price = prices.data[0];
		if (!price) {
			throw new Error(
				`Stripe price with lookup key "${lookupKey}" not found — run packages/deployment/scripts/bootstrap-stripe.ts against this Stripe account`,
			);
		}
		await stripe.subscriptionItems.create({
			subscription: subscription.id,
			price: price.id,
			quantity,
			proration_behavior: "create_prorations",
		});
	}

	// The webhook writes this too; writing it now shows the change immediately.
	await savePremiumAddonQuantity(input.organizationId, quantity);
	return quantity;
}
