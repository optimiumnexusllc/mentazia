/**
 * Keyword volumes for the demand pages, through the content pages' monthly cache
 * (shared by every brand) but booked against the brand's budget. When nothing can
 * be paid for (no DataForSEO, budget spent), whatever the cache holds is used,
 * however old, and the page says so.
 */

import { and, eq, inArray } from "drizzle-orm";
import type { BrandMarket } from "../content/market";
import { cachedVolumes, type KeywordVolume, VOLUME_PRICES } from "../content/volumes";
import { db } from "../db/db";
import { keywordVolumes } from "../db/schema-content";
import { dataForSeoConfigured, dataForSeoErrorCode, definitelyNotBilled } from "../search-engines/dataforseo";
import { reserveBudget, settleBudget } from "./budget";

const KEYWORDS_PER_TASK = 1000;

export interface BudgetedVolumes {
	volumes: Map<string, KeywordVolume>;
	costUsd: number;
	/** Why volumes may be missing or old: not-configured, budget, or a DataForSEO error code. */
	note: string | null;
}

/** The most a refresh of `count` keywords can cost, every keyword missing from the cache. */
export function volumeCostCeiling(count: number): number {
	if (count <= 0) return 0;
	const tasks = Math.ceil(count / KEYWORDS_PER_TASK);
	return tasks * (VOLUME_PRICES.aiTask + VOLUME_PRICES.googleTask) + VOLUME_PRICES.aiKeyword * count;
}

async function fromCacheOnly(keywords: readonly string[], place: BrandMarket): Promise<Map<string, KeywordVolume>> {
	if (keywords.length === 0) return new Map();
	const rows = await db
		.select()
		.from(keywordVolumes)
		.where(
			and(
				inArray(keywordVolumes.keyword, [...keywords]),
				eq(keywordVolumes.locationCode, place.market.location),
				eq(keywordVolumes.languageCode, place.language),
			),
		);
	return new Map(
		rows.map((row) => [
			row.keyword,
			{
				keyword: row.keyword,
				aiVolume: row.aiVolume,
				aiTrend: row.aiTrend,
				googleVolume: row.googleVolume,
				googleTrend: row.googleTrend,
			},
		]),
	);
}

export async function budgetedVolumes(
	brandId: string,
	keywords: readonly string[],
	place: BrandMarket,
	options: { fetcher?: typeof fetch; now?: Date; limit?: number } = {},
): Promise<BudgetedVolumes> {
	const now = options.now ?? new Date();
	const wanted = [...new Set(keywords.map((keyword) => keyword.toLowerCase()).filter(Boolean))];
	if (!dataForSeoConfigured()) {
		return { volumes: await fromCacheOnly(wanted, place), costUsd: 0, note: "not-configured" };
	}
	const ceiling = volumeCostCeiling(wanted.length);
	if (!(await reserveBudget(brandId, ceiling, now, options.limit))) {
		return { volumes: await fromCacheOnly(wanted, place), costUsd: 0, note: "budget" };
	}
	try {
		const result = await cachedVolumes(wanted, place, { fetcher: options.fetcher, now });
		await settleBudget(brandId, ceiling, result.costUsd, now);
		const partial = result.errors.ai && result.errors.google ? result.errors.ai : null;
		return { volumes: result.volumes, costUsd: result.costUsd, note: partial };
	} catch (error) {
		if (definitelyNotBilled(error)) await settleBudget(brandId, ceiling, 0, now);
		return { volumes: await fromCacheOnly(wanted, place), costUsd: 0, note: dataForSeoErrorCode(error) };
	}
}
