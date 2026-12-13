import { describe, expect, it } from "vitest";
import { fillGaps, forecastSeries, holtDamped, MIN_FORECAST_DAYS, varianceFactor } from "./forecast";

const days = (values: number[], start = "2026-10-01") =>
	values.map((value, i) => ({
		date: new Date(Date.parse(`${start}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10),
		value,
	}));

/** Deterministic normal noise (Box–Muller over a fixed LCG), so the coverage check never flakes. */
function noise(count: number, sd: number, seed = 7): number[] {
	let state = seed;
	const next = () => {
		state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
		return (state + 1) / 2_147_483_649;
	};
	return Array.from({ length: count }, () => sd * Math.sqrt(-2 * Math.log(next())) * Math.cos(2 * Math.PI * next()));
}

describe("Holt damped-trend forecast", () => {
	it("matches the recursions worked out by hand", () => {
		// l0 = 10, b0 = (13 - 10) / 2 = 1.5 (span of 2 days for a 3-point series)
		// t=1: ŷ = 10 + 0.9·1.5 = 11.35, e = 0.65 → l = 11.35 + 0.5·0.65 = 11.675, b = 1.35 + 0.1·0.65 = 1.415
		// t=2: ŷ = 11.675 + 0.9·1.415 = 12.9485, e = 0.0515 → l = 12.97425, b = 1.27865
		const fit = holtDamped([10, 12, 13], { alpha: 0.5, beta: 0.1, phi: 0.9 });
		expect(fit.level).toBeCloseTo(12.97425, 6);
		expect(fit.trend).toBeCloseTo(1.27865, 6);
		expect(fit.sse).toBeCloseTo(0.65 ** 2 + 0.0515 ** 2, 8);
	});

	it("forecasts a flat series flat, with no width when it never moved", () => {
		const forecast = forecastSeries(days(Array(30).fill(40)), 30);
		expect(forecast).not.toBeNull();
		for (const point of forecast?.points ?? []) {
			expect(point.value).toBeCloseTo(40, 6);
			expect(point.high - point.low).toBeCloseTo(0, 6);
		}
	});

	it("carries a rising trend forward but damps it, below the straight line", () => {
		const forecast = forecastSeries(days(Array.from({ length: 40 }, (_, i) => 20 + i)), 30);
		const last = forecast?.points.at(-1);
		expect(last?.value).toBeGreaterThan(59);
		// The undamped line would reach 89; damping keeps it well under.
		expect(last?.value).toBeLessThan(89);
		expect(forecast?.fit.phi).toBeLessThan(1);
	});

	it("widens the interval with the horizon", () => {
		const values = days(noise(60, 5).map((e) => 50 + e));
		const points = forecastSeries(values, 30)?.points ?? [];
		const width = (i: number) => (points[i]?.high ?? 0) - (points[i]?.low ?? 0);
		expect(width(29)).toBeGreaterThan(width(0));
		expect(varianceFactor({ alpha: 0.3, beta: 0.1, phi: 0.9 }, 1)).toBe(1);
		expect(varianceFactor({ alpha: 0.3, beta: 0.1, phi: 0.9 }, 5)).toBeGreaterThan(1);
	});

	it("covers roughly 80% of next-day values on a noisy level series", () => {
		const series = noise(400, 4, 11).map((e) => 50 + e);
		let inside = 0;
		let tries = 0;
		for (let end = 60; end < series.length; end += 4) {
			const point = forecastSeries(days(series.slice(0, end)), 1)?.points[0];
			const actual = series[end] as number;
			tries += 1;
			if (point && actual >= point.low && actual <= point.high) inside += 1;
		}
		const coverage = inside / tries;
		expect(coverage).toBeGreaterThan(0.65);
		expect(coverage).toBeLessThan(0.95);
	});

	it("keeps percentages within 0–100", () => {
		const forecast = forecastSeries(days(Array.from({ length: 30 }, (_, i) => Math.min(100, 70 + i * 3))), 30);
		for (const point of forecast?.points ?? []) {
			expect(point.high).toBeLessThanOrEqual(100);
			expect(point.low).toBeGreaterThanOrEqual(0);
		}
	});

	it("refuses to forecast from too little history", () => {
		expect(forecastSeries(days(Array(MIN_FORECAST_DAYS - 1).fill(10)), 30)).toBeNull();
	});

	it("fills missing days with a straight line between neighbours", () => {
		const filled = fillGaps([
			{ date: "2026-10-01", value: 10 },
			{ date: "2026-10-04", value: 40 },
		]);
		expect(filled.map((p) => [p.date, p.value])).toEqual([
			["2026-10-01", 10],
			["2026-10-02", 20],
			["2026-10-03", 30],
			["2026-10-04", 40],
		]);
	});
});
