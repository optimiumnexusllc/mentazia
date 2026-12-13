/**
 * What the tracked answers say, read from the rollups the dashboard uses: how
 * often each prompt names the brand and its competitors, and the web searches
 * (fan-out) assistants ran while answering.
 */

import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "../db/db";
import { prompts, rollupCompetitorMentions, rollupPromptRuns, rollupWebQueries } from "../db/schema";

export interface PromptVisibility {
	promptId: string;
	value: string;
	runs: number;
	brandRuns: number;
	competitorRuns: number;
	/** Competitors named in its answers, most named first. */
	competitors: { name: string; runs: number }[];
}

export async function promptVisibility(brandId: string, since: Date): Promise<PromptVisibility[]> {
	const [totals, rivals] = await Promise.all([
		db
			.select({
				promptId: rollupPromptRuns.promptId,
				value: prompts.value,
				runs: sql<number>`sum(${rollupPromptRuns.runs})::int`,
				brandRuns: sql<number>`sum(${rollupPromptRuns.brandMentionedRuns})::int`,
				competitorRuns: sql<number>`sum(${rollupPromptRuns.competitorRuns})::int`,
			})
			.from(rollupPromptRuns)
			.innerJoin(prompts, eq(prompts.id, rollupPromptRuns.promptId))
			.where(and(eq(rollupPromptRuns.brandId, brandId), gte(rollupPromptRuns.bucket, since), eq(prompts.enabled, true)))
			.groupBy(rollupPromptRuns.promptId, prompts.value),
		db
			.select({
				promptId: rollupCompetitorMentions.promptId,
				name: rollupCompetitorMentions.competitorName,
				runs: sql<number>`sum(${rollupCompetitorMentions.runs})::int`,
			})
			.from(rollupCompetitorMentions)
			.where(and(eq(rollupCompetitorMentions.brandId, brandId), gte(rollupCompetitorMentions.bucket, since)))
			.groupBy(rollupCompetitorMentions.promptId, rollupCompetitorMentions.competitorName),
	]);
	const byPrompt = rivals.reduce((groups, row) => {
		groups.set(row.promptId, [...(groups.get(row.promptId) ?? []), row]);
		return groups;
	}, new Map<string, typeof rivals>());
	return totals.map((row) => ({
		...row,
		competitors: (byPrompt.get(row.promptId) ?? [])
			.map(({ name, runs }) => ({ name, runs }))
			.sort((a, b) => b.runs - a.runs),
	}));
}

export interface FanoutQuery {
	query: string;
	runs: number;
	promptIds: string[];
}

const FANOUT_LIMIT = 200;

/** Searches assistants ran, normalized as the "Requêtes générées" page counts them. */
export async function fanoutQueries(
	brandId: string,
	since: Date,
	promptIds?: readonly string[],
	limit = FANOUT_LIMIT,
): Promise<FanoutQuery[]> {
	if (promptIds && promptIds.length === 0) return [];
	const rows = await db
		.select({
			query: rollupWebQueries.query,
			runs: sql<number>`sum(${rollupWebQueries.runs})::int`,
			promptIds: sql<string[]>`array_agg(distinct ${rollupWebQueries.promptId})`,
		})
		.from(rollupWebQueries)
		.innerJoin(prompts, eq(prompts.id, rollupWebQueries.promptId))
		.where(
			and(
				eq(rollupWebQueries.brandId, brandId),
				gte(rollupWebQueries.bucket, since),
				sql`${rollupWebQueries.query} <> lower(trim(${prompts.value}))`,
				promptIds ? inArray(rollupWebQueries.promptId, [...promptIds]) : undefined,
			),
		)
		.groupBy(rollupWebQueries.query)
		.orderBy(desc(sql`sum(${rollupWebQueries.runs})`))
		.limit(limit);
	return rows.map((row) => ({ ...row, promptIds: row.promptIds ?? [] }));
}
