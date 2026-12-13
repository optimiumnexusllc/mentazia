/**
 * "AI influence": an estimate, never a measure, of direct and organic revenue associated with AI visibility.
 * People often buy after an AI answer without clicking its link (they type the address, search the name). The
 * method: weekly direct + organic GA4 revenue regressed on the brand's weekly visibility in tracked AI answers,
 * with the week number as a second variable so a shared upward trend (growth, season) is not read as AI's doing.
 * Shown only when the association is clear: at least MIN_WEEKS weeks and a 95 % interval for the visibility
 * coefficient entirely above zero. It is a correlation: the page and the report say so.
 */

export const MIN_WEEKS = 12;
const PARAMS = 3;
const PERCENT = 100;
const NORMAL_975 = 1.96;
const SINGULAR = 1e-12;

/** Student t, two-sided 95 %, for 9 to 30 degrees of freedom; beyond, the normal value. */
const T_975_TABLE =
	"2.262 2.228 2.201 2.179 2.16 2.145 2.131 2.12 2.11 2.101 2.093 2.086 2.08 2.074 2.069 2.064 2.06 2.056 2.052 2.048 2.045 2.042"
		.split(" ")
		.map(Number);
const T_TABLE_FIRST_DF = 9;
const AXES = Array.from({ length: PARAMS }, (_, i) => i);
const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const DAY_LENGTH = 10;

const dayTime = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** Weeks since `first`, so a week missing from the series leaves a gap in the trend instead of closing it. */
export function weekOffset(week: string, first: string): number {
	return Math.round((dayTime(week) - dayTime(first)) / (WEEK_DAYS * DAY_MS));
}

/**
 * The weeks (keyed by their Monday, "YYYY-MM-DD") whose seven days all lie within the days the channel data
 * covers: a week cut by the start or the end of the data would look like a drop in revenue.
 */
export function fullWeeks<T extends { week: string }>(
	rows: readonly T[],
	coverage: { first: string | null; last: string | null },
): T[] {
	const { first, last } = coverage;
	if (!first || !last) return [];
	return rows.filter((row) => {
		const end = new Date(dayTime(row.week) + (WEEK_DAYS - 1) * DAY_MS).toISOString().slice(0, DAY_LENGTH);
		return row.week >= first && end <= last;
	});
}

export function tCritical(df: number): number {
	return T_975_TABLE[df - T_TABLE_FIRST_DF] ?? NORMAL_975;
}

export interface WeekPoint {
	/** The week's Monday, "YYYY-MM-DD". */
	week: string;
	/** Share of tracked answers mentioning the brand, 0..1. */
	visibility: number;
	/** Direct + organic GA4 revenue that week, in one currency. */
	revenue: number;
}

export type Influence =
	| { status: "insufficient"; reason: "weeks" | "no-variation" | "not-significant"; weeks: number }
	| {
			status: "estimate";
			weeks: number;
			/** Revenue per week for one more point (1 %) of visibility, with its 95 % interval. */
			perPoint: { value: number; low: number; high: number };
			r2: number;
			/** Revenue of the period associated with visibility above the lowest level seen, with its interval. */
			period: { value: number; low: number; high: number };
	  };

type Matrix = number[][];

function invert3(m: Matrix): Matrix | null {
	const [[a, b, c], [d, e, f], [g, h, i]] = m;
	const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
	if (Math.abs(det) < SINGULAR) return null;
	const cof = [
		[e * i - f * h, c * h - b * i, b * f - c * e],
		[f * g - d * i, a * i - c * g, c * d - a * f],
		[d * h - e * g, b * g - a * h, a * e - b * d],
	];
	return cof.map((row) => row.map((value) => value / det));
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** Ordinary least squares of y on [1, x1, x2]: coefficients, the inverse of X'X and the residual variance. */
export function ols(rows: { y: number; x1: number; x2: number }[]) {
	const xs = rows.map((row) => [1, row.x1, row.x2]);
	const xtx = AXES.map((r) => AXES.map((c) => sum(xs.map((x) => x[r] * x[c]))));
	const inverse = invert3(xtx);
	if (!inverse) return null;
	const xty = AXES.map((r) => sum(xs.map((x, k) => x[r] * rows[k].y)));
	const beta = inverse.map((row) => sum(row.map((value, k) => value * xty[k])));
	const residuals = rows.map((row, k) => row.y - sum(xs[k].map((value, j) => value * beta[j])));
	const sse = sum(residuals.map((r) => r * r));
	const mean = sum(rows.map((row) => row.y)) / rows.length;
	const sst = sum(rows.map((row) => (row.y - mean) * (row.y - mean)));
	const df = rows.length - PARAMS;
	return { beta, inverse, variance: df > 0 ? sse / df : Number.NaN, r2: sst > 0 ? 1 - sse / sst : 0, df };
}

/** `periodVisibility`: the period's mean visibility (0..1); `periodWeeks`: its length in weeks. */
export function estimateInfluence(
	points: readonly WeekPoint[],
	periodVisibility: number,
	periodWeeks: number,
): Influence {
	const weeks = points.length;
	if (weeks < MIN_WEEKS) return { status: "insufficient", reason: "weeks", weeks };
	const visibilities = points.map((p) => p.visibility * PERCENT);
	if (Math.max(...visibilities) === Math.min(...visibilities)) {
		return { status: "insufficient", reason: "no-variation", weeks };
	}
	const fit = ols(
		points.map((p) => ({ y: p.revenue, x1: p.visibility * PERCENT, x2: weekOffset(p.week, points[0].week) })),
	);
	if (!fit || !(fit.variance >= 0)) return { status: "insufficient", reason: "no-variation", weeks };
	const slope = fit.beta[1];
	const margin = tCritical(fit.df) * Math.sqrt(fit.variance * fit.inverse[1][1]);
	if (slope - margin <= 0) return { status: "insufficient", reason: "not-significant", weeks };
	const above = Math.max(0, periodVisibility * PERCENT - Math.min(...visibilities)) * periodWeeks;
	return {
		status: "estimate",
		weeks,
		perPoint: { value: slope, low: slope - margin, high: slope + margin },
		r2: fit.r2,
		period: { value: slope * above, low: (slope - margin) * above, high: (slope + margin) * above },
	};
}
