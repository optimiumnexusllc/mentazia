/**
 * Which plan or add-on a Stripe price bills for. Checkout finds the current price by lookup key, but a new amount
 * moves the key to a new price and existing subscribers stay on the old one, which then has no key. Every price
 * the catalog sync makes carries the key in its metadata, and every catalog price it sees is recorded here by
 * id before its key can move, so those subscribers are still recognized.
 */

import {
	type BillingInterval,
	type PaidPlanKey,
	PLAN_KEYS,
	PREMIUM_ADDON_LOOKUP_KEYS,
	stripePlanLookupKey,
} from "@workspace/config/plans";
import { db } from "../db/db";
import { billingCatalogPrices } from "../db/schema-billing";

/** The price metadata key holding the catalog lookup key the price was made for. */
export const PRICE_KEY_METADATA = "elmo_price_key";

const INTERVALS: readonly BillingInterval[] = ["monthly", "annual"];

export type CatalogPriceRole =
	| { kind: "plan"; plan: PaidPlanKey; interval: BillingInterval }
	| { kind: "addon"; interval: BillingInterval };

const ROLES: ReadonlyMap<string, CatalogPriceRole> = new Map<string, CatalogPriceRole>([
	...PLAN_KEYS.flatMap((plan) =>
		INTERVALS.map(
			(interval) =>
				[stripePlanLookupKey(plan, interval), { kind: "plan", plan, interval }] as [string, CatalogPriceRole],
		),
	),
	...INTERVALS.map(
		(interval) => [PREMIUM_ADDON_LOOKUP_KEYS[interval], { kind: "addon", interval }] as [string, CatalogPriceRole],
	),
]);

export function catalogPriceRole(priceKey: string | null | undefined): CatalogPriceRole | null {
	return priceKey ? (ROLES.get(priceKey) ?? null) : null;
}

export interface PriceLike {
	id?: string | null;
	lookup_key?: string | null;
	metadata?: Record<string, string> | null;
}

/** Price id → catalog key, as recorded by the sync. */
export type KnownCatalogPrices = ReadonlyMap<string, string>;

/** The catalog key of a price: its lookup key, else the key in its metadata, else the one recorded for its id. */
export function catalogPriceKey(price: PriceLike, known?: KnownCatalogPrices): string | null {
	const candidates = [price.lookup_key, price.metadata?.[PRICE_KEY_METADATA], price.id ? known?.get(price.id) : null];
	return candidates.find((candidate): candidate is string => catalogPriceRole(candidate) !== null) ?? null;
}

export interface CatalogPriceRecord {
	stripePriceId: string;
	priceKey: string;
	livemode: boolean;
}

/** Idempotent: a price id keeps the key it was first recorded with. */
export async function recordCatalogPrices(records: readonly CatalogPriceRecord[]): Promise<void> {
	const valid = records.filter((record) => catalogPriceRole(record.priceKey) !== null);
	if (valid.length === 0) return;
	await db
		.insert(billingCatalogPrices)
		.values(valid)
		.onConflictDoNothing({ target: billingCatalogPrices.stripePriceId });
}

export async function knownCatalogPrices(): Promise<Map<string, string>> {
	const rows = await db
		.select({ id: billingCatalogPrices.stripePriceId, key: billingCatalogPrices.priceKey })
		.from(billingCatalogPrices);
	return new Map(rows.map((row) => [row.id, row.key]));
}
