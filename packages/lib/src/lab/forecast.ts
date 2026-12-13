/**
 * Holt's linear smoothing with a damped trend, in error-correction form
 * (Hyndman & Athanasopoulos, ETS(A,Ad,N)). The smoothing weights are picked from
 * a small grid by one-step-ahead squared error, so every number can be explained:
 * a level, a trend that fades out, and an interval that widens with the horizon.
 */

export interface DailyPoint {
	/** "YYYY-MM-DD". */
	date: string;
	value: number;
}

export interface ForecastPoint extends DailyPoint {
	low: number;
	high: number;
}

export interface HoltParams {
	alpha: number;
	beta: number;
	phi: number;
}

export interface HoltFit extends HoltParams {
	level: number;
	trend: number;
	/** Residual standard deviation of the one-step-ahead errors. */
	sigma: number;
	sse: number;
}

export interface Forecast {
	history: DailyPoint[];
	points: ForecastPoint[];
	fit: HoltFit;
	/** The interval's coverage, 0..1. */
	coverage: number;
	/** Expected change over the horizon, in the series' unit. */
	change: number;
}

const GRID_TENTHS = 10;
/** 0.1, 0.2 … 0.9 */
const ALPHAS = Array.from({ length: GRID_TENTHS - 1 }, (_, i) => (i + 1) / GRID_TENTHS);
const HUNDREDTH = 0.01;
const TREND_WEIGHT_STEPS = [0, 1, 5, 10, 20] as const;
const BETAS = TREND_WEIGHT_STEPS.map((steps) => steps * HUNDREDTH);
const PHI_STEPS = [80, 90, 95, 98] as const;
/** Damped only: an undamped trend carried a month ahead turns any wobble into a cliff. */
const PHIS = PHI_STEPS.map((steps) => steps * HUNDREDTH);
const PERCENT_BOUNDS = { min: 0, max: 100 } as const;
/** z for a two-sided 80% interval: wide enough to be honest, narrow enough to read. */
const Z_80 = 1.2816;
export const FORECAST_COVERAGE = 0.8;
/** Fewer days than this and the trend is noise. */
export const MIN_FORECAST_DAYS = 14;
const INITIAL_TREND_DAYS = 7;
/** Level and trend are estimated, so two degrees of freedom are spent. */
const FITTED_STATES = 2;
const DAY_MS = 86_400_000;
const ISO_DATE_LENGTH = 10;
const square = (value: number) => value * value;

function initialState(values: readonly number[]): { level: number; trend: number } {
	const first = values[0] ?? 0;
	const span = Math.min(INITIAL_TREND_DAYS, values.length - 1);
	return { level: first, trend: span > 0 ? ((values[span] ?? first) - first) / span : 0 };
}

/** Runs the recursions over the series with fixed weights; the first value seeds the level. */
export function holtDamped(values: readonly number[], params: HoltParams): HoltFit {
	const start = initialState(values);
	const state = values.slice(1).reduce(
		(acc, y) => {
			const predicted = acc.level + params.phi * acc.trend;
			const error = y - predicted;
			return {
				level: predicted + params.alpha * error,
				trend: params.phi * acc.trend + params.beta * error,
				sse: acc.sse + error * error,
			};
		},
		{ ...start, sse: 0 },
	);
	const dof = Math.max(1, values.length - 1 - FITTED_STATES);
	return { ...params, level: state.level, trend: state.trend, sse: state.sse, sigma: Math.sqrt(state.sse / dof) };
}

export function fitHolt(values: readonly number[]): HoltFit {
	const candidates = ALPHAS.flatMap((alpha) =>
		BETAS.filter((beta) => beta <= alpha).flatMap((beta) =>
			PHIS.map((phi) => holtDamped(values, { alpha, beta, phi })),
		),
	);
	return candidates.reduce((best, fit) => (fit.sse < best.sse ? fit : best));
}

/** φ + φ² + … + φʰ */
function dampedSum(phi: number, h: number): number {
	return Array.from({ length: h }, (_, i) => phi ** (i + 1)).reduce((sum, term) => sum + term, 0);
}

/** h-step forecast variance factor: 1 + Σ_{j<h} (α + β(φ + … + φʲ))². */
export function varianceFactor(fit: HoltParams, h: number): number {
	return Array.from({ length: h - 1 }, (_, i) => square(fit.alpha + fit.beta * dampedSum(fit.phi, i + 1))).reduce(
		(sum, term) => sum + term,
		1,
	);
}

function addDays(date: string, days: number): string {
	return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, ISO_DATE_LENGTH);
}

/** Days without data are filled by straight lines between their neighbours, so the recursion keeps a daily step. */
export function fillGaps(points: readonly DailyPoint[]): DailyPoint[] {
	const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
	return sorted.flatMap((point, index) => {
		const next = sorted[index + 1];
		if (!next) return [point];
		const gap = Math.round((Date.parse(next.date) - Date.parse(point.date)) / DAY_MS);
		return Array.from({ length: Math.max(1, gap) }, (_, step) => ({
			date: addDays(point.date, step),
			value: point.value + ((next.value - point.value) * step) / Math.max(1, gap),
		}));
	});
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Null with fewer than MIN_FORECAST_DAYS days. Values are clamped to [min, max] (0..100 for percentages). */
export function forecastSeries(
	points: readonly DailyPoint[],
	horizonDays: number,
	bounds: { min: number; max: number } = PERCENT_BOUNDS,
): Forecast | null {
	const history = fillGaps(points);
	if (history.length < MIN_FORECAST_DAYS) return null;
	const values = history.map((point) => point.value);
	const fit = fitHolt(values);
	const last = history[history.length - 1] as DailyPoint;
	const forecastPoints = Array.from({ length: horizonDays }, (_, i) => {
		const h = i + 1;
		const mean = fit.level + dampedSum(fit.phi, h) * fit.trend;
		const half = Z_80 * fit.sigma * Math.sqrt(varianceFactor(fit, h));
		return {
			date: addDays(last.date, h),
			value: clamp(mean, bounds.min, bounds.max),
			low: clamp(mean - half, bounds.min, bounds.max),
			high: clamp(mean + half, bounds.min, bounds.max),
		};
	});
	const end = forecastPoints[forecastPoints.length - 1];
	return {
		history,
		points: forecastPoints,
		fit,
		coverage: FORECAST_COVERAGE,
		change: end ? end.value - fit.level : 0,
	};
}
