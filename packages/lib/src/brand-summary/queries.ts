/**
 * Reads a brand's period stats from the rollup tables. Enabled prompts only, and
 * branded prompts (ones naming the brand) are left out: the brand always shows
 * up when asked about by name, which would inflate every number here.
 */

import { type SQL, sql } from "drizzle-orm";
import { db } from "../db/db";
import { SYSTEM_TAGS } from "../db/schema";
import type { CompetitorRow, DomainRow, ModelStatRow, PeriodStats, PromptRow } from "./summary";

async function rows<T>(query: SQL): Promise<T[]> {
	const result = await db.execute(query);
	return result.rows as T[];
}

/** Rollup rows of a brand in [from, to), on its enabled prompts that do not name it. */
export function rollupScope(alias: string, brandId: string, from: Date, to: Date): SQL {
	const a = sql.raw(alias);
	return sql`${a}.brand_id = ${brandId}
		AND ${a}.bucket >= ${from.toISOString()}::timestamptz
		AND ${a}.bucket < ${to.toISOString()}::timestamptz
		AND ${a}.prompt_id IN (
			SELECT id FROM prompts
			WHERE brand_id = ${brandId} AND enabled AND NOT (${SYSTEM_TAGS.BRANDED} = ANY(system_tags))
		)`;
}

export async function loadPeriodStats(brandId: string, from: Date, to: Date): Promise<PeriodStats> {
	const [models, competitors, [competitorTotal], domains, prompts] = await Promise.all([
		rows<ModelStatRow>(sql`
			SELECT r.model,
				sum(r.runs)::int AS "runs",
				sum(r.brand_mentioned_runs)::int AS "mentioned",
				sum(r.positive_runs)::int AS "positive",
				sum(r.neutral_runs)::int AS "neutral",
				sum(r.negative_runs)::int AS "negative",
				sum(r.mixed_runs)::int AS "mixed",
				sum(r.position_sum)::int AS "positionSum",
				sum(r.positioned_runs)::int AS "positionedRuns"
			FROM rollup_prompt_runs r
			WHERE ${rollupScope("r", brandId, from, to)}
			GROUP BY r.model
		`),
		rows<CompetitorRow>(sql`
			SELECT c.competitor_name AS "name", sum(c.runs)::int AS "runs"
			FROM rollup_competitor_mentions c
			WHERE ${rollupScope("c", brandId, from, to)}
			GROUP BY c.competitor_name
			ORDER BY 2 DESC
			LIMIT 8
		`),
		rows<{ runs: number }>(sql`
			SELECT coalesce(sum(c.runs), 0)::int AS "runs"
			FROM rollup_competitor_mentions c
			WHERE ${rollupScope("c", brandId, from, to)}
		`),
		rows<DomainRow>(sql`
			SELECT u.domain, sum(u.citations)::int AS "citations"
			FROM rollup_citation_urls u
			WHERE ${rollupScope("u", brandId, from, to)}
			GROUP BY u.domain
			ORDER BY 2 DESC
			LIMIT 8
		`),
		rows<PromptRow>(sql`
			SELECT r.prompt_id AS "promptId", p.value,
				sum(r.runs)::int AS "runs",
				sum(r.brand_mentioned_runs)::int AS "mentioned"
			FROM rollup_prompt_runs r
			JOIN prompts p ON p.id = r.prompt_id
			WHERE ${rollupScope("r", brandId, from, to)}
			GROUP BY r.prompt_id, p.value
		`),
	]);
	return { from, to, models, competitors, competitorRuns: competitorTotal?.runs ?? 0, domains, prompts };
}

const DAY_MS = 24 * 60 * 60_000;

/** The `days` ending at `now`, and the same length just before it. */
export function periodWindows(now: Date, days: number) {
	const to = new Date(now);
	const from = new Date(to.getTime() - days * DAY_MS);
	const previousFrom = new Date(from.getTime() - days * DAY_MS);
	return { current: { from, to }, previous: { from: previousFrom, to: from } };
}
