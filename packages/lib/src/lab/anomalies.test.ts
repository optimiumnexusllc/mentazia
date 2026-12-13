import { describe, expect, it } from "vitest";
import { median, proportionShift, robustZ, spikes, unusualShift } from "./anomalies";
import { competitorsAhead, newDomains, questionChanges } from "./watch";

describe("unusual shifts", () => {
	it("computes the two-proportion z-score", () => {
		// p1 = 0.2, p0 = 0.6, pooled = 0.4, se = sqrt(0.24 · (1/50 + 1/50)) = sqrt(0.0096) → z ≈ −4.08
		const shift = proportionShift({ hits: 10, total: 50 }, { hits: 30, total: 50 });
		expect(shift.diff).toBeCloseTo(-0.4, 10);
		expect(shift.z).toBeCloseTo(-0.4 / Math.sqrt(0.0096), 10);
	});

	it("flags a large drop on enough runs, and calls it high", () => {
		const shift = unusualShift({ hits: 2, total: 40 }, { hits: 90, total: 150 });
		expect(shift?.severity).toBe("high");
		expect(shift?.diff).toBeLessThan(0);
	});

	it("ignores the same rates on too few runs", () => {
		expect(unusualShift({ hits: 0, total: 3 }, { hits: 6, total: 10 })).toBeNull();
	});

	it("ignores a statistically clear but tiny move", () => {
		expect(unusualShift({ hits: 5200, total: 10_000 }, { hits: 5000, total: 10_000 })).toBeNull();
	});
});

describe("robust spikes", () => {
	it("takes the middle of a sorted list", () => {
		expect(median([3, 1, 2])).toBe(2);
		expect(median([4, 1, 3, 2])).toBe(2.5);
	});

	it("is not dragged by one outlier in the reference", () => {
		const reference = [50, 51, 49, 50, 52, 48, 50, 99];
		expect(Math.abs(robustZ(51, reference))).toBeLessThan(1);
		expect(robustZ(10, reference)).toBeLessThan(-3.5);
	});

	it("finds the one day that stands out", () => {
		const series = Array.from({ length: 20 }, (_, i) => ({
			date: `2026-11-${String(i + 1).padStart(2, "0")}`,
			value: i === 17 ? 5 : 50 + (i % 3),
		}));
		expect(spikes(series, 14).map((s) => s.date)).toEqual(["2026-11-18"]);
	});
});

const row = (key: string, recentHits: number, recentTotal: number, baseHits: number, baseTotal: number) => ({
	key,
	label: key,
	recentHits,
	recentTotal,
	baseHits,
	baseTotal,
});

describe("what changed", () => {
	it("reports a question the brand held and lost", () => {
		const items = questionChanges([row("q1", 0, 4, 8, 10), row("q2", 3, 4, 8, 10)]);
		expect(items).toHaveLength(1);
		expect(items[0]).toMatchObject({ kind: "question-lost", subject: "q1", direction: "down" });
	});

	it("reports a domain cited this week and never before", () => {
		const items = newDomains([
			{ domain: "new.example", recent: 3, base: 0 },
			{ domain: "old.example", recent: 9, base: 4 },
			{ domain: "once.example", recent: 1, base: 0 },
		]);
		expect(items.map((i) => i.subject)).toEqual(["new.example"]);
	});

	it("reports a competitor that moved ahead of the brand", () => {
		const items = competitorsAhead(row("brand", 3, 10, 20, 40), [
			row("Rival", 6, 10, 10, 40),
			row("Other", 1, 10, 1, 40),
		]);
		expect(items.map((i) => i.subject)).toEqual(["Rival"]);
		expect(items[0]?.brandRate).toBeCloseTo(0.3);
	});
});
