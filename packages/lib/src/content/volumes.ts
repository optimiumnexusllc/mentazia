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
}

/** Asks both endpoints; one failing (a market AI data doesn't cover) still returns the other. */
export async function fetchVolumes(
	keywords: readonly string[],
	place: BrandMarket,
	fetcher: typeof fetch = fetch,
): Promise<VolumeFetch> {
	const list = [...new Set(keywords.map((keyword) => keyword.toLowerCase()))].slice(0, MAX_KEYWORDS_PER_TASK);
	const task = { keywords: list, location_code: place.market.location, language_code: place.language };
	const [ai, google] = await Promise.allSettled([
		dfsPost<AiResult>(AI_VOLUME_PATH, task, fetcher),
		dfsPostResults<GoogleResult>(GOOGLE_VOLUME_PATH, task, fetcher),
	]);
	if (ai.status === "rejected" && google.status === "rejected") throw ai.reason;
	const aiReadings = ai.status === "fulfilled" ? parseAiVolumes(ai.value) : new Map<string, Reading>();
	const googleReadings = google.status === "fulfilled" ? parseGoogleVolumes(google.value) : new Map<string, Reading>();
	const volumes = new Map(
		list.map((keyword) => [
			keyword,
			{
				keyword,
				aiVolume: aiReadings.get(keyword)?.volume ?? null,
				aiTrend: aiReadings.get(keyword)?.trend ?? [],
				googleVolume: googleReadings.get(keyword)?.volume ?? null,
				googleTrend: googleReadings.get(keyword)?.trend ?? [],
			},
		]),
	);
	const costUsd =
		(ai.status === "fulfilled" ? VOLUME_PRICES.aiTask + VOLUME_PRICES.aiKeyword * list.length : 0) +
		(google.status === "fulfilled" ? VOLUME_PRICES.googleTask : 0);
	return {
		volumes,
		errors: {
			...(ai.status === "rejected" ? { ai: dataForSeoErrorCode(ai.reason) } : {}),
			...(google.status === "rejected" ? { google: dataForSeoErrorCode(google.reason) } : {}),
		},
		costUsd,
	};
}

const sqlExcluded = (column: string) => sql.raw(`excluded.${column}`);

export interface CachedVolumes extends Omit<VolumeFetch, "costUsd"> {
	costUsd: number;
	fetched: number;
}

/** Volumes for `keywords`, from the cache when younger than a month, else from DataForSEO. */
export async function cachedVolumes(
	keywords: readonly string[],
	place: BrandMarket,
	options: { fetcher?: typeof fetch; now?: Date; force?: boolean } = {},
): Promise<CachedVolumes> {
	const now = options.now ?? new Date();
	const wanted = [...new Set(keywords.map((keyword) => keyword.toLowerCase()).filter(Boolean))];
	if (wanted.length === 0) return { volumes: new Map(), errors: {}, costUsd: 0, fetched: 0 };
	const where = and(
		inArray(keywordVolumes.keyword, wanted),
		eq(keywordVolumes.locationCode, place.market.location),
		eq(keywordVolumes.languageCode, place.language),
	);
	const cached = await db.select().from(keywordVolumes).where(where);
	const fresh = cached.filter(
		(row) => !options.force && now.getTime() - row.fetchedAt.getTime() < VOLUME_MAX_AGE_DAYS * DAY_MS,
	);
	const volumes = new Map<string, KeywordVolume>(fresh.map((row) => [row.keyword, row]));
	const missing = wanted.filter((keyword) => !volumes.has(keyword));
	if (missing.length === 0) return { volumes, errors: {}, costUsd: 0, fetched: 0 };

	const result = await fetchVolumes(missing, place, options.fetcher);
	const rows = [...result.volumes.values()].map((volume) => ({
		...volume,
		locationCode: place.market.location,
		languageCode: place.language,
		fetchedAt: now,
	}));
	await db
		.insert(keywordVolumes)
		.values(rows)
		.onConflictDoUpdate({
			target: [keywordVolumes.keyword, keywordVolumes.locationCode, keywordVolumes.languageCode],
			set: {
				aiVolume: sqlExcluded("ai_volume"),
				aiTrend: sqlExcluded("ai_trend"),
				googleVolume: sqlExcluded("google_volume"),
				googleTrend: sqlExcluded("google_trend"),
				fetchedAt: sqlExcluded("fetched_at"),
			},
		});
	return {
		volumes: new Map([...volumes, ...result.volumes]),
		errors: result.errors,
		costUsd: result.costUsd,
		fetched: missing.length,
	};
}
