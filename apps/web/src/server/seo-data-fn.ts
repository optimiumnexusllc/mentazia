/**
 * The three SEO views beyond the connections: index coverage of the whole site,
 * keyword positions (any keyword, any market) and inbound links.
 */

import { createServerFn } from "@tanstack/react-start";
import { getLocale, tl } from "@workspace/i18n";
import { db } from "@workspace/lib/db/db";
import { brandKeywords, brandSearchSettings, brandSearchSnapshots } from "@workspace/lib/db/schema";
import { reserveBudget, settleBudget } from "@workspace/lib/demand";
import { isLanguageFor, MARKET_LANGUAGES, type MarketLanguage, marketFor } from "@workspace/lib/markets";
import { type CoverageCounts, dataForSeoConfigured, nightsToFullCoverage } from "@workspace/lib/search-engines";
import type { BacklinksSnapshot } from "@workspace/lib/search-engines/backlinks-sync";
import { BACKLINKS_SYNC_USD, syncBacklinks } from "@workspace/lib/search-engines/backlinks-sync";
import { brandContext } from "@workspace/lib/search-engines/brand-context";
import { type CitedSourcesSnapshot, syncCitedSources } from "@workspace/lib/search-engines/cited-sources";
import {
	type CoverageFilter,
	type CoverageSnapshot,
	coverageCounts,
	coverageCsv,
	coveragePages,
	syncCoverage,
} from "@workspace/lib/search-engines/coverage-sync";
import {
	cleanKeywords,
	MARKETS,
	RANK_DEPTH,
	RANK_KEYWORD_LIMIT,
	suggestKeywords,
} from "@workspace/lib/search-engines/ranks";
import {
	checkRanks,
	ENGINES,
	type KeywordRow,
	keywordCount,
	keywordTable,
	type RankCheckResult,
	rankMarket,
} from "@workspace/lib/search-engines/ranks-sync";
import {
	type BingSnapshot,
	type GoogleSnapshot,
	latestSnapshot,
	searchSettings,
} from "@workspace/lib/search-engines/sync";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { requireBrandSession, requireBrandWrite } from "@/lib/auth/helpers";
import { takeManualSlot } from "@/lib/manual-slot";
import { MAX_OFFSET } from "@/lib/validation-bounds";

const brandInput = z.object({ brandId: z.string() });
const MINUTE = 60_000;

function locale(): "fr" | "en" {
	return getLocale() === "en" ? "en" : "fr";
}

const iso = (date: Date | null | undefined) => date?.toISOString() ?? null;

async function save(brandId: string, values: Partial<typeof brandSearchSettings.$inferInsert>): Promise<void> {
	await db
		.insert(brandSearchSettings)
		.values({ brandId, ...values })
		.onConflictDoUpdate({ target: brandSearchSettings.brandId, set: { ...values, updatedAt: new Date() } });
}

// ── Index coverage ─────────────────────────────────────────────────────────

const FILTERS = ["problems", "not-indexed", "excluded", "unknown", "unchecked", "indexed", "all"] as const;

export interface CoverageView {
	googleLinked: boolean;
	bingLinked: boolean;
	checkedAt: string | null;
	counts: CoverageCounts;
	nightsLeft: number;
	bing: CoverageSnapshot["bing"];
	lastRun: { inspected: number; bingChecked: number; google: string; bingStatus: string } | null;
	history: { date: string; indexed: number; total: number }[];
	page: {
		filter: CoverageFilter;
		offset: number;
		total: number;
		rows: {
			url: string;
			lastmod: string | null;
			googleState: string | null;
			googleSource: string | null;
			googleCoverage: string | null;
			googleImpressions: number;
			googleLastCrawl: string | null;
			googleCheckedAt: string | null;
			bingHttpStatus: number | null;
			bingLastCrawl: string | null;
			bingCheckedAt: string | null;
		}[];
	};
}

async function coverageHistory(brandId: string) {
	const rows = await db
		.select({ data: brandSearchSnapshots.data, fetchedAt: brandSearchSnapshots.fetchedAt })
		.from(brandSearchSnapshots)
		.where(and(eq(brandSearchSnapshots.brandId, brandId), eq(brandSearchSnapshots.provider, "coverage")))
		.orderBy(desc(brandSearchSnapshots.fetchedAt))
		.limit(30);
	return rows.reverse().map((row) => {
		const counts = (row.data as CoverageSnapshot).counts;
		return { date: row.fetchedAt.toISOString(), indexed: counts.indexed, total: counts.total };
	});
}

export const getCoverageFn = createServerFn({ method: "GET" })
	.validator(
		z.object({
			brandId: z.string(),
			filter: z.enum(FILTERS).default("problems"),
			offset: z.number().int().min(0).max(MAX_OFFSET).default(0),
		}),
	)
	.handler(async ({ data }): Promise<CoverageView> => {
		await requireBrandSession(data.brandId);
		const [settings, counts, latest, history, page] = await Promise.all([
			searchSettings(data.brandId),
			coverageCounts(data.brandId),
			latestSnapshot<CoverageSnapshot>(data.brandId, "coverage"),
			coverageHistory(data.brandId),
			coveragePages(data.brandId, data.filter, data.offset, 50),
		]);
		return {
			googleLinked: Boolean(settings?.googleProperty),
			bingLinked: Boolean(settings?.bingApiKey && settings.bingSiteUrl),
			checkedAt: iso(settings?.coverageCheckedAt),
			counts,
			nightsLeft: nightsToFullCoverage(counts.unchecked),
			bing: latest?.data.bing ?? null,
			lastRun: latest
				? {
						inspected: latest.data.inspected,
						bingChecked: latest.data.bingChecked,
						google: latest.data.google,
						bingStatus: latest.data.bingStatus,
					}
				: null,
			history,
			page: {
				filter: data.filter,
				offset: data.offset,
				total: page.total,
				rows: page.rows.map((row) => ({
					url: row.url,
					lastmod: iso(row.lastmod),
					googleState: row.googleState,
					googleSource: row.googleSource,
					googleCoverage: row.googleCoverage,
					googleImpressions: row.googleImpressions,
					googleLastCrawl: iso(row.googleLastCrawl),
					googleCheckedAt: iso(row.googleCheckedAt),
					bingHttpStatus: row.bingHttpStatus,
					bingLastCrawl: iso(row.bingLastCrawl),
					bingCheckedAt: iso(row.bingCheckedAt),
				})),
			},
		};
	});

/** A short pass by hand (the full one runs at night): 50 inspections, 30 Bing checks. */
export const syncCoverageFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`coverage:${data.brandId}`, 10 * MINUTE);
		const result = await syncCoverage(data.brandId, { locale: locale(), inspections: 50, bingChecks: 30 });
		return {
			inspected: result.inspected,
			bingChecked: result.bingChecked,
			google: result.google,
			sitemapPages: result.sitemapPages,
		};
	});

export const coverageCsvFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		return coverageCsv(data.brandId);
	});

// ── Keyword positions ──────────────────────────────────────────────────────

export interface RanksView {
	configured: boolean;
	market: { code: string; language: MarketLanguage; device: "mobile" | "desktop" };
	markets: { code: string; name: string }[];
	keywords: KeywordRow[];
	limit: number;
	depth: number;
	checkedAt: string | null;
	error: string | null;
	suggestions: string[];
}

export const getRanksFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<RanksView> => {
		await requireBrandSession(data.brandId);
		const context = await brandContext(data.brandId);
		const [settings, place, keywords, google, bing] = await Promise.all([
			searchSettings(data.brandId),
			rankMarket(data.brandId, context.website),
			keywordTable(data.brandId),
			latestSnapshot<GoogleSnapshot>(data.brandId, "google"),
			latestSnapshot<BingSnapshot>(data.brandId, "bing"),
		]);
		const queries = [
			...(google?.data.performance.queries ?? []),
			...(bing?.data.queries ?? []).map((query) => ({ key: query.query, impressions: query.impressions })),
		];
		const fr = locale() === "fr";
		return {
			configured: dataForSeoConfigured(),
			market: { code: place.market.code, language: place.language, device: place.device },
			markets: MARKETS.map((market) => ({ code: market.code, name: fr ? market.fr : market.en })),
			keywords,
			limit: RANK_KEYWORD_LIMIT,
			depth: RANK_DEPTH,
			checkedAt: iso(settings?.ranksCheckedAt),
			error: settings?.ranksError ?? null,
			suggestions: suggestKeywords(
				queries,
				keywords.map((keyword) => keyword.keyword),
				context.terms,
			),
		};
	});

export const setRankMarketFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			country: z.string().length(2),
			language: z.enum(MARKET_LANGUAGES),
			device: z.enum(["mobile", "desktop"]),
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		const market = marketFor(data.country);
		if (!market) throw new Error("country");
		if (!isLanguageFor(market, data.language)) throw new Error("language");
		await save(data.brandId, { rankCountry: data.country, rankLanguage: data.language, rankDevice: data.device });
		return { ok: true };
	});

/** A live SERP task with the AI Overview loaded, rounded up: what one keyword costs on one engine. */
const RANK_TASK_USD = 0.004;

const budgetSpent = () =>
	new Error(
		tl(
			"Budget de données de recherche épuisé pour ce mois, ou offre inactive.",
			"This month's search data budget is spent, or the plan is inactive.",
		),
	);

/**
 * Checks the given keywords (all of them when omitted) within the brand's
 * monthly DataForSEO budget, which is zero without an active plan; null when
 * the check doesn't fit in what is left.
 */
async function budgetedRankCheck(brandId: string, keywordIds?: string[]): Promise<RankCheckResult | null> {
	const count = keywordIds?.length ?? (await keywordCount(brandId));
	const reserved = count * ENGINES.length * RANK_TASK_USD;
	if (!(await reserveBudget(brandId, reserved))) return null;
	const result = await checkRanks(brandId, { keywordIds }).catch(async (error: unknown) => {
		await settleBudget(brandId, reserved, 0);
		throw error;
	});
	await settleBudget(brandId, reserved, result.checked * RANK_TASK_USD);
	return result;
}

/**
 * New keywords are checked at once so the table isn't empty until next week —
 * at most once an hour (the manual check's slot), and only within the budget.
 * Otherwise they wait for the weekly pass.
 */
async function checkNewKeywords(brandId: string, keywordIds: string[]): Promise<RankCheckResult | null> {
	if (keywordIds.length === 0 || !dataForSeoConfigured()) return null;
	try {
		takeManualSlot(`ranks:${brandId}`, 60 * MINUTE);
	} catch {
		return null;
	}
	return budgetedRankCheck(brandId, keywordIds);
}

export const addKeywordsFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			text: z.string().max(20_000),
			source: z.enum(["manual", "search-console"]).default("manual"),
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		const wanted = cleanKeywords(data.text);
		if (wanted.length === 0) {
			throw new Error(tl("Saisissez au moins un mot-clé.", "Enter at least one keyword."));
		}
		const room = RANK_KEYWORD_LIMIT - (await keywordCount(data.brandId));
		if (room <= 0) {
			throw new Error(
				tl(
					`Vous suivez déjà ${RANK_KEYWORD_LIMIT} mots-clés, le maximum. Retirez-en pour en ajouter.`,
					`You already follow ${RANK_KEYWORD_LIMIT} keywords, the maximum. Remove some to add others.`,
				),
			);
		}
		const added = await db
			.insert(brandKeywords)
			.values(wanted.slice(0, room).map((keyword) => ({ brandId: data.brandId, keyword, source: data.source })))
			.onConflictDoNothing()
			.returning({ id: brandKeywords.id });
		await save(data.brandId, {});
		const check = await checkNewKeywords(
			data.brandId,
			added.map((row) => row.id),
		);
		return { added: added.length, skipped: wanted.length - added.length, check };
	});

export const removeKeywordsFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), ids: z.array(z.string().uuid()).min(1).max(200) }))
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		await db
			.delete(brandKeywords)
			.where(and(eq(brandKeywords.brandId, data.brandId), inArray(brandKeywords.id, data.ids)));
		return { ok: true };
	});

export const checkRanksFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`ranks:${data.brandId}`, 60 * MINUTE);
		if (!dataForSeoConfigured()) return checkRanks(data.brandId);
		const result = await budgetedRankCheck(data.brandId);
		if (!result) throw budgetSpent();
		return result;
	});

// ── Links ──────────────────────────────────────────────────────────────────

export interface LinksView {
	configured: boolean;
	backlinks: (BacklinksSnapshot & { fetchedAt: string }) | null;
	backlinksCheckedAt: string | null;
	backlinksError: string | null;
	cited: (CitedSourcesSnapshot & { fetchedAt: string }) | null;
	bing: BingSnapshot["links"] | null;
	bingLinked: boolean;
}

export const getLinksFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<LinksView> => {
		await requireBrandSession(data.brandId);
		const [settings, backlinks, cited, bing] = await Promise.all([
			searchSettings(data.brandId),
			latestSnapshot<BacklinksSnapshot>(data.brandId, "backlinks"),
			latestSnapshot<CitedSourcesSnapshot>(data.brandId, "cited-sources"),
			latestSnapshot<BingSnapshot>(data.brandId, "bing"),
		]);
		return {
			configured: dataForSeoConfigured(),
			backlinks: backlinks ? { ...backlinks.data, fetchedAt: backlinks.fetchedAt.toISOString() } : null,
			backlinksCheckedAt: iso(settings?.backlinksCheckedAt),
			backlinksError: settings?.backlinksError ?? null,
			cited: cited ? { ...cited.data, fetchedAt: cited.fetchedAt.toISOString() } : null,
			bing: settings?.bingApiKey ? (bing?.data.links ?? null) : null,
			bingLinked: Boolean(settings?.bingApiKey),
		};
	});

export const syncBacklinksFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`backlinks:${data.brandId}`, 60 * MINUTE);
		if (!dataForSeoConfigured()) return syncBacklinks(data.brandId);
		if (!(await reserveBudget(data.brandId, BACKLINKS_SYNC_USD))) throw budgetSpent();
		return syncBacklinks(data.brandId);
	});

export const syncCitedSourcesFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`cited:${data.brandId}`, 10 * MINUTE);
		const result = await syncCitedSources(data.brandId);
		return { pages: result.sources.length };
	});
