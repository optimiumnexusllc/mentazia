/** What the "Live" tab shows: the daily totals of a brand over a window of days. */

import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { db } from "../db/db";
import { brandPageIndex } from "../db/schema";
import { aiConversionDaily, aiCrawlerDaily, aiGa4Daily, aiReferralDaily } from "../db/schema-ai-bots";
import type { CrawlerKind } from "./catalog";
import { ASSISTANT_LABELS, isAssetPath } from "./classify";
import {
	ANSWER_CRAWLER_IDS,
	type CrawlerDailyRow,
	type CrawlerRow,
	type CrawlerTotals,
	landingShare,
	type PageFreshness,
	pageFreshness,
	type StatusClass,
	summarizeCrawlers,
} from "./insights";

export { type CrawlerRow, summarizeCrawlers } from "./insights";

const DAY_MS = 86_400_000;
const DAY_LENGTH = 10;
const TOP_PAGES = 15;
const FETCHED_PAGES = 200;
const ERROR_STATUS = 400;
const REDIRECT_STATUS = 300;
const TOP_ASSISTANTS = 4;
const MAX_INDEXED_PAGES = 5_000;
const MAX_CRAWLED_PATHS = 5_000;
export const DEFAULT_DAYS = 28;

export interface ValueRow {
	currency: string;
	amount: number;
}

export interface AssistantRow {
	id: string;
	label: string;
	visits: number;
	previousVisits: number;
	conversions: number;
	values: ValueRow[];
}

export interface AiTrafficLive {
	from: string;
	to: string;
	totals: CrawlerTotals & {
		visits: number;
		conversions: number;
		unattributedConversions: number;
	};
	/** The same totals over the period just before, for the comparison. */
	previous: { crawlerHits: number; visits: number; conversions: number };
	statusClasses: Array<{ status: StatusClass; hits: number }>;
	freshness: {
		pages: PageFreshness[];
		staleCount: number;
		neverRead: Array<{ path: string; lastmod: string | null }>;
		neverReadCount: number;
		sitemapPages: number;
	};
	/** Per day, by crawler kind; impostors left out. */
	crawlerDays: Array<{ day: string } & Record<CrawlerKind, number>>;
	/** Per day, by assistant: the biggest ones by id, the rest under "other". */
	visitSeries: string[];
	visitDays: Array<{ day: string } & Record<string, number | string>>;
	crawlers: CrawlerRow[];
	topPages: Array<{ path: string; hits: number }>;
	errorPages: Array<{ path: string; status: number; hits: number }>;
	redirectPages: Array<{ path: string; status: number; hits: number }>;
	assistants: AssistantRow[];
	landingPages: Array<{ path: string; visits: number; googleClicks: number | null; share: number | null }>;
	conversions: Array<{ name: string; assistant: string; label: string; conversions: number; values: ValueRow[] }>;
	ga4: Array<{ id: string; label: string; sessions: number; keyEvents: number; revenue: number }>;
}

export function dayRange(days: number, now: Date): string[] {
	return Array.from({ length: days }, (_, i) =>
		new Date(now.getTime() - (days - 1 - i) * DAY_MS).toISOString().slice(0, DAY_LENGTH),
	);
}

const label = (id: string) => ASSISTANT_LABELS[id] ?? id;

export async function crawlerRows(brandId: string, from: string, before?: string): Promise<CrawlerDailyRow[]> {
	const range = [eq(aiCrawlerDaily.brandId, brandId), gte(aiCrawlerDaily.day, from)];
	if (before) range.push(lt(aiCrawlerDaily.day, before));
	return db
		.select({
			day: aiCrawlerDaily.day,
			crawlerId: aiCrawlerDaily.crawlerId,
			verification: aiCrawlerDaily.verification,
			status: aiCrawlerDaily.status,
			hits: sql<number>`sum(${aiCrawlerDaily.hits})::int`,
			bytes: sql<number>`sum(${aiCrawlerDaily.bytes})::float8`,
			signedHits: sql<number>`sum(${aiCrawlerDaily.signedHits})::int`,
			challengedHits: sql<number>`sum(${aiCrawlerDaily.challengedHits})::int`,
			durationMs: sql<number>`sum(${aiCrawlerDaily.durationMs})::float8`,
			timedHits: sql<number>`sum(${aiCrawlerDaily.timedHits})::int`,
		})
		.from(aiCrawlerDaily)
		.where(and(...range))
		.groupBy(aiCrawlerDaily.day, aiCrawlerDaily.crawlerId, aiCrawlerDaily.verification, aiCrawlerDaily.status);
}

/** Reads by answer crawlers (not training ones), per page. */
async function answerCrawlsByPage(brandId: string, from: string) {
	return db
		.select({
			path: aiCrawlerDaily.path,
			hits: sql<number>`sum(${aiCrawlerDaily.hits})::int`,
			crawlers: sql<number>`count(distinct ${aiCrawlerDaily.crawlerId})::int`,
			lastDay: sql<string>`max(${aiCrawlerDaily.day})::text`,
		})
		.from(aiCrawlerDaily)
		.where(
			and(
				eq(aiCrawlerDaily.brandId, brandId),
				gte(aiCrawlerDaily.day, from),
				sql`${aiCrawlerDaily.verification} <> 'spoofed'`,
				sql`${aiCrawlerDaily.status} < ${ERROR_STATUS}`,
				inArray(aiCrawlerDaily.crawlerId, [...ANSWER_CRAWLER_IDS]),
			),
		)
		.groupBy(aiCrawlerDaily.path)
		.orderBy(sql`2 desc`)
		.limit(MAX_CRAWLED_PATHS);
}

export async function indexedPages(brandId: string) {
	return db
		.select({ url: brandPageIndex.url, lastmod: brandPageIndex.lastmod, googleClicks: brandPageIndex.googleClicks })
		.from(brandPageIndex)
		.where(eq(brandPageIndex.brandId, brandId))
		.limit(MAX_INDEXED_PAGES);
}

async function visitRows(brandId: string, from: string, before?: string) {
	const range = [eq(aiReferralDaily.brandId, brandId), gte(aiReferralDaily.day, from)];
	if (before) range.push(lt(aiReferralDaily.day, before));
	return db
		.select({
			day: aiReferralDaily.day,
			assistant: aiReferralDaily.assistant,
			visits: sql<number>`sum(${aiReferralDaily.visits})::int`,
		})
		.from(aiReferralDaily)
		.where(and(...range))
		.groupBy(aiReferralDaily.day, aiReferralDaily.assistant);
}

async function previousConversions(brandId: string, from: string, before: string): Promise<number> {
	const [row] = await db
		.select({ conversions: sql<number>`coalesce(sum(${aiConversionDaily.conversions}), 0)::int` })
		.from(aiConversionDaily)
		.where(
			and(
				eq(aiConversionDaily.brandId, brandId),
				gte(aiConversionDaily.day, from),
				lt(aiConversionDaily.day, before),
				sql`${aiConversionDaily.assistant} <> ''`,
			),
		);
	return row?.conversions ?? 0;
}

type PageKind = "read" | "redirect" | "error";

const STATUS_FILTERS: Record<PageKind, ReturnType<typeof sql>> = {
	read: sql`${aiCrawlerDaily.status} < ${REDIRECT_STATUS}`,
	redirect: sql`${aiCrawlerDaily.status} >= ${REDIRECT_STATUS} and ${aiCrawlerDaily.status} < ${ERROR_STATUS}`,
	error: sql`${aiCrawlerDaily.status} >= ${ERROR_STATUS}`,
};

async function pageRows(brandId: string, from: string, kind: PageKind) {
	const byStatus = kind !== "read";
	return db
		.select({
			path: aiCrawlerDaily.path,
			status: byStatus ? aiCrawlerDaily.status : sql<number>`0`,
			hits: sql<number>`sum(${aiCrawlerDaily.hits})::int`,
		})
		.from(aiCrawlerDaily)
		.where(
			and(
				eq(aiCrawlerDaily.brandId, brandId),
				gte(aiCrawlerDaily.day, from),
				sql`${aiCrawlerDaily.verification} <> 'spoofed'`,
				STATUS_FILTERS[kind],
			),
		)
		.groupBy(aiCrawlerDaily.path, byStatus ? aiCrawlerDaily.status : sql`1`)
		.orderBy(sql`3 desc`, aiCrawlerDaily.path)
		.limit(FETCHED_PAGES);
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

async function landingRows(brandId: string, from: string) {
	return db
		.select({ path: aiReferralDaily.path, visits: sql<number>`sum(${aiReferralDaily.visits})::int` })
		.from(aiReferralDaily)
		.where(and(eq(aiReferralDaily.brandId, brandId), gte(aiReferralDaily.day, from)))
		.groupBy(aiReferralDaily.path)
		.orderBy(sql`2 desc`, aiReferralDaily.path)
		.limit(TOP_PAGES);
}

async function conversionRows(brandId: string, from: string) {
	return db
		.select({
			assistant: aiConversionDaily.assistant,
			name: aiConversionDaily.name,
			currency: aiConversionDaily.currency,
			conversions: sql<number>`sum(${aiConversionDaily.conversions})::int`,
			value: sql<number>`sum(${aiConversionDaily.value})::float8`,
		})
		.from(aiConversionDaily)
		.where(and(eq(aiConversionDaily.brandId, brandId), gte(aiConversionDaily.day, from)))
		.groupBy(aiConversionDaily.assistant, aiConversionDaily.name, aiConversionDaily.currency);
}

async function ga4Rows(brandId: string, from: string) {
	return db
		.select({
			assistant: aiGa4Daily.assistant,
			sessions: sql<number>`sum(${aiGa4Daily.sessions})::int`,
			keyEvents: sql<number>`sum(${aiGa4Daily.keyEvents})::float8`,
			revenue: sql<number>`sum(${aiGa4Daily.revenue})::float8`,
		})
		.from(aiGa4Daily)
		.where(and(eq(aiGa4Daily.brandId, brandId), gte(aiGa4Daily.day, from)))
		.groupBy(aiGa4Daily.assistant)
		.orderBy(sql`2 desc`);
}

type ConversionRow = Awaited<ReturnType<typeof conversionRows>>[number];

function assistantRows(
	visitTotals: Map<string, number>,
	previousTotals: Map<string, number>,
	attributed: ConversionRow[],
): AssistantRow[] {
	const ids = new Set([...visitTotals.keys(), ...attributed.map((row) => row.assistant)]);
	return [...ids]
		.map((id) => {
			const own = attributed.filter((row) => row.assistant === id);
			return {
				id,
				label: label(id),
				visits: visitTotals.get(id) ?? 0,
				previousVisits: previousTotals.get(id) ?? 0,
				conversions: own.reduce((sum, row) => sum + row.conversions, 0),
				values: valuesOf(own),
			};
		})
		.sort((a, b) => b.visits - a.visits || b.conversions - a.conversions);
}

const sumOf = (values: Iterable<number>) => [...values].reduce((sum, n) => sum + n, 0);

export async function liveView(brandId: string, options: { days?: number; now?: Date } = {}): Promise<AiTrafficLive> {
	const now = options.now ?? new Date();
	const span = options.days ?? DEFAULT_DAYS;
	const days = dayRange(span, now);
	const from = days[0] as string;
	const previousFrom = dayRange(span, new Date(now.getTime() - span * DAY_MS))[0] as string;

	const [crawls, previousCrawls, readPages, failing, byPage, pages, visits, previousVisits, landing, conversions] =
		await Promise.all([
			crawlerRows(brandId, from),
			crawlerRows(brandId, previousFrom, from),
			pageRows(brandId, from, "read"),
			pageRows(brandId, from, "error"),
			answerCrawlsByPage(brandId, from),
			indexedPages(brandId),
			visitRows(brandId, from),
			visitRows(brandId, previousFrom, from),
			landingRows(brandId, from),
			conversionRows(brandId, from),
		]);
	const [ga4, conversionsBefore, redirects] = await Promise.all([
		ga4Rows(brandId, from),
		previousConversions(brandId, previousFrom, from),
		pageRows(brandId, from, "redirect"),
	]);

	const crawlerSummary = summarizeCrawlers(crawls, days, previousCrawls);
	const visitSummary = visitSeriesOf(visits, days);
	const previousByAssistant = visitSeriesOf(previousVisits, []).totals;
	const attributed = conversions.filter((row) => row.assistant !== "");

	return {
		from,
		to: days.at(-1) as string,
		totals: {
			...crawlerSummary.totals,
			visits: sumOf(visitSummary.totals.values()),
			conversions: attributed.reduce((sum, row) => sum + row.conversions, 0),
			unattributedConversions: conversions
				.filter((row) => row.assistant === "")
				.reduce((sum, row) => sum + row.conversions, 0),
		},
		previous: {
			crawlerHits: crawlerSummary.previousHits,
			visits: sumOf(previousByAssistant.values()),
			conversions: conversionsBefore,
		},
		statusClasses: crawlerSummary.statusClasses,
		freshness: pageFreshness(byPage, pages),
		crawlerDays: crawlerSummary.crawlerDays,
		visitSeries: visitSummary.series,
		visitDays: visitSummary.days,
		crawlers: crawlerSummary.crawlers,
		topPages: readPages
			.filter((row) => !isAssetPath(row.path))
			.slice(0, TOP_PAGES)
			.map(({ path, hits }) => ({ path, hits })),
		errorPages: failing.slice(0, TOP_PAGES),
		redirectPages: redirects.slice(0, TOP_PAGES),
		assistants: assistantRows(visitSummary.totals, previousByAssistant, attributed),
		landingPages: landingShare(landing, pages),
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
