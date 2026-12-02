/**
 * Index coverage of a whole site, not just a handful of pages.
 *
 * Google's URL Inspection API answers for one page at a time, within 2,000 calls a
 * day per site. Two things make a full sitemap fit:
 * - a page that drew impressions in the last 28 days is indexed: no call needed;
 * - the remaining pages are inspected a batch a night, in order of need (never
 *   checked, changed since the last check, then problems, then the oldest checks).
 */

import type { GoogleIndexStatus } from "./google";

export type IndexState = "indexed" | "not-indexed" | "excluded" | "unknown";

/** A page as the coverage table holds it, reduced to what planning needs. */
export interface CoverageRow {
	url: string;
	lastmod: Date | null;
	googleState: string | null;
	googleSource: string | null;
	googleCheckedAt: Date | null;
	bingCheckedAt: Date | null;
}

/** Google inspections a brand may spend a night: a quarter of the daily quota, leaving room for retries. */
export const NIGHTLY_INSPECTIONS = 500;
/** Bing has no published quota for GetUrlInfo: stay modest. */
export const NIGHTLY_BING_CHECKS = 100;

const DAY = 86_400_000;

export function stateFromInspection(status: GoogleIndexStatus): IndexState {
	if (status.verdict === "PASS") return "indexed";
	if (/unknown to google|inconnue de google/i.test(status.coverageState)) return "unknown";
	if (status.verdict === "NEUTRAL") return "excluded";
	if (status.verdict === "FAIL") return "not-indexed";
	return "unknown";
}

/** How urgent a new inspection is; lower first. Infinity means "not due". */
function inspectionRank(row: CoverageRow, now: Date): number {
	if (row.googleSource === "traffic") return Number.POSITIVE_INFINITY;
	const checked = row.googleCheckedAt;
	if (!checked) return 0;
	if (row.lastmod && row.lastmod > checked) return 1;
	const age = now.getTime() - checked.getTime();
	if (row.googleState !== "indexed" && age > 7 * DAY) return 2;
	if (age > 30 * DAY) return 3;
	return Number.POSITIVE_INFINITY;
}

function byNewest(a: CoverageRow, b: CoverageRow): number {
	return (b.lastmod?.getTime() ?? 0) - (a.lastmod?.getTime() ?? 0);
}

/** The pages to inspect tonight, most urgent first, never more than the budget. */
export function planInspections(rows: readonly CoverageRow[], now: Date, budget = NIGHTLY_INSPECTIONS): string[] {
	return rows
		.map((row) => ({ row, rank: inspectionRank(row, now) }))
		.filter((entry) => Number.isFinite(entry.rank))
		.sort((a, b) => a.rank - b.rank || byNewest(a.row, b.row))
		.slice(0, budget)
		.map((entry) => entry.row.url);
}

/** Pages Bing should be asked about tonight: never asked, then the oldest answers (after 14 days). */
export function planBingChecks(rows: readonly CoverageRow[], now: Date, budget = NIGHTLY_BING_CHECKS): string[] {
	const due = rows.filter((row) => !row.bingCheckedAt || now.getTime() - row.bingCheckedAt.getTime() > 14 * DAY);
	return due
		.sort((a, b) => (a.bingCheckedAt?.getTime() ?? 0) - (b.bingCheckedAt?.getTime() ?? 0) || byNewest(a, b))
		.slice(0, budget)
		.map((row) => row.url);
}

/** Matching keys for one page: scheme, "www." and a trailing slash aside. */
export function pageKey(url: string): string {
	try {
		const parsed = new URL(url);
		const path = parsed.pathname.replace(/\/+$/, "") || "/";
		return `${parsed.hostname.replace(/^www\./, "").toLowerCase()}${path}${parsed.search}`;
	} catch {
		return url;
	}
}

export interface CoverageCounts {
	total: number;
	indexed: number;
	indexedByTraffic: number;
	notIndexed: number;
	excluded: number;
	unknown: number;
	unchecked: number;
	bingCrawled: number;
	bingNeverCrawled: number;
	bingUnchecked: number;
}

export interface CoverageCountRow {
	googleState: string | null;
	googleSource: string | null;
	bingCheckedAt: Date | null;
	bingLastCrawl: Date | null;
}

export function countCoverage(rows: readonly CoverageCountRow[]): CoverageCounts {
	const counts: CoverageCounts = {
		total: rows.length,
		indexed: 0,
		indexedByTraffic: 0,
		notIndexed: 0,
		excluded: 0,
		unknown: 0,
		unchecked: 0,
		bingCrawled: 0,
		bingNeverCrawled: 0,
		bingUnchecked: 0,
	};
	const google: Record<string, keyof CoverageCounts> = {
		indexed: "indexed",
		"not-indexed": "notIndexed",
		excluded: "excluded",
		unknown: "unknown",
	};
	for (const row of rows) {
		counts[google[row.googleState ?? ""] ?? "unchecked"]++;
		if (row.googleSource === "traffic") counts.indexedByTraffic++;
		if (!row.bingCheckedAt) counts.bingUnchecked++;
		else if (row.bingLastCrawl) counts.bingCrawled++;
		else counts.bingNeverCrawled++;
	}
	return counts;
}

/** Nights before every page has an answer at the current pace. */
export function nightsToFullCoverage(unchecked: number, budget = NIGHTLY_INSPECTIONS): number {
	return Math.ceil(unchecked / budget);
}
