/**
 * The revenue figures of one period, from deduplicated orders. Pure.
 *
 * - Last AI click: the order's own visit came from an assistant (referrer, utm_source, GA4 session source).
 * - First AI contact: the first visit Shopify's journey, WooCommerce's session or GA4's first user source saw
 *   came from an assistant, whatever the last one was. Only where the source records it.
 * - Revenue is net of refunds and counted on the order's day; pending, cancelled and test orders are left out.
 * - Amounts are converted to the reporting currency with a dated rate; without one they stay apart.
 */

import type { DedupedOrder } from "./dedupe";
import type { RateBook, RateUse } from "./fx";

export interface Money {
	/** In the reporting currency. */
	amount: number;
	/** Amounts no dated rate could convert, by currency, never added together. */
	unconverted: Record<string, number>;
}

export interface Bucket {
	orders: number;
	revenue: Money;
	/** Average order value over the converted orders; null without any. */
	aov: number | null;
}

export interface AssistantRevenue extends Bucket {
	assistant: string;
}

export interface LandingRevenue extends Bucket {
	path: string;
	assistants: string[];
}

export interface PeriodRevenue {
	lastClick: Bucket;
	firstTouch: Bucket;
	/** First contact through an assistant, last visit from elsewhere: sales AI started and another channel closed. */
	assisted: Bucket;
	/** Every store order (Shopify, WooCommerce), for the share AI makes up; null without a store source. */
	store: Bucket | null;
	/** The part of the store's converted revenue whose last click came from an assistant; GA4-only sales left out. */
	storeShare: number | null;
	refunds: Money;
	byAssistant: AssistantRevenue[];
	byLanding: LandingRevenue[];
	daily: { day: string; amounts: Record<string, number> }[];
	ratesUsed: RateUse[];
}

/** Refunded orders count only in the refunds; pending, cancelled and test ones not at all. */
const REFUNDABLE = new Set(["paid", "refunded"]);
const STORE_SOURCES = new Set(["shopify", "woocommerce"]);
const DAY_LENGTH = 10;
const TOP_LANDING = 20;

export const emptyMoney = (): Money => ({ amount: 0, unconverted: {} });

interface Net {
	converted: number | null;
	original: { currency: string; amount: number };
	rates: RateUse[];
}

/** The order's amount minus its refunds, in the reporting currency when a rate exists for its day. */
export function netAmount(order: DedupedOrder, currency: string, book: RateBook): Net {
	const day = order.occurredAt.toISOString().slice(0, DAY_LENGTH);
	const sameCurrency = order.refunds
		.filter((refund) => !refund.currency || refund.currency === order.currency)
		.reduce((sum, refund) => sum + refund.amount, 0);
	const otherRefunds = order.refunds.filter((refund) => refund.currency && refund.currency !== order.currency);
	const net = Math.max(0, order.amount - sameCurrency);
	const main = book.convert(net, order.currency, currency, day);
	const others = otherRefunds.map((refund) => book.convert(refund.amount, refund.currency as string, currency, day));
	if (!main || others.some((other) => other === null)) {
		return { converted: null, original: { currency: order.currency, amount: net }, rates: [] };
	}
	const refunded = others.reduce((sum, other) => sum + (other?.amount ?? 0), 0);
	return {
		converted: Math.max(0, main.amount - refunded),
		original: { currency: order.currency, amount: net },
		rates: [...main.rates, ...others.flatMap((other) => other?.rates ?? [])],
	};
}

interface Tally {
	orders: number;
	converted: number;
	amount: number;
	unconverted: Record<string, number>;
}

const emptyTally = (): Tally => ({ orders: 0, converted: 0, amount: 0, unconverted: {} });

function add(tally: Tally, net: Net): Tally {
	if (net.converted !== null) {
		return { ...tally, orders: tally.orders + 1, converted: tally.converted + 1, amount: tally.amount + net.converted };
	}
	const { currency, amount } = net.original;
	return {
		...tally,
		orders: tally.orders + 1,
		unconverted: { ...tally.unconverted, [currency]: (tally.unconverted[currency] ?? 0) + amount },
	};
}

function bucket(tally: Tally): Bucket {
	return {
		orders: tally.orders,
		revenue: { amount: tally.amount, unconverted: tally.unconverted },
		aov: tally.converted > 0 ? tally.amount / tally.converted : null,
	};
}

function tallyBy<K extends string>(rows: { key: K; net: Net }[]): Map<K, Tally> {
	return rows.reduce(
		(map, row) => map.set(row.key, add(map.get(row.key) ?? emptyTally(), row.net)),
		new Map<K, Tally>(),
	);
}

const byRevenue = (a: Bucket, b: Bucket) => b.revenue.amount - a.revenue.amount || b.orders - a.orders;

function landingRows(rows: { order: DedupedOrder; net: Net }[]): LandingRevenue[] {
	const withPath = rows.filter((row) => row.order.landingPath);
	const tallies = tallyBy(withPath.map((row) => ({ key: row.order.landingPath as string, net: row.net })));
	const assistants = withPath.reduce(
		(map, row) =>
			map.set(
				row.order.landingPath as string,
				new Set([...(map.get(row.order.landingPath as string) ?? []), row.order.lastAssistant as string]),
			),
		new Map<string, Set<string>>(),
	);
	return [...tallies.entries()]
		.map(([path, tally]) => ({ path, ...bucket(tally), assistants: [...(assistants.get(path) ?? [])].sort() }))
		.sort(byRevenue)
		.slice(0, TOP_LANDING);
}

function dailyRows(rows: { order: DedupedOrder; net: Net }[]) {
	const days = rows
		.filter((row) => row.net.converted !== null)
		.reduce((map, row) => {
			const day = row.order.occurredAt.toISOString().slice(0, DAY_LENGTH);
			const amounts = map.get(day) ?? {};
			const key = row.order.lastAssistant as string;
			return map.set(day, { ...amounts, [key]: (amounts[key] ?? 0) + (row.net.converted ?? 0) });
		}, new Map<string, Record<string, number>>());
	return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, amounts]) => ({ day, amounts }));
}

function uniqueRates(nets: Net[]): RateUse[] {
	const seen = new Map(
		nets.flatMap((net) => net.rates).map((rate) => [`${rate.pair}|${rate.day}|${rate.source}`, rate]),
	);
	return [...seen.values()].sort((a, b) => a.pair.localeCompare(b.pair) || (a.day ?? "").localeCompare(b.day ?? ""));
}

function refundsOf(rows: { order: DedupedOrder }[], currency: string, book: RateBook): Money {
	return rows
		.flatMap(({ order }) => order.refunds.map((refund) => ({ refund, order })))
		.reduce((money, { refund, order }) => {
			const from = refund.currency ?? order.currency;
			const converted = book.convert(
				refund.amount,
				from,
				currency,
				order.occurredAt.toISOString().slice(0, DAY_LENGTH),
			);
			if (converted) return { ...money, amount: money.amount + converted.amount };
			return {
				...money,
				unconverted: { ...money.unconverted, [from]: (money.unconverted[from] ?? 0) + refund.amount },
			};
		}, emptyMoney());
}

function shareOf(part: Bucket, whole: Bucket): number | null {
	return whole.revenue.amount > 0 ? part.revenue.amount / whole.revenue.amount : null;
}

export function periodRevenue(orders: readonly DedupedOrder[], currency: string, book: RateBook): PeriodRevenue {
	const rows = orders
		.filter((order) => order.status === "paid")
		.map((order) => ({ order, net: netAmount(order, currency, book) }));
	const refundable = orders.filter((order) => REFUNDABLE.has(order.status) && order.lastAssistant);
	const ai = rows.filter((row) => row.order.lastAssistant);
	const first = rows.filter((row) => row.order.firstAssistant);
	const store = rows.filter((row) => STORE_SOURCES.has(row.order.source));
	const sum = (subset: typeof rows) => bucket(subset.reduce((tally, row) => add(tally, row.net), emptyTally()));
	const assistants = tallyBy(ai.map((row) => ({ key: row.order.lastAssistant as string, net: row.net })));
	return {
		lastClick: sum(ai),
		firstTouch: sum(first),
		assisted: sum(first.filter((row) => !row.order.lastAssistant)),
		store: store.length > 0 ? sum(store) : null,
		storeShare: shareOf(sum(store.filter((row) => row.order.lastAssistant)), sum(store)),
		refunds: refundsOf(
			refundable.map((order) => ({ order })),
			currency,
			book,
		),
		byAssistant: [...assistants.entries()]
			.map(([assistant, tally]) => ({ assistant, ...bucket(tally) }))
			.sort(byRevenue),
		byLanding: landingRows(ai),
		daily: dailyRows(ai),
		ratesUsed: uniqueRates(rows.map((row) => row.net)),
	};
}

// ── Costs and ROI ──────────────────────────────────────────────────────────

export interface MonthCost {
	month: string;
	/** In the reporting currency; null when it was entered in another currency with no rate. */
	total: number | null;
}

const MONTH_LENGTH = 7;
const MONTHS_PER_YEAR = 12;
const MS_PER_DAY = 86_400_000;

function monthsBetween(from: Date, to: Date): { month: string; days: number; length: number }[] {
	const start = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1);
	const count =
		(to.getUTCFullYear() - from.getUTCFullYear()) * MONTHS_PER_YEAR + to.getUTCMonth() - from.getUTCMonth() + 1;
	return Array.from({ length: Math.max(0, count) }, (_, i) => {
		const monthStart = new Date(start);
		monthStart.setUTCMonth(monthStart.getUTCMonth() + i);
		const monthEnd = new Date(monthStart);
		monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1);
		const overlap = Math.min(to.getTime(), monthEnd.getTime()) - Math.max(from.getTime(), monthStart.getTime());
		return {
			month: monthStart.toISOString().slice(0, MONTH_LENGTH),
			days: Math.max(0, overlap) / MS_PER_DAY,
			length: (monthEnd.getTime() - monthStart.getTime()) / MS_PER_DAY,
		};
	}).filter((m) => m.days > 0);
}

/** The cost of the period: each month's cost, prorated to the days of it the period covers. */
export function periodCost(costs: readonly MonthCost[], from: Date, to: Date): { amount: number; missing: string[] } {
	const byMonth = new Map(costs.map((cost) => [cost.month, cost.total]));
	return monthsBetween(from, to).reduce(
		(acc, m) => {
			const total = byMonth.get(m.month);
			if (total === undefined || total === null) return { ...acc, missing: [...acc.missing, m.month] };
			return { ...acc, amount: acc.amount + (total * m.days) / m.length };
		},
		{ amount: 0, missing: [] as string[] },
	);
}

export interface Roi {
	cost: number;
	/** Revenue, or gross margin when the brand gave its margin rate. */
	gain: number;
	basis: "revenue" | "margin";
	/** (gain − cost) / cost; 1 means the spend came back twice. */
	roi: number;
	/** gain / cost. */
	multiple: number;
}

const PERCENT = 100;

export function computeRoi(revenue: number, cost: number, marginPct: number | null): Roi | null {
	if (cost <= 0) return null;
	const gain = marginPct === null ? revenue : (revenue * marginPct) / PERCENT;
	return {
		cost,
		gain,
		basis: marginPct === null ? "revenue" : "margin",
		roi: (gain - cost) / cost,
		multiple: gain / cost,
	};
}

/** Too few cited answers make the figure swing wildly from one period to the next. */
export const MIN_MENTIONS_FOR_CITATION_VALUE = 10;

/**
 * Estimate: last-click AI revenue over the tracked answers that mentioned the brand in the period. It depends on
 * how many questions are tracked, so it compares periods of one brand, not brands.
 */
export function citationValue(revenue: number, mentions: number): number | null {
	if (mentions < MIN_MENTIONS_FOR_CITATION_VALUE || revenue <= 0) return null;
	return revenue / mentions;
}

/** Relative change, null when there is nothing to compare with. */
export function change(current: number | null, previous: number | null): number | null {
	if (current === null || previous === null || previous === 0) return null;
	return (current - previous) / previous;
}
