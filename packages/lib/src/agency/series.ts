/**
 * A brand's daily figures per AI model, for spreadsheets and BI tools. Read
 * from the rollups with the same scope as the dashboard summary (enabled,
 * unbranded prompts), so the numbers agree with the client report.
 */

import { type SQL, sql } from "drizzle-orm";
import { db } from "../db/db";
import { SYSTEM_TAGS } from "../db/schema";
import { type CsvCell, toCsv } from "./csv";

export interface DailyRunRow {
	day: string;
	model: string;
	runs: number;
	mentioned: number;
	positive: number;
	neutral: number;
	negative: number;
	mixed: number;
}

export interface DailyCountRow {
	day: string;
	model: string;
	value: number;
}

export interface DailySeriesPoint {
	date: string;
	model: string;
	runs: number;
	/** Share of answers that name the brand, 0..1. */
	visibility: number | null;
	mentions: number;
	citations: number;
	/** The brand's mentions over the brand's and its tracked competitors' together, 0..1. */
	shareOfVoice: number | null;
	/** 1 all positive, 0 all negative (neutral and mixed count half), as on the sentiment page. */
	sentiment: number | null;
}

const round = (value: number | null): number | null => (value === null ? null : Math.round(value * 10_000) / 10_000);

export function buildDailySeries(
	runs: readonly DailyRunRow[],
	competitorMentions: readonly DailyCountRow[],
	citations: readonly DailyCountRow[],
): DailySeriesPoint[] {
	const key = (row: { day: string; model: string }) => `${row.day}|${row.model}`;
	const competitors = new Map(competitorMentions.map((row) => [key(row), row.value]));
	const cited = new Map(citations.map((row) => [key(row), row.value]));
	return runs
		.filter((row) => row.runs > 0)
		.map((row) => {
			const rivals = competitors.get(key(row)) ?? 0;
			const assessed = row.positive + row.neutral + row.negative + row.mixed;
			const voices = row.mentioned + rivals;
			return {
				date: row.day,
				model: row.model,
				runs: row.runs,
				visibility: round(row.mentioned / row.runs),
				mentions: row.mentioned,
				citations: cited.get(key(row)) ?? 0,
				shareOfVoice: round(voices > 0 ? row.mentioned / voices : null),
				sentiment: round(assessed > 0 ? (row.positive + (row.neutral + row.mixed) / 2) / assessed : null),
			};
		})
		.sort((a, b) => a.date.localeCompare(b.date) || a.model.localeCompare(b.model));
}

export const SERIES_COLUMNS = [
	"date",
	"model",
	"answers",
	"visibility",
	"mentions",
	"citations",
	"share_of_voice",
	"sentiment",
] as const;

export function seriesToCsv(points: readonly DailySeriesPoint[]): string {
	const rows: CsvCell[][] = points.map((point) => [
		point.date,
		point.model,
		point.runs,
		point.visibility,
		point.mentions,
		point.citations,
		point.shareOfVoice,
		point.sentiment,
	]);
	return toCsv(SERIES_COLUMNS, rows);
}

export interface SeriesOptions {
	/** False sums every model into one row a day, named "all". */
	byModel?: boolean;
	model?: string;
}

function scope(alias: string, brandId: string, from: Date, to: Date, model?: string): SQL {
	const a = sql.raw(alias);
	const onModel = model ? sql` AND ${a}.model = ${model}` : sql``;
	return sql`${a}.brand_id = ${brandId}${onModel}
		AND ${a}.bucket >= ${from.toISOString()}::timestamptz
		AND ${a}.bucket < ${to.toISOString()}::timestamptz
		AND ${a}.prompt_id IN (
			SELECT id FROM prompts
			WHERE brand_id = ${brandId} AND enabled AND NOT (${SYSTEM_TAGS.BRANDED} = ANY(system_tags))
		)`;
}

const modelColumn = (alias: string, byModel: boolean) => (byModel ? sql.raw(`${alias}.model`) : sql`'all'`);

const day = (alias: string) => sql.raw(`to_char(${alias}.bucket AT TIME ZONE 'UTC', 'YYYY-MM-DD')`);

async function rows<T>(query: SQL): Promise<T[]> {
	return (await db.execute(query)).rows as T[];
}

export async function loadDailySeries(
	brandId: string,
	from: Date,
	to: Date,
	{ byModel = true, model }: SeriesOptions = {},
): Promise<DailySeriesPoint[]> {
	const [runs, competitorMentions, citations] = await Promise.all([
		rows<DailyRunRow>(sql`
			SELECT ${day("r")} AS "day", ${modelColumn("r", byModel)} AS "model",
				sum(r.runs)::int AS "runs",
				sum(r.brand_mentioned_runs)::int AS "mentioned",
				sum(r.positive_runs)::int AS "positive",
				sum(r.neutral_runs)::int AS "neutral",
				sum(r.negative_runs)::int AS "negative",
				sum(r.mixed_runs)::int AS "mixed"
			FROM rollup_prompt_runs r
			WHERE ${scope("r", brandId, from, to, model)}
			GROUP BY 1, 2
		`),
		rows<DailyCountRow>(sql`
			SELECT ${day("c")} AS "day", ${modelColumn("c", byModel)} AS "model", sum(c.runs)::int AS "value"
			FROM rollup_competitor_mentions c
			WHERE ${scope("c", brandId, from, to, model)}
			GROUP BY 1, 2
		`),
		rows<DailyCountRow>(sql`
			SELECT ${day("u")} AS "day", ${modelColumn("u", byModel)} AS "model", sum(u.citations)::int AS "value"
			FROM rollup_citation_urls u
			WHERE ${scope("u", brandId, from, to, model)}
			GROUP BY 1, 2
		`),
	]);
	return buildDailySeries(runs, competitorMentions, citations);
}
