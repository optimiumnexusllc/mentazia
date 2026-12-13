/**
 * Google AI Overviews and AI Mode for the brand's tracked keywords. The AI
 * Overview and "People also ask" come from the rank check's results page, so
 * they cost nothing more; AI Mode is a separate paid call, made monthly for the
 * strongest keywords within the budget.
 */

import { and, asc, eq, inArray } from "drizzle-orm";
import { brandMarket } from "../content/market";
import { db } from "../db/db";
import { brandKeywords } from "../db/schema";
import { type AiModeReading, demandSerpFeatures, type SerpReference } from "../db/schema-demand";
import { brandContext } from "../search-engines/brand-context";
import { dataForSeoConfigured, dataForSeoErrorCode, failsEveryKeyword } from "../search-engines/dataforseo";
import { onDomain } from "../search-engines/ranks";
import { paidCall } from "./budget";
import { DFS_PRICES, fetchAiMode, readSerpFeatures, type SerpFeatures } from "./dfs";

const DAY_MS = 86_400_000;
/** Keywords checked in AI Mode per brand and month, strongest first. */
export const AI_MODE_KEYWORDS = 20;
const AI_MODE_MAX_AGE_DAYS = 28;
const MAX_REFERENCES = 20;

/** Called by the rank check with the Google results page it just read. */
export async function recordSerpFeatures(input: {
	brandId: string;
	keywordId: string;
	keyword: string;
	serp: unknown;
	brandDomains: readonly string[];
	now: Date;
}): Promise<void> {
	const features = readSerpFeatures(input.serp as Parameters<typeof readSerpFeatures>[0], input.brandDomains);
	const values = {
		brandId: input.brandId,
		keyword: input.keyword,
		aiOverview: features.aiOverview,
		overviewCited: features.cited,
		overviewReferences: features.references.slice(0, MAX_REFERENCES),
		peopleAlsoAsk: features.peopleAlsoAsk,
		checkedAt: input.now,
	};
	await db
		.insert(demandSerpFeatures)
		.values({ keywordId: input.keywordId, ...values })
		.onConflictDoUpdate({ target: demandSerpFeatures.keywordId, set: values });
}

function aiModeReading(features: SerpFeatures, now: Date): AiModeReading {
	return {
		cited: features.cited,
		references: features.references.slice(0, MAX_REFERENCES),
		checkedAt: now.toISOString(),
	};
}

export interface AiModeRound {
	checked: number;
	skipped: number;
	costUsd: number;
	note: string | null;
}

/**
 * AI Mode for keywords the rank check has read (so their row exists), oldest
 * reading first, at most AI_MODE_KEYWORDS a month, each booked against the budget.
 */
export async function refreshAiMode(
	brandId: string,
	options: { fetcher?: typeof fetch; now?: Date } = {},
): Promise<AiModeRound> {
	const now = options.now ?? new Date();
	const round: AiModeRound = { checked: 0, skipped: 0, costUsd: 0, note: null };
	if (!dataForSeoConfigured()) return { ...round, note: "not-configured" };
	const rows = await db
		.select({
			keywordId: demandSerpFeatures.keywordId,
			keyword: demandSerpFeatures.keyword,
			aiMode: demandSerpFeatures.aiMode,
		})
		.from(demandSerpFeatures)
		.where(eq(demandSerpFeatures.brandId, brandId))
		.orderBy(asc(demandSerpFeatures.keyword));
	const due = rows
		.filter((row) => !row.aiMode || now.getTime() - Date.parse(row.aiMode.checkedAt) >= AI_MODE_MAX_AGE_DAYS * DAY_MS)
		.sort((a, b) => Date.parse(a.aiMode?.checkedAt ?? "1970-01-01") - Date.parse(b.aiMode?.checkedAt ?? "1970-01-01"))
		.slice(0, AI_MODE_KEYWORDS);
	if (due.length === 0) return round;
	const [context, place] = await Promise.all([brandContext(brandId), brandMarket(brandId)]);
	for (const row of due) {
		const outcome = await paidCall({
			brandId,
			key: `ai-mode:${place.market.location}:${place.language}:${row.keyword.toLowerCase()}`,
			costUsd: DFS_PRICES.aiMode,
			now,
			call: () => fetchAiMode(row.keyword, place, [], options.fetcher),
		});
		if (!outcome.ok) {
			round.skipped++;
			round.note = outcome.code === "budget" ? "budget" : dataForSeoErrorCode(outcome.error);
			if (outcome.code === "budget" || failsEveryKeyword(outcome.error)) break;
			continue;
		}
		// Cached answers are shared between brands: whether this brand is cited is read again here.
		const features = {
			...outcome.value,
			cited: outcome.value.references.some((ref) => onDomain(ref.url, context.domains)),
		};
		await db
			.update(demandSerpFeatures)
			.set({ aiMode: aiModeReading(features, now) })
			.where(eq(demandSerpFeatures.keywordId, row.keywordId));
		round.checked++;
		round.costUsd += outcome.costUsd;
	}
	return round;
}

export interface SerpKeywordRow {
	keywordId: string;
	keyword: string;
	checkedAt: string;
	aiOverview: boolean;
	overviewCited: boolean;
	overviewSources: SerpReference[];
	competitorsCited: string[];
	peopleAlsoAsk: string[];
	aiMode: AiModeReading | null;
}

export interface SerpOverview {
	keywords: SerpKeywordRow[];
	tracked: number;
	withOverview: number;
	cited: number;
	/** Domains cited most across the overviews, with how many keywords cite them. */
	topSources: { domain: string; keywords: number; isBrand: boolean }[];
}

const TOP_SOURCES = 10;

function competitorsIn(
	references: readonly SerpReference[],
	competitors: { name: string; domains: string[] }[],
): string[] {
	return competitors
		.filter((rival) => references.some((reference) => onDomain(reference.url, rival.domains)))
		.map((rival) => rival.name);
}

/** The tracked keywords' latest AI Overview and AI Mode readings, with the sources cited most. */
export async function serpOverview(brandId: string): Promise<SerpOverview> {
	const [context, keywords, rows] = await Promise.all([
		brandContext(brandId),
		db.select({ id: brandKeywords.id }).from(brandKeywords).where(eq(brandKeywords.brandId, brandId)),
		db.select().from(demandSerpFeatures).where(eq(demandSerpFeatures.brandId, brandId)),
	]);
	const live = new Set(keywords.map((keyword) => keyword.id));
	const current = rows.filter((row) => live.has(row.keywordId));
	const list: SerpKeywordRow[] = current
		.map((row) => {
			const references = [...row.overviewReferences, ...(row.aiMode?.references ?? [])];
			return {
				keywordId: row.keywordId,
				keyword: row.keyword,
				checkedAt: row.checkedAt.toISOString(),
				aiOverview: row.aiOverview,
				overviewCited: row.overviewCited,
				overviewSources: row.overviewReferences,
				competitorsCited: competitorsIn(references, context.competitors),
				peopleAlsoAsk: row.peopleAlsoAsk,
				aiMode: row.aiMode ?? null,
			};
		})
		.sort((a, b) => Number(b.aiOverview) - Number(a.aiOverview) || a.keyword.localeCompare(b.keyword));
	const counts = current
		.flatMap((row) => [...new Set(row.overviewReferences.map((reference) => reference.domain))])
		.reduce((found, domain) => found.set(domain, (found.get(domain) ?? 0) + 1), new Map<string, number>());
	return {
		keywords: list,
		tracked: keywords.length,
		withOverview: list.filter((row) => row.aiOverview).length,
		cited: list.filter((row) => row.overviewCited).length,
		topSources: [...counts]
			.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
			.slice(0, TOP_SOURCES)
			.map(([domain, count]) => ({ domain, keywords: count, isBrand: onDomain(domain, context.domains) })),
	};
}

/** "People also ask" questions of the brand's keywords: real questions for discovery. */
export async function peopleAlsoAsk(
	brandId: string,
	keywordIds?: readonly string[],
): Promise<{ question: string; keyword: string }[]> {
	const rows = await db
		.select({ keyword: demandSerpFeatures.keyword, questions: demandSerpFeatures.peopleAlsoAsk })
		.from(demandSerpFeatures)
		.where(
			keywordIds
				? and(eq(demandSerpFeatures.brandId, brandId), inArray(demandSerpFeatures.keywordId, [...keywordIds]))
				: eq(demandSerpFeatures.brandId, brandId),
		);
	return rows.flatMap((row) => row.questions.map((question) => ({ question, keyword: row.keyword })));
}
