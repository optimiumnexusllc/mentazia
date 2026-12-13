/** What the "Live" tab shows: the daily totals of a brand over a window of days. */

import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "../db/db";
import { aiConversionDaily, aiCrawlerDaily, aiGa4Daily, aiReferralDaily } from "../db/schema-ai-bots";
import { ASSISTANT_LABELS, type CrawlerKind, crawlerInfo, isAssetPath } from "./classify";

const DAY_MS = 86_400_000;
const DAY_LENGTH = 10;
const TOP_PAGES = 15;
const FETCHED_PAGES = 200;
const ERROR_STATUS = 400;
const TOP_ASSISTANTS = 4;
export const DEFAULT_DAYS = 28;

export interface CrawlerRow {
	id: string;
	name: string;
	owner: string;
	kind: CrawlerKind;
	hits: number;
	verified: number;
	spoofed: number;
	errors: number;
	lastDay: string;
}

export interface ValueRow {
	currency: string;
	amount: number;
}

export interface AssistantRow {
	id: string;
	label: string;
	visits: number;
	conversions: number;
	values: ValueRow[];
}

export interface AiTrafficLive {
	from: string;
	to: string;
	totals: {
		crawlerHits: number;
		verifiedHits: number;
		spoofedHits: number;
		errorHits: number;
		visits: number;
		conversions: number;
		unattributedConversions: number;
	};
	/** Per day, by crawler kind; impostors left out. */
	crawlerDays: Array<{ day: string } & Record<CrawlerKind, number>>;
	/** Per day, by assistant: the biggest ones by id, the rest under "other". */
	visitSeries: string[];
	visitDays: Array<{ day: string } & Record<string, number | string>>;
	crawlers: CrawlerRow[];
	topPages: Array<{ path: string; hits: number }>;
	errorPages: Array<{ path: string; status: number; hits: number }>;
	assistants: AssistantRow[];
	landingPages: Array<{ path: string; visits: number }>;
	conversions: Array<{ name: string; assistant: string; label: string; conversions: number; values: ValueRow[] }>;
	ga4: Array<{ id: string; label: string; sessions: number; keyEvents: number; revenue: number }>;
}

export function dayRange(days: number, now: Date): string[] {
	return Array.from({ length: days }, (_, i) =>
		new Date(now.getTime() - (days - 1 - i) * DAY_MS).toISOString().slice(0, DAY_LENGTH),
	);
}

const label = (id: string) => ASSISTANT_LABELS[id] ?? id;

async function crawlerRows(brandId: string, from: string) {
	return db
		.select({
			day: aiCrawlerDaily.day,
			crawlerId: aiCrawlerDaily.crawlerId,
			verification: aiCrawlerDaily.verification,
			status: aiCrawlerDaily.status,
			hits: sql<number>`sum(${aiCrawlerDaily.hits})::int`,
		})
		.from(aiCrawlerDaily)
		.where(and(eq(aiCrawlerDaily.brandId, brandId), gte(aiCrawlerDaily.day, from)))
		.groupBy(aiCrawlerDaily.day, aiCrawlerDaily.crawlerId, aiCrawlerDaily.verification, aiCrawlerDaily.status);
}

async function pageRows(brandId: string, from: string, errors: boolean) {
	return db
		.select({
			path: aiCrawlerDaily.path,
			status: errors ? aiCrawlerDaily.status : sql<number>`0`,
			hits: sql<number>`sum(${aiCrawlerDaily.hits})::int`,
		})
		.from(aiCrawlerDaily)
		.where(
			and(
				eq(aiCrawlerDaily.brandId, brandId),
				gte(aiCrawlerDaily.day, from),
				sql`${aiCrawlerDaily.verification} <> 'spoofed'`,
				errors ? sql`${aiCrawlerDaily.status} >= ${ERROR_STATUS}` : sql`${aiCrawlerDaily.status} < ${ERROR_STATUS}`,
			),
		)
		.groupBy(aiCrawlerDaily.path, errors ? aiCrawlerDaily.status : sql`1`)
		.orderBy(sql`3 desc`, aiCrawlerDaily.path)
		.limit(FETCHED_PAGES);
}

type CrawlerDailyRow = Awaited<ReturnType<typeof crawlerRows>>[number];

export function summarizeCrawlers(rows: CrawlerDailyRow[], days: string[]) {
	const byDay = new Map(days.map((day) => [day, { day, live: 0, index: 0, training: 0 }]));
	const crawlers = new Map<string, CrawlerRow>();
	const totals = { crawlerHits: 0, verifiedHits: 0, spoofedHits: 0, errorHits: 0 };
	rows.forEach((row) => {
		const info = crawlerInfo(row.crawlerId);
		const entry = crawlers.get(row.crawlerId) ?? {
			id: info.id,
			name: info.userAgent,
			owner: info.owner,
			kind: info.kind,
			hits: 0,
			verified: 0,
			spoofed: 0,
			errors: 0,
			lastDay: "",
		};
		crawlers.set(row.crawlerId, entry);
		if (row.verification === "spoofed") {
			entry.spoofed += row.hits;
			totals.spoofedHits += row.hits;
			return;
		}
		entry.hits += row.hits;
		totals.crawlerHits += row.hits;
		if (row.verification === "verified") {
			entry.verified += row.hits;
			totals.verifiedHits += row.hits;
		}
		if (row.status >= ERROR_STATUS) {
			entry.errors += row.hits;
			totals.errorHits += row.hits;
		}
		if (row.day > entry.lastDay) entry.lastDay = row.day;
		const bucket = byDay.get(row.day);
		if (bucket) bucket[info.kind] += row.hits;
	});
	return {
		totals,
		crawlerDays: [...byDay.values()],
		crawlers: [...crawlers.values()].sort((a, b) => b.hits - a.hits || b.spoofed - a.spoofed),
	};
}

function valuesOf(rows: Array<{ currency: string; value: number }>): ValueRow[] {
	const sums = rows.reduce(
		(map, row) => (row.currency ? map.set(row.currency, (map.get(row.currency) ?? 0) + row.value) : map),
		new Map<string, number>(),
	);
	return [...sums.entries()].map(([currency, amount]) => ({ currency, amount }));
}

type VisitRow = { day: string; assistant: string; visits: number };

export function visitSeriesOf(rows: VisitRow[], days: string[]) {
	const totals = rows.reduce(
		(map, row) => map.set(row.assistant, (map.get(row.assistant) ?? 0) + row.visits),
		new Map<string, number>(),
	);
	const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
	const series = ranked.length > TOP_ASSISTANTS + 1 ? [...ranked.slice(0, TOP_ASSISTANTS), "other"] : ranked;
	const kept = new Set(series);
	const byDay = new Map(
		days.map((day) => [
			day,
			{ day, ...Object.fromEntries(series.map((id) => [id, 0])) } as { day: string } & Record<string, number | string>,
		]),
	);
	rows.forEach((row) => {
		const bucket = byDay.get(row.day);
		const key = kept.has(row.assistant) ? row.assistant : "other";
		if (bucket) bucket[key] = Number(bucket[key] ?? 0) + row.visits;
	});
	return { series, days: [...byDay.values()], totals };
}

export async function liveView(brandId: string, options: { days?: number; now?: Date } = {}): Promise<AiTrafficLive> {
	const now = options.now ?? new Date();
	const days = dayRange(options.days ?? DEFAULT_DAYS, now);
	const from = days[0] as string;

	const [crawls, readPages, failing, visits, landing, conversions, ga4] = await Promise.all([
		crawlerRows(brandId, from),
		pageRows(brandId, from, false),
		pageRows(brandId, from, true),
		db
			.select({
				day: aiReferralDaily.day,
				assistant: aiReferralDaily.assistant,
				visits: sql<number>`sum(${aiReferralDaily.visits})::int`,
			})
			.from(aiReferralDaily)
			.where(and(eq(aiReferralDaily.brandId, brandId), gte(aiReferralDaily.day, from)))
			.groupBy(aiReferralDaily.day, aiReferralDaily.assistant),
		db
			.select({ path: aiReferralDaily.path, visits: sql<number>`sum(${aiReferralDaily.visits})::int` })
			.from(aiReferralDaily)
			.where(and(eq(aiReferralDaily.brandId, brandId), gte(aiReferralDaily.day, from)))
			.groupBy(aiReferralDaily.path)
			.orderBy(sql`2 desc`, aiReferralDaily.path)
			.limit(TOP_PAGES),
		db
			.select({
				assistant: aiConversionDaily.assistant,
				name: aiConversionDaily.name,
				currency: aiConversionDaily.currency,
				conversions: sql<number>`sum(${aiConversionDaily.conversions})::int`,
				value: sql<number>`sum(${aiConversionDaily.value})::float8`,
			})
			.from(aiConversionDaily)
			.where(and(eq(aiConversionDaily.brandId, brandId), gte(aiConversionDaily.day, from)))
			.groupBy(aiConversionDaily.assistant, aiConversionDaily.name, aiConversionDaily.currency),
		db
			.select({
				assistant: aiGa4Daily.assistant,
				sessions: sql<number>`sum(${aiGa4Daily.sessions})::int`,
				keyEvents: sql<number>`sum(${aiGa4Daily.keyEvents})::float8`,
				revenue: sql<number>`sum(${aiGa4Daily.revenue})::float8`,
			})
			.from(aiGa4Daily)
			.where(and(eq(aiGa4Daily.brandId, brandId), gte(aiGa4Daily.day, from)))
			.groupBy(aiGa4Daily.assistant)
			.orderBy(sql`2 desc`),
	]);

	const crawlerSummary = summarizeCrawlers(crawls, days);
	const visitSummary = visitSeriesOf(visits, days);
	const attributed = conversions.filter((row) => row.assistant !== "");
	const assistantIds = new Set([...visitSummary.totals.keys(), ...attributed.map((row) => row.assistant)]);
	const assistants = [...assistantIds]
		.map((id) => {
			const own = attributed.filter((row) => row.assistant === id);
			return {
				id,
				label: label(id),
				visits: visitSummary.totals.get(id) ?? 0,
				conversions: own.reduce((sum, row) => sum + row.conversions, 0),
				values: valuesOf(own),
			};
		})
		.sort((a, b) => b.visits - a.visits || b.conversions - a.conversions);

	return {
		from,
		to: days.at(-1) as string,
		totals: {
			...crawlerSummary.totals,
			visits: [...visitSummary.totals.values()].reduce((sum, n) => sum + n, 0),
			conversions: attributed.reduce((sum, row) => sum + row.conversions, 0),
			unattributedConversions: conversions
				.filter((row) => row.assistant === "")
				.reduce((sum, row) => sum + row.conversions, 0),
		},
		crawlerDays: crawlerSummary.crawlerDays,
		visitSeries: visitSummary.series,
		visitDays: visitSummary.days,
		crawlers: crawlerSummary.crawlers,
		topPages: readPages
			.filter((row) => !isAssetPath(row.path))
			.slice(0, TOP_PAGES)
			.map(({ path, hits }) => ({ path, hits })),
		errorPages: failing.slice(0, TOP_PAGES),
		assistants,
		landingPages: landing,
		conversions: attributed
			.map((row) => ({
				name: row.name,
				assistant: row.assistant,
				label: label(row.assistant),
				conversions: row.conversions,
				values: valuesOf([row]),
			}))
			.sort((a, b) => b.conversions - a.conversions),
		ga4: ga4.map(({ assistant, ...row }) => ({ id: assistant, label: label(assistant), ...row })),
	};
}
