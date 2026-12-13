/**
 * Monthly prompts asked to AI assistants about a topic, estimated from every
 * reading available and never shown as a measure: each source gives a point
 * and a spread (log scale), the points are averaged with weights that grow as
 * the spread shrinks, and the result is an 80% interval with a confidence level.
 * Search readings share one AI-to-search ratio, so they are pooled as searches
 * first and converted once: the ratio's uncertainty is counted once, not divided
 * among them as if each had its own.
 */

import type { MonthlyVolume } from "../db/schema-content";
import type { DemandConfidence, DemandEstimate, DemandEvidence, DemandSourceKind } from "../db/schema-demand";

/** AI prompts per Google search when the market gives nothing to calibrate on: deliberately vague. */
export const DEFAULT_RATIO = 0.1;
const DEFAULT_RATIO_SPREAD = 1.0;
const MIN_RATIO_SPREAD = 0.25;
const RATIO_MIN = 0.005;
const RATIO_MAX = 3;
/** Keywords with both volumes needed before the market's own ratio replaces the default one. */
export const MIN_CALIBRATION_PAIRS = 3;

/** Spread (standard deviation of log volume) of each source taken alone. */
const AI_VOLUME_SPREAD = 0.35;
const MENTIONS_SPREAD = 0.45;
const GOOGLE_SPREAD = 0.3;
const SEARCH_CONSOLE_SPREAD = 0.7;
const BING_SPREAD = 0.8;
export const SOURCE_SPREAD: Record<DemandSourceKind, number> = {
	"ai-volume": AI_VOLUME_SPREAD,
	"llm-mentions": MENTIONS_SPREAD,
	"google-volume": GOOGLE_SPREAD,
	"search-console": SEARCH_CONSOLE_SPREAD,
	bing: BING_SPREAD,
};
/** Spreads at or under which a combined estimate is called high, then medium, confidence. */
const HIGH_CONFIDENCE_SPREAD = 0.4;
const MEDIUM_CONFIDENCE_SPREAD = 0.75;
/** Turns a median absolute deviation into a standard deviation for normal data. */
const MAD_TO_SD = 1.4826;
const HALF = 2;
const SIGNIFICANT_FROM = 10;
const THOUSANDTHS = 1000;
/** No estimate is tighter than this, however many sources agree. */
const MIN_SPREAD = 0.25;
/** The interval covers this share of likely values; z is its normal quantile. */
export const INTERVAL = 0.8;
const Z80 = 1.2816;
/** A topic's other keywords overlap its strongest one: each counts for half. */
export const OVERLAP_FACTOR = 0.5;
const DAYS_PER_MONTH = 30.4;

export interface Ratio {
	value: number;
	/** Spread of log(ratio). */
	spread: number;
	calibrated: boolean;
	pairs: number;
}

const finite = (value: number | null | undefined): value is number =>
	typeof value === "number" && Number.isFinite(value) && value >= 0;

function median(values: readonly number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / HALF);
	const upper = sorted[middle] as number;
	return sorted.length % HALF ? upper : ((sorted[middle - 1] as number) + upper) / HALF;
}

const thousandths = (value: number) => Math.round(value * THOUSANDTHS) / THOUSANDTHS;

/**
 * The market's own AI-to-Google ratio, from keywords DataForSEO gives both volumes
 * for: their median, with the spread of the logs around it (median absolute deviation).
 */
export function calibrateRatio(pairs: readonly { ai: number | null; google: number | null }[]): Ratio {
	const logs = pairs
		.filter((pair) => finite(pair.ai) && finite(pair.google) && (pair.ai as number) > 0 && (pair.google as number) > 0)
		.map((pair) => Math.log((pair.ai as number) / (pair.google as number)));
	if (logs.length < MIN_CALIBRATION_PAIRS) {
		return { value: DEFAULT_RATIO, spread: DEFAULT_RATIO_SPREAD, calibrated: false, pairs: logs.length };
	}
	const center = median(logs);
	const mad = median(logs.map((value) => Math.abs(value - center))) * MAD_TO_SD;
	const value = Math.min(RATIO_MAX, Math.max(RATIO_MIN, Math.exp(center)));
	return { value, spread: Math.max(MIN_RATIO_SPREAD, mad), calibrated: true, pairs: logs.length };
}

/** Volumes of several keywords of one topic: the strongest in full, the others discounted for overlap. */
export function overlapSum(volumes: readonly number[]): number {
	const sorted = volumes.filter(finite).sort((a, b) => b - a);
	if (sorted.length === 0) return 0;
	return (sorted[0] as number) + OVERLAP_FACTOR * sorted.slice(1).reduce((sum, value) => sum + value, 0);
}

/** Impressions over `days` days, as a monthly figure. */
export function monthlyFrom(impressions: number, days: number): number {
	if (!finite(impressions) || days <= 0) return 0;
	return (impressions * DAYS_PER_MONTH) / days;
}

export interface TopicReadings {
	/** DataForSEO AI keyword volumes, per keyword: null when not covered. */
	ai: { keyword: string; volume: number | null }[];
	google: { keyword: string; volume: number | null }[];
	/** Questions found through LLM mentions, with their AI search volume. */
	mentions?: { keyword: string; volume: number | null }[];
	/** Real impressions of the brand on matching queries, already monthly. */
	searchConsole?: { keyword: string; volume: number }[];
	bing?: { keyword: string; volume: number }[];
}

interface Point {
	evidence: DemandEvidence;
	/** In log1p space. */
	center: number;
	spread: number;
}

function known(list: readonly { keyword: string; volume: number | null }[] | undefined) {
	return (list ?? []).filter((entry): entry is { keyword: string; volume: number } => finite(entry.volume));
}

function point(
	kind: DemandSourceKind,
	list: readonly { keyword: string; volume: number | null }[] | undefined,
): Point | null {
	const usable = known(list);
	if (usable.length === 0) return null;
	const volume = overlapSum(usable.map((entry) => entry.volume));
	return {
		evidence: { kind, volume: Math.round(volume), keywords: usable.map((entry) => entry.keyword) },
		center: Math.log1p(volume),
		spread: SOURCE_SPREAD[kind],
	};
}

/** Inverse-variance mean of independent points, in log space. */
function pool(points: readonly Point[]): { center: number; spread: number } {
	const weights = points.map((entry) => 1 / entry.spread ** HALF);
	const totalWeight = weights.reduce((sum, value) => sum + value, 0);
	const center = points.reduce((sum, entry, index) => sum + (weights[index] as number) * entry.center, 0) / totalWeight;
	return { center, spread: 1 / Math.sqrt(totalWeight) };
}

/** Search readings pooled as searches, then turned into AI prompts with the ratio and its own spread. */
function convertedPoint(searches: readonly Point[], ratio: Ratio): Point | null {
	if (searches.length === 0) return null;
	const pooled = pool(searches);
	return {
		evidence: searches[0]?.evidence as DemandEvidence,
		center: Math.log1p(Math.expm1(pooled.center) * ratio.value),
		spread: Math.hypot(pooled.spread, ratio.spread),
	};
}

/** Two significant digits: a monotone rounding, so low ≤ mid ≤ high survives it. */
export function roundEstimate(value: number): number {
	if (!Number.isFinite(value) || value <= 0) return 0;
	if (value < SIGNIFICANT_FROM) return Math.round(value);
	const scale = SIGNIFICANT_FROM ** (Math.floor(Math.log10(value)) - 1);
	return Math.round(value / scale) * scale;
}

function confidenceOf(spread: number, points: readonly Point[]): DemandConfidence {
	const direct = points.some((entry) => entry.evidence.kind === "ai-volume" || entry.evidence.kind === "llm-mentions");
	if (direct && spread <= HIGH_CONFIDENCE_SPREAD) return "high";
	if (spread <= MEDIUM_CONFIDENCE_SPREAD) return "medium";
	return "low";
}

/**
 * Combines every source of a topic in one market. Search volumes are converted
 * to AI prompts with `ratio`; Search Console and Bing impressions count as
 * searches (they can only be fewer than the real searches). Null with no reading.
 */
export function estimateDemand(readings: TopicReadings, ratio: Ratio): DemandEstimate | null {
	const searchKnown = known(readings.google);
	const impressions = [...(readings.searchConsole ?? []), ...(readings.bing ?? [])];
	const impressionTotal = overlapSum(impressions.map((entry) => entry.volume));
	const googleTotal = overlapSum(searchKnown.map((entry) => entry.volume));
	const present = (entry: Point | null): entry is Point => entry !== null;
	const direct = [point("ai-volume", readings.ai), point("llm-mentions", readings.mentions)].filter(present);
	const searches = [
		point("google-volume", readings.google),
		// Impressions only add something when the search volumes miss them (a market or a long tail DataForSEO doesn't cover).
		impressionTotal > googleTotal ? point("search-console", readings.searchConsole) : null,
		impressionTotal > googleTotal ? point("bing", readings.bing) : null,
	].filter(present);
	const converted = convertedPoint(searches, ratio);
	const points = [...direct, ...searches];
	if (points.length === 0) return null;
	const pooled = pool(converted ? [...direct, converted] : direct);
	const center = pooled.center;
	const spread = Math.max(MIN_SPREAD, pooled.spread);
	return {
		low: roundEstimate(Math.expm1(Math.max(0, center - Z80 * spread))),
		mid: roundEstimate(Math.expm1(center)),
		high: roundEstimate(Math.expm1(center + Z80 * spread)),
		confidence: confidenceOf(spread, points),
		evidence: points.map((entry) => entry.evidence),
		ratio: { value: thousandths(ratio.value), calibrated: ratio.calibrated, pairs: ratio.pairs },
	};
}

/** Scales an estimate to a share of it (a prompt type, one question of a topic). */
export function shareOf(estimate: DemandEstimate, share: number): { low: number; mid: number; high: number } {
	const safe = Number.isFinite(share) ? Math.min(1, Math.max(0, share)) : 0;
	return {
		low: roundEstimate(estimate.low * safe),
		mid: roundEstimate(estimate.mid * safe),
		high: roundEstimate(estimate.high * safe),
	};
}

export type TrendDirection = "growing" | "declining" | "stable";

/** Month-by-month sum of several keywords' trends, oldest first. */
export function sumTrends(trends: readonly (readonly MonthlyVolume[])[]): MonthlyVolume[] {
	const byMonth = trends.flat().reduce((months, month) => {
		const key = `${month.year}-${month.month}`;
		const current = months.get(key) ?? { year: month.year, month: month.month, volume: null };
		const volume = finite(month.volume) ? (current.volume ?? 0) + month.volume : current.volume;
		return months.set(key, { ...current, volume });
	}, new Map<string, MonthlyVolume>());
	return [...byMonth.values()].sort((a, b) => a.year - b.year || a.month - b.month);
}

const TREND_WINDOW = 3;
const TREND_THRESHOLD = 0.15;
const SEASON_MONTHS = 12;
const SEASON_PEAK = 1.3;
const SEASON_MIN_VARIATION = 0.2;

export interface TrendReading {
	direction: TrendDirection | null;
	change: number | null;
	peakMonths: number[];
}

/** Growth or decline (last three months against the first three) and the months that stand out over a full year. */
export function readTrend(trend: readonly MonthlyVolume[]): TrendReading {
	const values = trend.map((month) => month.volume).filter(finite);
	if (values.length < TREND_WINDOW * HALF) return { direction: null, change: null, peakMonths: [] };
	const average = (list: number[]) => list.reduce((sum, value) => sum + value, 0) / list.length;
	const before = average(values.slice(0, TREND_WINDOW));
	const after = average(values.slice(-TREND_WINDOW));
	const change = relativeChange(before, after);
	return {
		direction: directionOf(change),
		change: change === null ? null : thousandths(change),
		peakMonths: peaks(trend),
	};
}

/** Null when growing from nothing: any rise is infinite. */
function relativeChange(before: number, after: number): number | null {
	if (before > 0) return (after - before) / before;
	return after === 0 ? 0 : null;
}

function directionOf(change: number | null): TrendDirection {
	if (change === null || change >= TREND_THRESHOLD) return "growing";
	if (change <= -TREND_THRESHOLD) return "declining";
	return "stable";
}

function peaks(trend: readonly MonthlyVolume[]): number[] {
	const year = trend.filter((month) => finite(month.volume)).slice(-SEASON_MONTHS);
	if (year.length < SEASON_MONTHS) return [];
	const values = year.map((month) => month.volume as number);
	const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
	if (mean <= 0) return [];
	const deviation = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** HALF, 0) / values.length);
	if (deviation / mean < SEASON_MIN_VARIATION) return [];
	return year
		.filter((month) => (month.volume as number) >= mean * SEASON_PEAK)
		.map((month) => month.month)
		.sort((a, b) => a - b);
}
