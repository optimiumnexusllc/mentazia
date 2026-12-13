/**
 * Checks the positions of a brand's keywords on Google and Bing through DataForSEO,
 * stores one row per keyword and engine, and builds the table the app shows.
 */

import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { db } from "../db/db";
import { brandKeywordRanks, brandKeywords } from "../db/schema";
import { recordSerpFeatures } from "../demand/serp";
import { isLanguageFor, type MarketLanguage } from "../markets";
import { dataForSeoLanguage } from "../providers/localization";
import { brandContext } from "./brand-context";
import { dataForSeoConfigured, dataForSeoErrorCode, dfsPost, failsEveryKeyword } from "./dataforseo";
import {
	defaultMarket,
	type Market,
	marketFor,
	RANK_DEPTH,
	type RankDevice,
	type RankPoint,
	rankChange,
	readSerp,
	type SerpResult,
} from "./ranks";
import { saveSettings, searchSettings } from "./sync";

export type Engine = "google" | "bing";
export const ENGINES: Engine[] = ["google", "bing"];
/** Readings kept: a year of weekly checks. */
const KEPT_DAYS = 400;

export interface RankMarket {
	market: Market;
	language: MarketLanguage;
	device: RankDevice;
}

export async function rankMarket(brandId: string, website: string): Promise<RankMarket> {
	const settings = await searchSettings(brandId);
	const market = marketFor(settings?.rankCountry) ?? defaultMarket(website);
	return {
		market,
		language: isLanguageFor(market, settings?.rankLanguage) ? settings.rankLanguage : market.language,
		device: settings?.rankDevice === "desktop" ? "desktop" : "mobile",
	};
}

function serpTask(keyword: string, place: RankMarket, engine: Engine): { path: string; task: Record<string, unknown> } {
	const task = {
		keyword,
		location_code: place.market.location,
		language_code: dataForSeoLanguage({ country: place.market.code, language: place.language }),
		device: place.device,
		depth: RANK_DEPTH,
	};
	return engine === "google"
		? { path: "/serp/google/organic/live/advanced", task: { ...task, load_async_ai_overview: true } }
		: { path: "/serp/bing/organic/live/regular", task };
}

async function inParallel<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
	let next = 0;
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (next < items.length) {
			const item = items[next++] as T;
			await work(item);
		}
	});
	await Promise.all(workers);
}

export interface RankCheckResult {
	ok: boolean;
	code?: string;
	checked: number;
	failed: number;
	engines: Partial<Record<Engine, string>>;
}

/** Checks every keyword (or the given ones) on both engines. One failing engine doesn't stop the other. */
export async function checkRanks(
	brandId: string,
	options: { keywordIds?: string[]; fetcher?: typeof fetch } = {},
): Promise<RankCheckResult> {
	if (!dataForSeoConfigured()) return { ok: false, code: "not-configured", checked: 0, failed: 0, engines: {} };
	const context = await brandContext(brandId);
	const place = await rankMarket(brandId, context.website);
	const keywords = await db
		.select()
		.from(brandKeywords)
		.where(
			options.keywordIds?.length
				? and(eq(brandKeywords.brandId, brandId), inArray(brandKeywords.id, options.keywordIds))
				: eq(brandKeywords.brandId, brandId),
		);
	if (keywords.length === 0) return { ok: false, code: "no-keywords", checked: 0, failed: 0, engines: {} };
	const result: RankCheckResult = { ok: true, checked: 0, failed: 0, engines: {} };
	const jobs = keywords.flatMap((keyword) => ENGINES.map((engine) => ({ keyword, engine })));
	const now = new Date();
	const stopped = new Set<Engine>();
	await inParallel(jobs, 5, async ({ keyword, engine }) => {
		// An engine that refused the market or the credentials is not asked again for the other keywords.
		if (stopped.has(engine)) return;
		try {
			const { path, task } = serpTask(keyword.keyword, place, engine);
			const serp = await dfsPost<SerpResult>(path, task, options.fetcher);
			const reading = readSerp(serp, context.domains, context.competitors, engine === "google");
			await db.insert(brandKeywordRanks).values({
				keywordId: keyword.id,
				brandId,
				engine,
				position: reading.position,
				url: reading.url,
				competitors: reading.competitors,
				aiOverview: reading.aiOverview,
				checkedAt: now,
			});
			if (engine === "google") {
				// The demand page reads the same page's AI Overview sources and questions: a failure there never fails the rank.
				await recordSerpFeatures({
					brandId,
					keywordId: keyword.id,
					keyword: keyword.keyword,
					serp,
					brandDomains: context.domains,
					now,
				}).catch((error) => console.warn("[demand] could not store SERP features", error));
			}
			result.checked++;
		} catch (error) {
			result.failed++;
			result.engines[engine] = dataForSeoErrorCode(error);
			if (failsEveryKeyword(error)) stopped.add(engine);
		}
	});
	await db
		.delete(brandKeywordRanks)
		.where(
			and(
				eq(brandKeywordRanks.brandId, brandId),
				lt(brandKeywordRanks.checkedAt, new Date(now.getTime() - KEPT_DAYS * 86_400_000)),
			),
		);
	const firstError = Object.values(result.engines)[0];
	result.ok = result.checked > 0;
	if (!result.ok) result.code = firstError ?? "api";
	await saveSettings(brandId, {
		ranksCheckedAt: now,
		ranksError: result.ok
			? firstError
				? `partial:${Object.entries(result.engines)
						.map(([e, c]) => `${e}=${c}`)
						.join(",")}`
				: null
			: (result.code ?? null),
	});
	return result;
}

export interface EngineRank {
	position: number | null;
	url: string | null;
	change: number | null;
	checkedAt: string;
	competitors: { name: string; position: number | null }[];
	aiOverview: { cited: boolean; citedUrl: string | null; competitors: string[]; sources: number } | null;
	history: RankPoint[];
}

export interface KeywordRow {
	id: string;
	keyword: string;
	source: string;
	google: EngineRank | null;
	bing: EngineRank | null;
}

type RankRow = typeof brandKeywordRanks.$inferSelect;

function engineRank(readings: RankRow[]): EngineRank | null {
	const [latest, previous] = readings;
	if (!latest) return null;
	return {
		position: latest.position,
		url: latest.url,
		change: rankChange(latest.position, previous ? previous.position : undefined),
		checkedAt: latest.checkedAt.toISOString(),
		competitors: latest.competitors.map((rival) => ({ name: rival.name, position: rival.position })),
		aiOverview: latest.aiOverview ?? null,
		history: readings
			.slice(0, 12)
			.reverse()
			.map((reading) => ({ position: reading.position, checkedAt: reading.checkedAt.toISOString() })),
	};
}

/** Every keyword with its latest position per engine, the change since the check before, and a short history. */
export async function keywordTable(brandId: string): Promise<KeywordRow[]> {
	const since = new Date(Date.now() - 180 * 86_400_000);
	const [keywords, readings] = await Promise.all([
		db.select().from(brandKeywords).where(eq(brandKeywords.brandId, brandId)).orderBy(asc(brandKeywords.createdAt)),
		db
			.select()
			.from(brandKeywordRanks)
			.where(and(eq(brandKeywordRanks.brandId, brandId), gte(brandKeywordRanks.checkedAt, since)))
			.orderBy(desc(brandKeywordRanks.checkedAt)),
	]);
	const grouped = new Map<string, RankRow[]>();
	for (const reading of readings) {
		const key = `${reading.keywordId}:${reading.engine}`;
		grouped.set(key, [...(grouped.get(key) ?? []), reading]);
	}
	return keywords.map((keyword) => ({
		id: keyword.id,
		keyword: keyword.keyword,
		source: keyword.source,
		google: engineRank(grouped.get(`${keyword.id}:google`) ?? []),
		bing: engineRank(grouped.get(`${keyword.id}:bing`) ?? []),
	}));
}

export async function keywordCount(brandId: string): Promise<number> {
	const [row] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(brandKeywords)
		.where(eq(brandKeywords.brandId, brandId));
	return row?.count ?? 0;
}
