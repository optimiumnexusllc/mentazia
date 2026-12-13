import {
	type BillingInterval,
	PLAN_KEYS,
	PREMIUM_ADDON_LOOKUP_KEYS,
	stripePlanLookupKey,
} from "@workspace/config/plans";
import type Stripe from "stripe";

// https://docs.stripe.com/api/prices/list: "You can specify up to 10 lookup_keys."
export const STRIPE_LOOKUP_KEYS_PER_LIST = 10;

const INTERVALS: BillingInterval[] = ["monthly", "annual"];

/** Every price checkout resolves by lookup key: each paid plan and interval, and the premium add-on. */
export function catalogLookupKeys(): string[] {
	return [
		...PLAN_KEYS.flatMap((plan) => INTERVALS.map((interval) => stripePlanLookupKey(plan, interval))),
		...INTERVALS.map((interval) => PREMIUM_ADDON_LOOKUP_KEYS[interval]),
	];
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
	const out: T[][] = [];
	for (let start = 0; start < items.length; start += size) out.push(items.slice(start, start + size));
	return out;
}

/** The active prices carrying these lookup keys, in as many list calls as Stripe's cap requires. */
export async function pricesByLookupKey(
	stripe: Stripe,
	lookupKeys: readonly string[],
	expand: string[] = [],
): Promise<Stripe.Price[]> {
	const pages = await Promise.all(
		chunk(lookupKeys, STRIPE_LOOKUP_KEYS_PER_LIST).map((keys) =>
			stripe.prices.list({ lookup_keys: keys, limit: 100, active: true, ...(expand.length ? { expand } : {}) }),
		),
	);
	return pages.flatMap((page) => page.data);
}
