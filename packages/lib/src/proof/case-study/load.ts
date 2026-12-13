/** Reads one brand's measurements for a case study. Every query is scoped to that brand's id. */

import { and, eq, gte, isNotNull, lt, min, sql } from "drizzle-orm";
import { rollupScope } from "../../brand-summary/queries";
import { db } from "../../db/db";
import { brands } from "../../db/schema";
import { aiConversionDaily, aiGa4Daily, aiReferralDaily } from "../../db/schema-ai-bots";
import { applyEvents } from "../../db/schema-apply";
import { geoKitAssets, geoKitItems } from "../../db/schema-kit";
import { bareHost } from "../../search-engines/ranks";
import {
	type BeforeAfter,
	type CaseStudyInput,
	type CaseStudyNamingInput,
	DEFAULT_WINDOW_DAYS,
	type EngineCount,
	MAX_WINDOW_DAYS,
	MIN_WINDOW_DAYS,
	type ModelWindowRow,
	type Window,
} from "./build";
import { actionChannel, appliedActionTitle, kitActionTitle } from "./privacy";

const DAY_MS = 86_400_000;

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
	return (await db.execute(query)).rows as T[];
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

async function modelRows(brandId: string, window: Window): Promise<ModelWindowRow[]> {
	return rows<ModelWindowRow>(sql`
		SELECT r.prompt_id::text AS "prompt", r.model,
			sum(r.runs)::int AS "runs",
			sum(r.brand_mentioned_runs)::int AS "mentioned",
			sum(r.position_sum)::int AS "positionSum",
			sum(r.positioned_runs)::int AS "positionedRuns"
		FROM rollup_prompt_runs r
		WHERE ${rollupScope("r", brandId, window.from, window.to)}
		GROUP BY r.prompt_id, r.model
	`);
}

async function competitorRows(brandId: string, window: Window): Promise<EngineCount[]> {
	return rows<EngineCount>(sql`
		SELECT c.prompt_id::text AS "prompt", c.model, sum(c.runs)::int AS "count"
		FROM rollup_competitor_mentions c
		WHERE ${rollupScope("c", brandId, window.from, window.to)}
		GROUP BY c.prompt_id, c.model
	`);
}

function domainMatch(domains: readonly string[]) {
	const conditions = domains.map((domain) => sql`(u.domain = ${domain} OR u.domain LIKE ${`%.${domain}`})`);
	return conditions.length > 0 ? sql.join(conditions, sql` OR `) : sql`false`;
}

async function ownCitationRows(brandId: string, domains: readonly string[], window: Window): Promise<EngineCount[]> {
	return rows<EngineCount>(sql`
		SELECT u.prompt_id::text AS "prompt", u.model, sum(u.citations)::int AS "count"
		FROM rollup_citation_urls u
		WHERE ${rollupScope("u", brandId, window.from, window.to)} AND (${domainMatch(domains)})
		GROUP BY u.prompt_id, u.model
	`);
}

async function weeklyRows(brandId: string, from: Date, to: Date): Promise<CaseStudyInput["weekly"]> {
	return rows(sql`
		SELECT to_char(date_trunc('week', r.bucket AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS "week",
			r.prompt_id::text AS "prompt", r.model,
			sum(r.runs)::int AS "runs", sum(r.brand_mentioned_runs)::int AS "mentioned"
		FROM rollup_prompt_runs r
		WHERE ${rollupScope("r", brandId, from, to)}
		GROUP BY 1, 2, 3
	`);
}

type DailyTable = typeof aiReferralDaily | typeof aiConversionDaily | typeof aiGa4Daily;

/** A daily measure over both windows, or null when it started after the first window began. */
async function dailyMeasure(
	table: DailyTable,
	value: ReturnType<typeof sql<number>>,
	brandId: string,
	windows: { before: Window; after: Window },
): Promise<BeforeAfter | null> {
	const [first] = await db
		.select({ day: min(table.day) })
		.from(table)
		.where(eq(table.brandId, brandId));
	if (!first?.day || first.day > isoDay(windows.before.from)) return null;
	const total = async (window: Window) => {
		const [row] = await db
			.select({ total: value })
			.from(table)
			.where(and(eq(table.brandId, brandId), gte(table.day, isoDay(window.from)), lt(table.day, isoDay(window.to))));
		return Number(row?.total ?? 0);
	};
	return { before: await total(windows.before), after: await total(windows.after) };
}

async function traffic(
	brandId: string,
	windows: { before: Window; after: Window },
): Promise<CaseStudyInput["traffic"]> {
	const [visits, conversions, ga4Sessions, ga4KeyEvents] = await Promise.all([
		dailyMeasure(aiReferralDaily, sql<number>`coalesce(sum(${aiReferralDaily.visits}), 0)`, brandId, windows),
		dailyMeasure(aiConversionDaily, sql<number>`coalesce(sum(${aiConversionDaily.conversions}), 0)`, brandId, windows),
		dailyMeasure(aiGa4Daily, sql<number>`coalesce(sum(${aiGa4Daily.sessions}), 0)`, brandId, windows),
		dailyMeasure(aiGa4Daily, sql<number>`coalesce(sum(${aiGa4Daily.keyEvents}), 0)`, brandId, windows),
	]);
	return { visits, conversions, ga4Sessions, ga4KeyEvents };
}

async function brandActions(brandId: string): Promise<CaseStudyInput["actions"]> {
	const [kit, applied] = await Promise.all([
		db
			.select({ key: geoKitItems.recommendationKey, doneAt: geoKitItems.doneAt })
			.from(geoKitItems)
			.where(and(eq(geoKitItems.brandId, brandId), eq(geoKitItems.status, "done"), isNotNull(geoKitItems.doneAt))),
		db
			.select({
				kind: applyEvents.assetKind,
				recommendationKey: geoKitAssets.recommendationKey,
				channel: applyEvents.channel,
				at: applyEvents.createdAt,
			})
			.from(applyEvents)
			.leftJoin(geoKitAssets, eq(geoKitAssets.id, applyEvents.assetId))
			.where(and(eq(applyEvents.brandId, brandId), eq(applyEvents.action, "apply"), eq(applyEvents.outcome, "ok"))),
	]);
	return [
		...kit.map((item) => ({ date: item.doneAt as Date, title: kitActionTitle(item.key), channel: "kit" })),
		...applied.map((event) => ({
			date: event.at,
			title: appliedActionTitle(event.kind, event.recommendationKey),
			channel: actionChannel(event.channel),
		})),
	];
}

export interface CaseStudyRequest {
	pivot?: Date;
	windowDays?: number;
	now?: Date;
}

export type LoadResult = { ok: true; input: CaseStudyInput } | { ok: false; code: "no-brand" | "no-actions" };

export async function loadCaseStudyInput(
	brandId: string,
	consent: CaseStudyNamingInput,
	request: CaseStudyRequest = {},
): Promise<LoadResult> {
	const [brand] = await db
		.select({ name: brands.name, website: brands.website, additionalDomains: brands.additionalDomains })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!brand) return { ok: false, code: "no-brand" };
	const actions = await brandActions(brandId);
	const firstAction = actions.reduce<Date | null>(
		(first, action) => (!first || action.date < first ? action.date : first),
		null,
	);
	const pivotDate = request.pivot ?? firstAction;
	if (!pivotDate) return { ok: false, code: "no-actions" };
	const now = request.now ?? new Date();
	const days = Math.min(
		MAX_WINDOW_DAYS,
		Math.max(MIN_WINDOW_DAYS, Math.round(request.windowDays ?? DEFAULT_WINDOW_DAYS)),
	);
	const windows = {
		before: { from: new Date(pivotDate.getTime() - days * DAY_MS), to: pivotDate },
		after: { from: new Date(now.getTime() - days * DAY_MS), to: now },
	};
	const domains = [...new Set([brand.website, ...brand.additionalDomains].map(bareHost).filter(Boolean))];
	const [beforeModels, afterModels, beforeCompetitors, afterCompetitors, beforeCited, afterCited, weekly, measured] =
		await Promise.all([
			modelRows(brandId, windows.before),
			modelRows(brandId, windows.after),
			competitorRows(brandId, windows.before),
			competitorRows(brandId, windows.after),
			ownCitationRows(brandId, domains, windows.before),
			ownCitationRows(brandId, domains, windows.after),
			weeklyRows(brandId, windows.before.from, windows.after.to),
			traffic(brandId, windows),
		]);
	return {
		ok: true,
		input: {
			brand: { name: brand.name, website: brand.website },
			consent,
			windows,
			pivot: { date: pivotDate, source: request.pivot ? "manual" : "kit" },
			models: { before: beforeModels, after: afterModels },
			competitorMentions: { before: beforeCompetitors, after: afterCompetitors },
			ownCitations: { before: beforeCited, after: afterCited },
			weekly,
			traffic: measured,
			actions,
			now,
		},
	};
}
