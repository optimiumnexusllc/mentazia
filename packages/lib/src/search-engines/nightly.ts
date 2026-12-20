/**
 * The nightly round over every brand, one after the other (search engine quotas
 * are per site). Daily: IndexNow, Search Console, Bing and index coverage.
 * Weekly: keyword positions, links, and the pages AI assistants cite.
 */

import { eq, sql } from "drizzle-orm";
import { db } from "../db/db";
import { monthlyBudget } from "../demand/budget";
import { brandKeywords, brandSearchSettings, brands } from "../db/schema";
import { syncBacklinks } from "./backlinks-sync";
import { syncCitedSources } from "./cited-sources";
import { syncCoverage } from "./coverage-sync";
import { dataForSeoConfigured } from "./dataforseo";
import { checkRanks } from "./ranks-sync";
import { runIndexNow, syncBing, syncGoogle } from "./sync";

export interface NightlyResult {
	brands: number;
	indexnow: number;
	google: number;
	bing: number;
	coverage: number;
	ranks: number;
	backlinks: number;
	citedSources: number;
	failed: number;
}

const HOUR = 3_600_000;

type Settings = typeof brandSearchSettings.$inferSelect;

function olderThan(at: Date | null | undefined, hours: number, now: Date): boolean {
	return !at || now.getTime() - at.getTime() > hours * HOUR;
}

async function dailyTasks(settings: Settings, now: Date, result: NightlyResult): Promise<void> {
	const id = settings.brandId;
	if (settings.indexnowEnabled && settings.indexnowKey && olderThan(settings.indexnowLastAt, 20, now)) {
		if ((await runIndexNow(id)).ok) result.indexnow++;
	}
	if (settings.googleProperty && olderThan(settings.googleCheckedAt, 20, now) && (await syncGoogle(id)).ok) {
		result.google++;
	}
	if (settings.bingApiKey && olderThan(settings.bingCheckedAt, 20, now) && (await syncBing(id)).ok) result.bing++;
	if ((settings.googleProperty || settings.bingApiKey) && olderThan(settings.coverageCheckedAt, 20, now)) {
		await syncCoverage(id, { now });
		result.coverage++;
	}
}

async function weeklyTasks(
	settings: Settings | null,
	brandId: string,
	keywords: number,
	now: Date,
	result: NightlyResult,
): Promise<void> {
	const week = 6.5 * 24;
	// DataForSEO is paid per request: only for brands whose plan carries a budget (none once the plan ends).
	const paidWork = keywords > 0 || Boolean(settings?.backlinksCheckedAt);
	if (paidWork && dataForSeoConfigured() && (await monthlyBudget(brandId)) > 0) {
		if (keywords > 0 && olderThan(settings?.ranksCheckedAt, week, now) && (await checkRanks(brandId)).ok) {
			result.ranks++;
		}
		// Links are paid per request: only for brands that asked for them once.
		if (settings?.backlinksCheckedAt && olderThan(settings.backlinksCheckedAt, week, now)) {
			if ((await syncBacklinks(brandId, now)).ok) result.backlinks++;
		}
	}
	if (olderThan(settings?.citedSourcesCheckedAt, week, now)) {
		await syncCitedSources(brandId, now);
		result.citedSources++;
	}
}

export async function syncAllSearchEngines(now = new Date()): Promise<NightlyResult> {
	const rows = await db
		.select({
			brandId: brands.id,
			settings: brandSearchSettings,
			keywords: sql<number>`(select count(*)::int from ${brandKeywords} where ${brandKeywords.brandId} = ${brands.id})`,
		})
		.from(brands)
		.leftJoin(brandSearchSettings, eq(brandSearchSettings.brandId, brands.id))
		.where(eq(brands.enabled, true));
	const result: NightlyResult = {
		brands: rows.length,
		indexnow: 0,
		google: 0,
		bing: 0,
		coverage: 0,
		ranks: 0,
		backlinks: 0,
		citedSources: 0,
		failed: 0,
	};
	for (const row of rows) {
		try {
			if (row.settings) await dailyTasks(row.settings, now, result);
			await weeklyTasks(row.settings, row.brandId, row.keywords, now, result);
		} catch (error) {
			result.failed++;
			console.error("[search-engines]", row.brandId, error);
		}
	}
	return result;
}
