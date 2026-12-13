/** Everything the "AI revenue" page, the API and the reports show for one brand and one period. */

import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { brands } from "../db/schema";
import { aiCollectSettings } from "../db/schema-ai-bots";
import { type Activity, influenceSeries, loadActivity, promptsCitingPaths } from "./activity";
import { type DedupeResult, dedupeOrders, type StoredOrder } from "./dedupe";
import { RateBook, type RateUse, REFERENCE_MAX_AGE_DAYS } from "./fx";
import { estimateInfluence, fullWeeks, type Influence, type WeekPoint } from "./influence";
import {
	citationValue,
	computeRoi,
	emptyMoney,
	type LandingRevenue,
	type Money,
	type MonthCost,
	type PeriodRevenue,
	periodCost,
	periodRevenue,
	type Roi,
} from "./model";
import {
	type CostRow,
	listCosts,
	listManualRates,
	loadOrders,
	loadReferenceRates,
	type RevenueSettings,
	revenueSettingsFor,
	storeConnected,
} from "./store";

const WEEK = 7;
const MONTH = 30;
const QUARTER = 90;
export const REVENUE_PERIODS = [WEEK, MONTH, QUARTER] as const;
export type RevenuePeriod = (typeof REVENUE_PERIODS)[number];
export const DEFAULT_REVENUE_PERIOD: RevenuePeriod = MONTH;

const DAY_MS = 86_400_000;
const DAY_LENGTH = 10;
const WEEK_DAYS = 7;
const INFLUENCE_WEEKS = 16;
const TOP_PROMPTS = 3;
const MATCH_MARGIN_MS = DAY_MS;

export interface FunnelRow {
	assistant: string;
	/** Share of tracked answers from this assistant that mention the brand; null when none was tracked. */
	visibility: number | null;
	previousVisibility: number | null;
	visits: number;
	previousVisits: number;
	conversions: number;
	orders: number;
	revenue: Money;
	previousRevenue: Money;
	aov: number | null;
}

export interface LandingRow extends LandingRevenue {
	visits: number;
	prompts: { promptId: string; value: string; citations: number }[];
}

export interface SourcesState {
	shopify: {
		configured: boolean;
		secretHint: string | null;
		shop: string | null;
		lastAt: string | null;
		error: string | null;
	};
	woocommerce: { lastAt: string | null };
	ga4: {
		property: string | null;
		lastAt: string | null;
		status: string | null;
		error: string | null;
		currency: string | null;
	};
	visits: "collect" | "ga4" | null;
}

export interface RevenueView {
	period: { from: string; to: string; days: number; previousFrom: string };
	currency: string;
	marginPct: number | null;
	sources: SourcesState;
	current: PeriodRevenue;
	previous: PeriodRevenue;
	funnel: FunnelRow[];
	landing: LandingRow[];
	roi: { cost: number | null; missingMonths: string[]; current: Roi | null; previous: Roi | null };
	citationValue: { value: number | null; mentions: number; previous: number | null };
	influence: (Influence & { currency: string }) | { status: "unavailable"; reason: "no-ga4" | "currency" };
	dedupe: { duplicates: number; unmatched: { orders: number; revenue: Money } };
	rates: RateUse[];
}

const iso = (date: Date | null | undefined) => date?.toISOString() ?? null;
const dayOf = (date: Date) => date.toISOString().slice(0, DAY_LENGTH);
const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null);

/** `previousFrom`, when given, starts the comparison period (a calendar month before a calendar month). */
export function windows(now: Date, days: number, previousFrom?: Date) {
	const to = new Date(now);
	const from = new Date(to.getTime() - days * DAY_MS);
	return { to, from, previousFrom: previousFrom ?? new Date(from.getTime() - days * DAY_MS) };
}

/**
 * Orders are loaded a day beyond each end, so a sale's copy just outside the window (GA4 dates a sale at noon of
 * its day) is still matched with it; then each kept sale counts in the period of its own date only.
 */
export function split(result: DedupeResult, bounds: { previousFrom: Date; from: Date; to: Date }) {
	const within = (start: Date, end: Date) => (order: StoredOrder) =>
		order.occurredAt >= start && order.occurredAt < end;
	const current = result.orders.filter(within(bounds.from, bounds.to));
	return {
		current,
		previous: result.orders.filter(within(bounds.previousFrom, bounds.from)),
		unmatched: result.unmatched.filter(within(bounds.from, bounds.to)),
		duplicates: current.reduce((sum, order) => sum + order.copies, 0),
	};
}

/** Costs are converted on the first day of their month, so rates are needed from before that day. */
export function rateWindowStart(previousFrom: Date): string {
	const monthStart = Date.UTC(previousFrom.getUTCFullYear(), previousFrom.getUTCMonth(), 1);
	return dayOf(new Date(monthStart - (REFERENCE_MAX_AGE_DAYS + 1) * DAY_MS));
}

function unmatchedMoney(orders: StoredOrder[], currency: string, book: RateBook): Money {
	return orders.reduce((money, order) => {
		const converted = book.convert(order.amount, order.currency, currency, dayOf(order.occurredAt));
		if (converted) return { ...money, amount: money.amount + converted.amount };
		return {
			...money,
			unconverted: { ...money.unconverted, [order.currency]: (money.unconverted[order.currency] ?? 0) + order.amount },
		};
	}, emptyMoney());
}

function funnelRows(current: Activity, previous: Activity, revenue: PeriodRevenue, before: PeriodRevenue): FunnelRow[] {
	const prior = new Map(previous.byAssistant.map((row) => [row.assistant, row]));
	const sales = new Map(revenue.byAssistant.map((row) => [row.assistant, row]));
	const priorSales = new Map(before.byAssistant.map((row) => [row.assistant, row]));
	const names = new Set([
		...current.byAssistant.filter((row) => row.visits > 0 || row.runs > 0).map((row) => row.assistant),
		...sales.keys(),
	]);
	const activity = new Map(current.byAssistant.map((row) => [row.assistant, row]));
	return [...names]
		.map((assistant) => {
			const now = activity.get(assistant);
			const then = prior.get(assistant);
			const sale = sales.get(assistant);
			return {
				assistant,
				visibility: ratio(now?.mentioned ?? 0, now?.runs ?? 0),
				previousVisibility: ratio(then?.mentioned ?? 0, then?.runs ?? 0),
				visits: now?.visits ?? 0,
				previousVisits: then?.visits ?? 0,
				conversions: now?.conversions ?? 0,
				orders: sale?.orders ?? 0,
				revenue: sale?.revenue ?? emptyMoney(),
				previousRevenue: priorSales.get(assistant)?.revenue ?? emptyMoney(),
				aov: sale?.aov ?? null,
			};
		})
		.sort(
			(a, b) => b.revenue.amount - a.revenue.amount || b.visits - a.visits || a.assistant.localeCompare(b.assistant),
		);
}

function monthCosts(costs: CostRow[], currency: string, book: RateBook): MonthCost[] {
	return costs.map((cost) => {
		const total = cost.subscription + cost.services + cost.content;
		const converted = book.convert(total, cost.currency, currency, `${cost.month}-01`);
		return { month: cost.month, total: converted?.amount ?? null };
	});
}

async function influenceFor(
	brandId: string,
	to: Date,
	periodDays: number,
	visibility: number | null,
	currency: string,
	book: RateBook,
): Promise<RevenueView["influence"]> {
	const thisWeek = new Date(to);
	thisWeek.setUTCDate(thisWeek.getUTCDate() - ((thisWeek.getUTCDay() + WEEK_DAYS - 1) % WEEK_DAYS));
	thisWeek.setUTCHours(0, 0, 0, 0);
	const from = new Date(thisWeek.getTime() - INFLUENCE_WEEKS * WEEK_DAYS * DAY_MS);
	const series = await influenceSeries(brandId, from, thisWeek);
	if (series.channels.length === 0) return { status: "unavailable", reason: "no-ga4" };
	const ga4Currency = series.channels.at(-1)?.currency ?? currency;
	const revenueByWeek = new Map(
		series.channels.filter((row) => row.currency === ga4Currency).map((row) => [row.week, row.revenue]),
	);
	const points: WeekPoint[] = fullWeeks(series.visibility, series.coverage)
		.filter((row) => row.runs > 0 && revenueByWeek.has(row.week))
		.sort((a, b) => a.week.localeCompare(b.week))
		.map((row) => ({
			week: row.week,
			visibility: row.mentioned / row.runs,
			revenue: revenueByWeek.get(row.week) ?? 0,
		}));
	const estimate = estimateInfluence(points, visibility ?? 0, periodDays / WEEK_DAYS);
	if (estimate.status !== "estimate" || ga4Currency === currency) return { ...estimate, currency: ga4Currency };
	const rate = book.convert(1, ga4Currency, currency, dayOf(to));
	if (!rate) return { ...estimate, currency: ga4Currency };
	const scale = (range: { value: number; low: number; high: number }) => ({
		value: range.value * rate.amount,
		low: range.low * rate.amount,
		high: range.high * rate.amount,
	});
	return { ...estimate, perPoint: scale(estimate.perPoint), period: scale(estimate.period), currency };
}

function sourcesState(settings: RevenueSettings, property: string | null, activity: Activity): SourcesState {
	return {
		shopify: {
			configured: Boolean(settings.shopifySecret),
			secretHint: settings.shopifySecretHint,
			shop: settings.shopifyShop,
			lastAt: iso(settings.shopifyLastAt),
			error: settings.shopifyError,
		},
		woocommerce: { lastAt: iso(settings.wooLastAt) },
		ga4: {
			property,
			lastAt: iso(settings.ga4LastAt),
			status: settings.ga4Status,
			error: settings.ga4Error,
			currency: settings.ga4Currency,
		},
		visits: activity.visitsSource,
	};
}

async function brandBasics(brandId: string) {
	const [[brand], [collect]] = await Promise.all([
		db.select({ website: brands.website }).from(brands).where(eq(brands.id, brandId)).limit(1),
		db
			.select({ property: aiCollectSettings.ga4Property })
			.from(aiCollectSettings)
			.where(eq(aiCollectSettings.brandId, brandId))
			.limit(1),
	]);
	return { website: brand?.website ?? "", property: collect?.property ?? null };
}

export async function revenueView(
	brandId: string,
	options: { days: number; now?: Date; withInfluence?: boolean; previousFrom?: Date },
): Promise<RevenueView> {
	const { from, to, previousFrom } = windows(options.now ?? new Date(), options.days, options.previousFrom);
	const settings = await revenueSettingsFor(brandId);
	const currency = settings.reportingCurrency;
	const [orders, connected, reference, manual, activityNow, activityBefore, costs, basics] = await Promise.all([
		loadOrders(brandId, new Date(previousFrom.getTime() - MATCH_MARGIN_MS), new Date(to.getTime() + MATCH_MARGIN_MS)),
		storeConnected(brandId),
		loadReferenceRates(rateWindowStart(previousFrom), dayOf(new Date(to.getTime() + DAY_MS + MATCH_MARGIN_MS))),
		listManualRates(brandId),
		loadActivity(brandId, from, to),
		loadActivity(brandId, previousFrom, from),
		listCosts(brandId),
		brandBasics(brandId),
	]);
	const book = new RateBook(reference, manual);
	const deduped = dedupeOrders(orders, { storeConnected: connected });
	const parts = split(deduped, { previousFrom, from, to });
	const current = periodRevenue(parts.current, currency, book);
	const previous = periodRevenue(parts.previous, currency, book);
	const prompts = await promptsCitingPaths(
		brandId,
		basics.website,
		current.byLanding.map((row) => row.path),
		from,
		to,
	);
	const costByMonth = monthCosts(costs, currency, book);
	const cost = periodCost(costByMonth, from, to);
	const previousCost = periodCost(costByMonth, previousFrom, from);
	const hasCost = cost.missing.length === 0 && cost.amount > 0;
	const visibility = ratio(activityNow.mentioned, activityNow.runs);
	return {
		period: {
			from: from.toISOString(),
			to: to.toISOString(),
			days: options.days,
			previousFrom: previousFrom.toISOString(),
		},
		currency,
		marginPct: settings.grossMarginPct,
		sources: sourcesState(settings, basics.property, activityNow),
		current,
		previous,
		funnel: funnelRows(activityNow, activityBefore, current, previous),
		landing: current.byLanding.map((row) => ({
			...row,
			visits: activityNow.byLanding.get(row.path) ?? 0,
			prompts: (prompts.get(row.path) ?? []).slice(0, TOP_PROMPTS),
		})),
		roi: {
			cost: hasCost ? cost.amount : null,
			missingMonths: cost.missing,
			current: hasCost ? computeRoi(current.lastClick.revenue.amount, cost.amount, settings.grossMarginPct) : null,
			previous:
				previousCost.missing.length === 0
					? computeRoi(previous.lastClick.revenue.amount, previousCost.amount, settings.grossMarginPct)
					: null,
		},
		citationValue: {
			value: citationValue(current.lastClick.revenue.amount, activityNow.mentioned),
			mentions: activityNow.mentioned,
			previous: citationValue(previous.lastClick.revenue.amount, activityBefore.mentioned),
		},
		influence:
			options.withInfluence === false
				? { status: "unavailable", reason: "no-ga4" }
				: await influenceFor(brandId, to, options.days, visibility, currency, book),
		dedupe: {
			duplicates: parts.duplicates,
			unmatched: { orders: parts.unmatched.length, revenue: unmatchedMoney(parts.unmatched, currency, book) },
		},
		rates: [...current.ratesUsed],
	};
}
