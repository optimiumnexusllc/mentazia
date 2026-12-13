/**
 * Unusual moves, judged two plain ways. A rate over the last week is compared
 * with the four weeks before it by a two-proportion z-test, which knows that 2
 * out of 4 is weaker evidence than 50 out of 100. A single day is compared with
 * the days before it by a robust z-score (median and MAD), which one bad day
 * cannot drag.
 */

export interface Tally {
	hits: number;
	total: number;
}

export interface Shift {
	recentRate: number;
	baselineRate: number;
	/** recentRate − baselineRate, −1..1. */
	diff: number;
	z: number;
}

export type Severity = "high" | "medium";

/** Enough runs on each side that a rate means something. */
export const MIN_RECENT_RUNS = 5;
export const MIN_BASELINE_RUNS = 10;
/** Both are required: a big z on a tiny move is not worth an alert, nor a big move on a hunch. */
export const MIN_SHIFT = 0.15;
export const SHIFT_Z = 2.5;
export const HIGH_Z = 4;
/** The usual threshold for a robust z-score (Iglewicz & Hoaglin). */
export const SPIKE_Z = 3.5;
/** Scales the MAD to a standard deviation for normal data. */
const MAD_SCALE = 0.6745;
/** The mean absolute deviation's scale to a standard deviation, used when the MAD is zero. */
const MEAN_AD_SCALE = 0.7979;
const HALF = 0.5;

const rate = (tally: Tally) => (tally.total > 0 ? tally.hits / tally.total : 0);

export function proportionShift(recent: Tally, baseline: Tally): Shift {
	const recentRate = rate(recent);
	const baselineRate = rate(baseline);
	const pooled = (recent.hits + baseline.hits) / Math.max(1, recent.total + baseline.total);
	const se = Math.sqrt(pooled * (1 - pooled) * (1 / Math.max(1, recent.total) + 1 / Math.max(1, baseline.total)));
	const diff = recentRate - baselineRate;
	return { recentRate, baselineRate, diff, z: se > 0 ? diff / se : 0 };
}

/** The shift when it is unusual, with how strongly; null otherwise. */
export function unusualShift(recent: Tally, baseline: Tally): (Shift & { severity: Severity }) | null {
	if (recent.total < MIN_RECENT_RUNS || baseline.total < MIN_BASELINE_RUNS) return null;
	const shift = proportionShift(recent, baseline);
	if (Math.abs(shift.diff) < MIN_SHIFT || Math.abs(shift.z) < SHIFT_Z) return null;
	return { ...shift, severity: Math.abs(shift.z) >= HIGH_Z ? "high" : "medium" };
}

export function median(values: readonly number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	if (sorted.length === 0) return 0;
	const low = sorted[Math.floor((sorted.length - 1) * HALF)] as number;
	const high = sorted[Math.ceil((sorted.length - 1) * HALF)] as number;
	return (low + high) * HALF;
}

/** How far `value` sits from `reference`, in robust standard deviations. 0 when the reference never moves. */
export function robustZ(value: number, reference: readonly number[]): number {
	if (reference.length === 0) return 0;
	const center = median(reference);
	const mad = median(reference.map((x) => Math.abs(x - center)));
	if (mad > 0) return (MAD_SCALE * (value - center)) / mad;
	const meanAd = reference.reduce((sum, x) => sum + Math.abs(x - center), 0) / reference.length;
	return meanAd > 0 ? (MEAN_AD_SCALE * (value - center)) / meanAd : 0;
}

/** Days whose value stands out from the `window` days before them. */
export function spikes(
	series: readonly { date: string; value: number }[],
	window: number,
): { date: string; value: number; z: number }[] {
	return series.flatMap((point, index) => {
		if (index < window) return [];
		const z = robustZ(
			point.value,
			series.slice(index - window, index).map((p) => p.value),
		);
		return Math.abs(z) >= SPIKE_Z ? [{ ...point, z }] : [];
	});
}
