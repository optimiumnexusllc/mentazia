/**
 * One order can reach Mentazia twice: from the store (Shopify webhook, WooCommerce plugin) and from GA4. Orders
 * that share an id hash are one sale, kept once from the most trustworthy source, with the attribution of the
 * others filling what it lacks. GA4 revenue without a transaction id can't be matched: while a store is
 * connected it is left out of the totals (and shown apart), since it may be the same sales again.
 */

import type { OrderSource } from "./orders";

export interface StoredOrder {
	id: string;
	source: OrderSource;
	orderKey: string;
	matchKeys: string[];
	occurredAt: Date;
	currency: string;
	amount: number;
	status: string;
	lastAssistant: string | null;
	firstAssistant: string | null;
	landingPath: string | null;
	evidence: string | null;
	refunds: { amount: number; currency: string | null }[];
}

export interface DedupedOrder extends StoredOrder {
	/** The other sources that reported this sale. */
	alsoIn: OrderSource[];
	/** How many other records of this sale were merged into it. */
	copies: number;
}

export interface DedupeResult {
	orders: DedupedOrder[];
	duplicates: number;
	/** GA4 sales with no transaction id, left out because a store is connected. */
	unmatched: StoredOrder[];
}

/** Most trustworthy first: the store itself, then GA4. */
export const SOURCE_ORDER: readonly OrderSource[] = ["shopify", "woocommerce", "ga4"];
const rank = (source: OrderSource) => SOURCE_ORDER.indexOf(source);

/** A GA4 row stored without a transaction id: its only key is its own. */
export const UNMATCHABLE_PREFIX = "agg:";

function merged(kept: DedupedOrder, other: StoredOrder): DedupedOrder {
	return {
		...kept,
		lastAssistant: kept.lastAssistant ?? other.lastAssistant,
		evidence: kept.lastAssistant ? kept.evidence : (other.evidence ?? kept.evidence),
		firstAssistant: kept.firstAssistant ?? other.firstAssistant,
		landingPath: kept.landingPath ?? other.landingPath,
		alsoIn: [...new Set([...kept.alsoIn, other.source])],
		copies: kept.copies + 1,
	};
}

export function dedupeOrders(orders: readonly StoredOrder[], options: { storeConnected: boolean }): DedupeResult {
	const ordered = [...orders].sort(
		(a, b) => rank(a.source) - rank(b.source) || a.occurredAt.getTime() - b.occurredAt.getTime(),
	);
	const kept: DedupedOrder[] = [];
	const byKey = new Map<string, number>();
	const unmatched: StoredOrder[] = [];
	let duplicates = 0;
	ordered.forEach((order) => {
		if (order.orderKey.startsWith(UNMATCHABLE_PREFIX) && options.storeConnected) {
			unmatched.push(order);
			return;
		}
		const index = order.matchKeys.map((key) => byKey.get(key)).find((found) => found !== undefined);
		if (index !== undefined) {
			kept[index] = merged(kept[index], order);
			duplicates += 1;
			return;
		}
		kept.push({ ...order, alsoIn: [], copies: 0 });
		order.matchKeys.forEach((key) => {
			byKey.set(key, kept.length - 1);
		});
	});
	return { orders: kept, duplicates, unmatched };
}
