/**
 * "À surveiller": where visibility and share of voice are heading, what moved
 * unusually, and what changed in the last week. Read from the rollups, with the
 * same scope as the weekly digest (enabled, unbranded prompts).
 */

import { type SQL, sql } from "drizzle-orm";
import { db } from "../db/db";
import { SYSTEM_TAGS } from "../db/schema";
import { type Severity, type Shift, spikes, type Tally, unusualShift } from "./anomalies";
import { type DailyPoint, type Forecast, forecastSeries } from "./forecast";

export const RECENT_DAYS = 7;
export const BASELINE_DAYS = 28;
export const HISTORY_DAYS = 90;
export const HORIZON_DAYS = 30;
const DAY_MS = 86_400_000;
const PERCENT = 100;
/** A domain cited this often in a week, and never in the four before, is news. */
const NEW_DOMAIN_MIN_CITATIONS = 2;
const MAX_ITEMS_PER_KIND = 5;
/** A question counts as held when the brand was named in at least half its answers. */
const HELD_RATE = 0.5;
const MIN_QUESTION_RUNS = 3;
const MIN_RECENT_QUESTION_RUNS = 2;
const SPIKE_WINDOW_DAYS = 14;

export type WatchKind =
	| "model-shift"
	| "prompt-shift"
	| "competitor-shift"
	| "visibility-spike"
	| "new-domain"
	| "competitor-ahead"
	| "question-lost"
	| "question-won";

export interface WatchItem {
	kind: WatchKind;
	/** Stable across runs, for alert deduplication. */
	key: string;
	subject: string;
	direction: "up" | "down";
	severity: Severity;
	/** Rates are 0..1. */
	recentRate?: number;
	baselineRate?: number;
	z?: number;
	recentRuns?: number;
	citations?: number;
	/** For competitor-ahead: the brand's own rate over the week. */
	brandRate?: number;
	date?: string;
}

export interface WatchReport {
	generatedAt: string;
	visibility: Forecast | null;
	shareOfVoice: Forecast | null;
	/** The brand's rate over the last week and the four before it; null without runs. */
	brand: { recentRate: number; baselineRate: number; recentRuns: number; baselineRuns: number } | null;
	items: WatchItem[];
}

interface DayRow {
	day: string;
	runs: number;
	mentioned: number;
	competitorMentions: number;
}

interface SplitRow {
	key: string;
	label: string;
	recentHits: number;
	recentTotal: number;
	baseHits: number;
	baseTotal: number;
}

async function rows<T>(query: SQL): Promise<T[]> {
	const result = await db.execute(query);
	return result.rows as T[];
}

function scope(alias: string, brandId: string, from: Date, to: Date): SQL {
	const a = sql.raw(alias);
	return sql`${a}.brand_id = ${brandId}
		AND ${a}.bucket >= ${from.toISOString()}::timestamptz
		AND ${a}.bucket < ${to.toISOString()}::timestamptz
		AND ${a}.prompt_id IN (
			SELECT id FROM prompts
			WHERE brand_id = ${brandId} AND enabled AND NOT (${SYSTEM_TAGS.BRANDED} = ANY(system_tags))
		)`;
}

export function watchWindows(now: Date) {
	const to = now;
	const recentFrom = new Date(now.getTime() - RECENT_DAYS * DAY_MS);
	const baselineFrom = new Date(recentFrom.getTime() - BASELINE_DAYS * DAY_MS);
	const historyFrom = new Date(now.getTime() - HISTORY_DAYS * DAY_MS);
	return { to, recentFrom, baselineFrom, historyFrom };
}

type Windows = ReturnType<typeof watchWindows>;

async function dailyRows(brandId: string, w: Windows): Promise<DayRow[]> {
	return rows<DayRow>(sql`
		WITH runs AS (
			SELECT to_char(date_trunc('day', r.bucket AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
				sum(r.runs)::int AS runs, sum(r.brand_mentioned_runs)::int AS mentioned
			FROM rollup_prompt_runs r WHERE ${scope("r", brandId, w.historyFrom, w.to)} GROUP BY 1
		), rivals AS (
			SELECT to_char(date_trunc('day', c.bucket AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
				sum(c.runs)::int AS mentions
			FROM rollup_competitor_mentions c WHERE ${scope("c", brandId, w.historyFrom, w.to)} GROUP BY 1
		)
		SELECT runs.day, runs.runs, runs.mentioned, coalesce(rivals.mentions, 0)::int AS "competitorMentions"
		FROM runs LEFT JOIN rivals ON rivals.day = runs.day ORDER BY runs.day
	`);
}

function split(alias: string, w: Windows, hits: SQL, total: SQL): SQL {
	const a = sql.raw(alias);
	const recent = sql`${a}.bucket >= ${w.recentFrom.toISOString()}::timestamptz`;
	return sql`
		coalesce(sum(CASE WHEN ${recent} THEN ${hits} END), 0)::int AS "recentHits",
		coalesce(sum(CASE WHEN ${recent} THEN ${total} END), 0)::int AS "recentTotal",
		coalesce(sum(CASE WHEN NOT ${recent} THEN ${hits} END), 0)::int AS "baseHits",
		coalesce(sum(CASE WHEN NOT ${recent} THEN ${total} END), 0)::int AS "baseTotal"`;
}

async function modelSplits(brandId: string, w: Windows): Promise<SplitRow[]> {
	return rows<SplitRow>(sql`
		SELECT r.model AS key, r.model AS label, ${split("r", w, sql`r.brand_mentioned_runs`, sql`r.runs`)}
		FROM rollup_prompt_runs r WHERE ${scope("r", brandId, w.baselineFrom, w.to)} GROUP BY r.model
	`);
}

async function promptSplits(brandId: string, w: Windows): Promise<SplitRow[]> {
	return rows<SplitRow>(sql`
		SELECT r.prompt_id::text AS key, p.value AS label, ${split("r", w, sql`r.brand_mentioned_runs`, sql`r.runs`)}
		FROM rollup_prompt_runs r JOIN prompts p ON p.id = r.prompt_id
		WHERE ${scope("r", brandId, w.baselineFrom, w.to)} GROUP BY r.prompt_id, p.value
	`);
}

async function competitorSplits(brandId: string, w: Windows, totals: Tally[]): Promise<SplitRow[]> {
	const found = await rows<{ name: string; recentHits: number; baseHits: number }>(sql`
		SELECT c.competitor_name AS name,
			coalesce(sum(CASE WHEN c.bucket >= ${w.recentFrom.toISOString()}::timestamptz THEN c.runs END), 0)::int AS "recentHits",
			coalesce(sum(CASE WHEN c.bucket < ${w.recentFrom.toISOString()}::timestamptz THEN c.runs END), 0)::int AS "baseHits"
		FROM rollup_competitor_mentions c WHERE ${scope("c", brandId, w.baselineFrom, w.to)} GROUP BY c.competitor_name
	`);
	const [recent, base] = totals as [Tally, Tally];
	return found.map((row) => ({
		key: row.name,
		label: row.name,
		recentHits: row.recentHits,
		recentTotal: recent.total,
		baseHits: row.baseHits,
		baseTotal: base.total,
	}));
}

async function domainSplits(brandId: string, w: Windows): Promise<{ domain: string; recent: number; base: number }[]> {
	return rows(sql`
		SELECT u.domain,
			coalesce(sum(CASE WHEN u.bucket >= ${w.recentFrom.toISOString()}::timestamptz THEN u.citations END), 0)::int AS recent,
			coalesce(sum(CASE WHEN u.bucket < ${w.recentFrom.toISOString()}::timestamptz THEN u.citations END), 0)::int AS base
		FROM rollup_citation_urls u WHERE ${scope("u", brandId, w.baselineFrom, w.to)} GROUP BY u.domain
	`);
}

const tally = (hits: number, total: number): Tally => ({ hits, total });

function shiftItems(kind: WatchKind, splits: readonly SplitRow[]): WatchItem[] {
	return splits
		.flatMap((row) => {
			const shift = unusualShift(tally(row.recentHits, row.recentTotal), tally(row.baseHits, row.baseTotal));
			return shift ? [shiftItem(kind, row, shift)] : [];
		})
		.sort((a, b) => Math.abs(b.z ?? 0) - Math.abs(a.z ?? 0))
		.slice(0, MAX_ITEMS_PER_KIND);
}

function shiftItem(kind: WatchKind, row: SplitRow, shift: Shift & { severity: Severity }): WatchItem {
	return {
		kind,
		key: `${kind}:${row.key}:${shift.diff > 0 ? "up" : "down"}`,
		subject: row.label,
		direction: shift.diff > 0 ? "up" : "down",
		severity: shift.severity,
		recentRate: shift.recentRate,
		baselineRate: shift.baselineRate,
		z: shift.z,
		recentRuns: row.recentTotal,
	};
}

/** Questions the brand held and lost this week, or won from nothing. Counts too small for a z-test still say this. */
export function questionChanges(splits: readonly SplitRow[]): WatchItem[] {
	return splits.flatMap((row) => {
		if (row.recentTotal < MIN_RECENT_QUESTION_RUNS || row.baseTotal < MIN_QUESTION_RUNS) return [];
		const recent = row.recentHits / row.recentTotal;
		const base = row.baseHits / row.baseTotal;
		const lost = base >= HELD_RATE && row.recentHits === 0;
		const won = row.baseHits === 0 && recent >= HELD_RATE;
		if (!lost && !won) return [];
		const kind: WatchKind = lost ? "question-lost" : "question-won";
		return [
			{
				kind,
				key: `${kind}:${row.key}`,
				subject: row.label,
				direction: lost ? "down" : "up",
				severity: "medium",
				recentRate: recent,
				baselineRate: base,
				recentRuns: row.recentTotal,
			} satisfies WatchItem,
		];
	});
}

export function newDomains(domains: readonly { domain: string; recent: number; base: number }[]): WatchItem[] {
	return domains
		.filter((row) => row.base === 0 && row.recent >= NEW_DOMAIN_MIN_CITATIONS)
		.sort((a, b) => b.recent - a.recent)
		.slice(0, MAX_ITEMS_PER_KIND)
		.map((row) => ({
			kind: "new-domain",
			key: `new-domain:${row.domain}`,
			subject: row.domain,
			direction: "up",
			severity: "medium",
			citations: row.recent,
		}));
}

/** Competitors named in more answers than the brand this week, after a baseline where they were not. */
export function competitorsAhead(brand: SplitRow, rivals: readonly SplitRow[]): WatchItem[] {
	const brandRecent = brand.recentTotal > 0 ? brand.recentHits / brand.recentTotal : 0;
	const brandBase = brand.baseTotal > 0 ? brand.baseHits / brand.baseTotal : 0;
	return rivals.flatMap((rival) => {
		const recent = rival.recentTotal > 0 ? rival.recentHits / rival.recentTotal : 0;
		const base = rival.baseTotal > 0 ? rival.baseHits / rival.baseTotal : 0;
		if (brand.recentTotal < MIN_QUESTION_RUNS || !(recent > brandRecent && base <= brandBase)) return [];
		return [
			{
				kind: "competitor-ahead",
				key: `competitor-ahead:${rival.key}`,
				subject: rival.label,
				direction: "up",
				severity: "high",
				recentRate: recent,
				baselineRate: base,
				brandRate: brandRecent,
			} satisfies WatchItem,
		];
	});
}

export function visibilitySeries(days: readonly DayRow[]): DailyPoint[] {
	return days.filter((d) => d.runs > 0).map((d) => ({ date: d.day, value: (PERCENT * d.mentioned) / d.runs }));
}

export function shareOfVoiceSeries(days: readonly DayRow[]): DailyPoint[] {
	return days
		.filter((d) => d.mentioned + d.competitorMentions > 0)
		.map((d) => ({ date: d.day, value: (PERCENT * d.mentioned) / (d.mentioned + d.competitorMentions) }));
}

function spikeItems(series: readonly DailyPoint[], recentFrom: Date): WatchItem[] {
	const since = recentFrom.toISOString().slice(0, "YYYY-MM-DD".length);
	return spikes(series, SPIKE_WINDOW_DAYS)
		.filter((spike) => spike.date >= since)
		.map((spike) => ({
			kind: "visibility-spike",
			key: `visibility-spike:${spike.date}`,
			subject: spike.date,
			direction: spike.z > 0 ? "up" : "down",
			severity: "medium",
			recentRate: spike.value / PERCENT,
			z: spike.z,
			date: spike.date,
		}));
}

export async function buildWatchReport(brandId: string, now = new Date()): Promise<WatchReport> {
	const w = watchWindows(now);
	const [days, models, prompts, domains] = await Promise.all([
		dailyRows(brandId, w),
		modelSplits(brandId, w),
		promptSplits(brandId, w),
		domainSplits(brandId, w),
	]);
	const sum = (pick: (row: SplitRow) => number) => models.reduce((acc, row) => acc + pick(row), 0);
	const brandRow: SplitRow = {
		key: "brand",
		label: "brand",
		recentHits: sum((r) => r.recentHits),
		recentTotal: sum((r) => r.recentTotal),
		baseHits: sum((r) => r.baseHits),
		baseTotal: sum((r) => r.baseTotal),
	};
	const rivals = await competitorSplits(brandId, w, [
		tally(brandRow.recentHits, brandRow.recentTotal),
		tally(brandRow.baseHits, brandRow.baseTotal),
	]);
	const visibility = visibilitySeries(days);
	const questions = questionChanges(prompts).slice(0, MAX_ITEMS_PER_KIND);
	const told = new Set(questions.map((item) => item.subject));
	const items = [
		...competitorsAhead(brandRow, rivals),
		...shiftItems("model-shift", models),
		...shiftItems(
			"prompt-shift",
			prompts.filter((row) => !told.has(row.label)),
		),
		...shiftItems("competitor-shift", rivals),
		...questions,
		...newDomains(domains),
		...spikeItems(visibility, w.recentFrom),
	];
	return {
		generatedAt: now.toISOString(),
		visibility: forecastSeries(visibility, HORIZON_DAYS),
		shareOfVoice: forecastSeries(shareOfVoiceSeries(days), HORIZON_DAYS),
		brand:
			brandRow.recentTotal + brandRow.baseTotal > 0
				? {
						recentRate: brandRow.recentTotal > 0 ? brandRow.recentHits / brandRow.recentTotal : 0,
						baselineRate: brandRow.baseTotal > 0 ? brandRow.baseHits / brandRow.baseTotal : 0,
						recentRuns: brandRow.recentTotal,
						baselineRuns: brandRow.baseTotal,
					}
				: null,
		items,
	};
}
