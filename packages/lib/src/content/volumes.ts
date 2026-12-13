/**
 * Search volumes from DataForSEO, on the account the SEO pages already use:
 * - AI Keyword Data: how often a keyword is asked to AI assistants, estimated by
 *   DataForSEO from Google's "People also ask" questions, with 12 months of trend;
 * - Google Ads: monthly Google searches, with 12 months of trend.
 * Both are estimates. Volumes are cached per keyword and market for a month.
 */

import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db/db";
import { keywordVolumes, type MonthlyVolume } from "../db/schema-content";
import { dataForSeoLanguage } from "../providers/localization";
import { dataForSeoErrorCode, dfsPost, dfsPostResults } from "../search-engines/dataforseo";
import type { BrandMarket } from "./market";

export const AI_VOLUME_PATH = "/ai_optimization/ai_keyword_data/keywords_search_volume/live";
export const GOOGLE_VOLUME_PATH = "/keywords_data/google_ads/search_volume/live";

/** Live prices in USD at the time of writing (AI Keyword Data doubles on 2027-01-13). */
const AI_TASK_USD = 0.01;
const AI_KEYWORD_USD = 0.0001;
const GOOGLE_TASK_USD = 0.09;
export const VOLUME_PRICES = { aiTask: AI_TASK_USD, aiKeyword: AI_KEYWORD_USD, googleTask: GOOGLE_TASK_USD } as const;

/** Both endpoints take up to 1,000 keywords in one task. */
const MAX_KEYWORDS_PER_TASK = 1000;
const TREND_MONTHS = 12;
const DAY_MS = 86_400_000;
/** A volume is refreshed once a month. */
export const VOLUME_MAX_AGE_DAYS = 28;

export interface KeywordVolume {
	keyword: string;
	aiVolume: number | null;
	aiTrend: MonthlyVolume[];
	googleVolume: number | null;
	googleTrend: MonthlyVolume[];
}

interface AiItem {
	keyword?: string;
	ai_search_volume?: number | null;
	ai_monthly_searches?: { year?: number; month?: number; ai_search_volume?: number | null }[] | null;
}

export interface AiResult {
	items?: AiItem[] | null;
}

export interface GoogleResult {
	keyword?: string;
	search_volume?: number | null;
	monthly_searches?: { year?: number; month?: number; search_volume?: number | null }[] | null;
}

interface Reading {
	volume: number | null;
	trend: MonthlyVolume[];
}

const volumeOrNull = (value: unknown): number | null =>
	typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : null;

function trendFrom(months: { year?: number; month?: number; volume: unknown }[]): MonthlyVolume[] {
	return months
		.filter((entry) => typeof entry.year === "number" && typeof entry.month === "number")
		.map((entry) => ({ year: entry.year as number, month: entry.month as number, volume: volumeOrNull(entry.volume) }))
		.sort((a, b) => a.year - b.year || a.month - b.month)
		.slice(-TREND_MONTHS);
}

export function parseAiVolumes(result: AiResult | null): Map<string, Reading> {
	return new Map(
		(result?.items ?? [])
			.filter((item) => typeof item.keyword === "string")
			.map((item) => [
				(item.keyword as string).toLowerCase(),
				{
					volume: volumeOrNull(item.ai_search_volume),
					trend: trendFrom(
						(item.ai_monthly_searches ?? []).map((m) => ({ year: m.year, month: m.month, volume: m.ai_search_volume })),
					),
				},
			]),
	);
}

export function parseGoogleVolumes(results: readonly GoogleResult[]): Map<string, Reading> {
	return new Map(
		results
			.filter((item) => typeof item.keyword === "string")
			.map((item) => [
				(item.keyword as string).toLowerCase(),
				{
					volume: volumeOrNull(item.search_volume),
					trend: trendFrom(
						(item.monthly_searches ?? []).map((m) => ({ year: m.year, month: m.month, volume: m.search_volume })),
					),
				},
			]),
	);
}

export interface VolumeFetch {
	volumes: Map<string, KeywordVolume>;
	/** Short error codes per source ("access", "balance", "invalid"…), when one failed. */
	errors: { ai?: string; google?: string };
	costUsd: number;
	/** The keywords each source answered for: only those may overwrite a cached volume. */
	answered: { ai: Set<string>; google: Set<string> };
}

type Source = "ai" | "google";

interface SourceFetch {
	readings: Map<string, Reading>;
	answered: Set<string>;
	failure?: unknown;
	costUsd: number;
}

function batches<T>(items: readonly T[], size: number): T[][] {
	return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
		items.slice(index * size, (index + 1) * size),
	);
}

async function fetchBatch(
	source: Source,
	keywords: string[],
	place: BrandMarket,
	fetcher: typeof fetch,
): Promise<{ readings: Map<string, Reading>; costUsd: number }> {
	const task = {
		keywords,
		location_code: place.market.location,
		language_code: dataForSeoLanguage({ country: place.market.code, language: place.language }, "keywords"),
	};
	if (source === "ai") {
		const result = await dfsPost<AiResult>(AI_VOLUME_PATH, task, fetcher);
		return {
			readings: parseAiVolumes(result),
			costUsd: VOLUME_PRICES.aiTask + VOLUME_PRICES.aiKeyword * keywords.length,
		};
	}
	const results = await dfsPostResults<GoogleResult>(GOOGLE_VOLUME_PATH, task, fetcher);
	return { readings: parseGoogleVolumes(results), costUsd: VOLUME_PRICES.googleTask };
}

/** One source, a thousand keywords per task; a failed task leaves the others' readings. */
async function fetchSource(
	source: Source,
	keywords: readonly string[],
	place: BrandMarket,
	fetcher: typeof fetch,
): Promise<SourceFetch> {
	const out: SourceFetch = { readings: new Map(), answered: new Set(), costUsd: 0 };
	for (const batch of batches(keywords, MAX_KEYWORDS_PER_TASK)) {
		try {
			const { readings, costUsd } = await fetchBatch(source, batch, place, fetcher);
			for (const [keyword, reading] of readings) out.readings.set(keyword, reading);
			for (const keyword of batch) out.answered.add(keyword);
			out.costUsd += costUsd;
		} catch (error) {
			out.failure ??= error;
		}
	}
	return out;
}

const NOTHING_ASKED: SourceFetch = { readings: new Map(), answered: new Set(), costUsd: 0 };

function combine(keywords: readonly string[], ai: SourceFetch, google: SourceFetch): VolumeFetch {
	return {
		volumes: new Map(
			keywords.map((keyword) => [
				keyword,
				{
					keyword,
					aiVolume: ai.readings.get(keyword)?.volume ?? null,
					aiTrend: ai.readings.get(keyword)?.trend ?? [],
					googleVolume: google.readings.get(keyword)?.volume ?? null,
					googleTrend: google.readings.get(keyword)?.trend ?? [],
				},
			]),
		),
		errors: {
			...(ai.failure !== undefined ? { ai: dataForSeoErrorCode(ai.failure) } : {}),
			...(google.failure !== undefined ? { google: dataForSeoErrorCode(google.failure) } : {}),
		},
		costUsd: ai.costUsd + google.costUsd,
		answered: { ai: ai.answered, google: google.answered },
	};
}

const normalize = (keywords: readonly string[]) => [
	...new Set(keywords.map((keyword) => keyword.toLowerCase()).filter(Boolean)),
];

interface Sources {
	ai: SourceFetch;
	google: SourceFetch;
	/** Every source asked failed on every task: the account or the market is at fault, not a keyword. */
	failure?: unknown;
}

async function fetchSources(
	lists: { ai: readonly string[]; google: readonly string[] },
	place: BrandMarket,
	fetcher: typeof fetch,
): Promise<Sources> {
	const [ai, google] = await Promise.all([
		lists.ai.length ? fetchSource("ai", lists.ai, place, fetcher) : NOTHING_ASKED,
		lists.google.length ? fetchSource("google", lists.google, place, fetcher) : NOTHING_ASKED,
	]);
	const asked = [ai, google].filter((_, index) => [lists.ai, lists.google][index].length > 0);
	const failed = asked.every((source) => source.answered.size === 0 && source.failure !== undefined);
	return { ai, google, ...(failed ? { failure: asked[0]?.failure } : {}) };
}

/** Asks both endpoints; one failing (a market AI data doesn't cover) still returns the other. */
export async function fetchVolumes(
	keywords: readonly string[],
	place: BrandMarket,
	fetcher: typeof fetch = fetch,
): Promise<VolumeFetch> {
	const list = normalize(keywords);
	const { ai, google, failure } = await fetchSources({ ai: list, google: list }, place, fetcher);
	if (failure !== undefined) throw failure;
	return combine(list, ai, google);
}

export interface CachedVolumes extends Omit<VolumeFetch, "answered"> {
	fetched: number;
}

type VolumeRow = typeof keywordVolumes.$inferSelect;

const isFresh = (at: Date | null, now: Date) =>
	at !== null && now.getTime() - at.getTime() < VOLUME_MAX_AGE_DAYS * DAY_MS;

function merged(keyword: string, row: VolumeRow | undefined, result: VolumeFetch): KeywordVolume {
	const fetched = result.volumes.get(keyword);
	const ai = fetched && result.answered.ai.has(keyword) ? fetched : row;
	const google = fetched && result.answered.google.has(keyword) ? fetched : row;
	return {
		keyword,
		aiVolume: ai?.aiVolume ?? null,
		aiTrend: ai?.aiTrend ?? [],
		googleVolume: google?.googleVolume ?? null,
		googleTrend: google?.googleTrend ?? [],
	};
}

/** Writes only what a source answered, with that source's date. */
async function store(keywords: readonly string[], result: VolumeFetch, place: BrandMarket, now: Date): Promise<void> {
	const rows = keywords
		.filter((keyword) => result.answered.ai.has(keyword) || result.answered.google.has(keyword))
		.map((keyword) => {
			const volume = result.volumes.get(keyword) as KeywordVolume;
			const ai = result.answered.ai.has(keyword);
			const google = result.answered.google.has(keyword);
			return {
				keyword,
				locationCode: place.market.location,
				languageCode: place.language,
				aiVolume: ai ? volume.aiVolume : null,
				aiTrend: ai ? volume.aiTrend : [],
				aiFetchedAt: ai ? now : null,
				googleVolume: google ? volume.googleVolume : null,
				googleTrend: google ? volume.googleTrend : [],
				googleFetchedAt: google ? now : null,
				fetchedAt: now,
			};
		});
	if (rows.length === 0) return;
	const keep = (column: string, when: string) =>
		sql.raw(`case when excluded.${when} is null then keyword_volumes.${column} else excluded.${column} end`);
	await db
		.insert(keywordVolumes)
		.values(rows)
		.onConflictDoUpdate({
			target: [keywordVolumes.keyword, keywordVolumes.locationCode, keywordVolumes.languageCode],
			set: {
				aiVolume: keep("ai_volume", "ai_fetched_at"),
				aiTrend: keep("ai_trend", "ai_fetched_at"),
				aiFetchedAt: keep("ai_fetched_at", "ai_fetched_at"),
				googleVolume: keep("google_volume", "google_fetched_at"),
				googleTrend: keep("google_trend", "google_fetched_at"),
				googleFetchedAt: keep("google_fetched_at", "google_fetched_at"),
				fetchedAt: sql.raw("excluded.fetched_at"),
			},
		});
}

/** Volumes for `keywords`, each source from the cache when younger than a month, else from DataForSEO. */
export async function cachedVolumes(
	keywords: readonly string[],
	place: BrandMarket,
	options: { fetcher?: typeof fetch; now?: Date; force?: boolean } = {},
): Promise<CachedVolumes> {
	const now = options.now ?? new Date();
	const wanted = normalize(keywords);
	if (wanted.length === 0) return { volumes: new Map(), errors: {}, costUsd: 0, fetched: 0 };
	const cached = await db
		.select()
		.from(keywordVolumes)
		.where(
			and(
				inArray(keywordVolumes.keyword, wanted),
				eq(keywordVolumes.locationCode, place.market.location),
				eq(keywordVolumes.languageCode, place.language),
			),
		);
	const rows = new Map(cached.map((row) => [row.keyword, row]));
	const stale = (at: (row: VolumeRow) => Date | null) =>
		wanted.filter((keyword) => {
			const row = rows.get(keyword);
			return options.force || !row || !isFresh(at(row), now);
		});
	const lists = { ai: stale((row) => row.aiFetchedAt), google: stale((row) => row.googleFetchedAt) };
	const missing = normalize([...lists.ai, ...lists.google]);
	const empty: VolumeFetch = {
		volumes: new Map(),
		errors: {},
		costUsd: 0,
		answered: { ai: new Set(), google: new Set() },
	};
	const sources = missing.length === 0 ? null : await fetchSources(lists, place, options.fetcher ?? fetch);
	if (sources?.failure !== undefined && rows.size === 0) throw sources.failure;
	const result = sources ? combine(missing, sources.ai, sources.google) : empty;
	await store(missing, result, place, now);
	return {
		volumes: new Map(wanted.map((keyword) => [keyword, merged(keyword, rows.get(keyword), result)])),
		errors: result.errors,
		costUsd: result.costUsd,
		fetched: missing.length,
	};
}
