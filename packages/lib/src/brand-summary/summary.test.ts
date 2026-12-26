import { describe, expect, it } from "vitest";
import {
	comparePeriods,
	geoGrade,
	geoScore,
	type ModelStatRow,
	type PeriodStats,
	percent,
	summarizePeriod,
} from "./summary";

const from = new Date("2026-11-16T00:00:00Z");
const to = new Date("2026-11-23T00:00:00Z");

function model(name: string, runs: number, mentioned: number, extra: Partial<ModelStatRow> = {}): ModelStatRow {
	return {
		model: name,
		runs,
		mentioned,
		positive: 0,
		neutral: 0,
		negative: 0,
		mixed: 0,
		positionSum: 0,
		positionedRuns: 0,
		...extra,
	};
}

function stats(partial: Partial<PeriodStats>): PeriodStats {
	const competitorRuns = (partial.competitors ?? []).reduce((sum, row) => sum + row.runs, 0);
	return { from, to, models: [], competitors: [], competitorRuns, domains: [], prompts: [], ...partial };
}

describe("summarizePeriod", () => {
	it("is empty but well formed with no runs", () => {
		const summary = summarizePeriod(stats({}), "Acme");
		expect(summary.runs).toBe(0);
		expect(summary.visibility).toBeNull();
		expect(summary.averagePosition).toBeNull();
		expect(summary.shareOfVoice).toEqual([{ name: "Acme", runs: 0, isBrand: true, share: 0 }]);
		expect(summary.gaps).toEqual([]);
	});

	it("totals models, sentiment and position", () => {
		const summary = summarizePeriod(
			stats({
				models: [
					model("chatgpt", 10, 6, { positive: 4, neutral: 1, negative: 1, positionSum: 12, positionedRuns: 6 }),
					model("gemini", 10, 2, { positive: 1, mixed: 1, positionSum: 6, positionedRuns: 2 }),
					model("claude", 0, 0),
				],
			}),
			"Acme",
		);
		expect(summary.runs).toBe(20);
		expect(summary.mentioned).toBe(8);
		expect(summary.visibility).toBeCloseTo(0.4);
		expect(summary.averagePosition).toBeCloseTo(18 / 8);
		expect(summary.sentiment).toEqual({ positive: 5, neutral: 1, negative: 1, mixed: 1, assessed: 8 });
		// Models with no runs are dropped; best first.
		expect(summary.models.map((m) => m.model)).toEqual(["chatgpt", "gemini"]);
	});

	it("computes share of voice against competitors", () => {
		const summary = summarizePeriod(
			stats({
				models: [model("chatgpt", 10, 3)],
				competitors: [
					{ name: "Globex", runs: 6 },
					{ name: "Zero", runs: 0 },
				],
			}),
			"Acme",
		);
		expect(summary.shareOfVoice.map((e) => [e.name, Math.round(e.share * 100)])).toEqual([
			["Globex", 67],
			["Acme", 33],
		]);
	});

	it("ranks gaps worst first and wins best first", () => {
		const summary = summarizePeriod(
			stats({
				prompts: [
					{ promptId: "a", value: "best crm", runs: 10, mentioned: 0 },
					{ promptId: "b", value: "crm for smb", runs: 10, mentioned: 4 },
					{ promptId: "c", value: "acme alternatives", runs: 10, mentioned: 9 },
					{ promptId: "d", value: "never ran", runs: 0, mentioned: 0 },
				],
			}),
			"Acme",
		);
		expect(summary.gaps.map((g) => g.promptId)).toEqual(["a", "b"]);
		expect(summary.wins.map((g) => g.promptId)).toEqual(["c"]);
	});
});

describe("summarizePeriod share of voice", () => {
	it("weighs the brand against every competitor, not only the ones listed", () => {
		const listed = Array.from({ length: 8 }, (_, i) => ({ name: `Rival ${i + 1}`, runs: 10 }));
		// Four more competitors, named 10 times each, fall outside the eight listed.
		const summary = summarizePeriod(
			stats({ models: [model("chatgpt", 100, 10)], competitors: listed, competitorRuns: 120 }),
			"Acme",
		);
		const brand = summary.shareOfVoice.find((entry) => entry.isBrand);
		expect(brand?.share).toBeCloseTo(10 / 130);
		expect(summary.shareOfVoice.find((entry) => entry.name === "Rival 1")?.share).toBeCloseTo(10 / 130);
		expect(summary.shareOfVoice).toHaveLength(9);
	});
});

describe("comparePeriods", () => {
	const summary = (models: ModelStatRow[], competitors: PeriodStats["competitors"] = []) =>
		summarizePeriod(stats({ models, competitors }), "Acme");

	it("flags a visibility drop past the threshold", () => {
		const result = comparePeriods(summary([model("chatgpt", 100, 30)]), summary([model("chatgpt", 100, 42)]));
		expect(result.visibilityDelta).toBe(-12);
		expect(result.alerts).toContainEqual({ kind: "visibility-drop", delta: -12 });
		expect(result.alerts).toContainEqual({ kind: "model-drop", subject: "chatgpt", delta: -12 });
	});

	it("flags a rise and ignores noise", () => {
		const rise = comparePeriods(summary([model("chatgpt", 100, 50)]), summary([model("chatgpt", 100, 40)]));
		expect(rise.alerts).toEqual([{ kind: "visibility-rise", delta: 10 }]);
		const noise = comparePeriods(summary([model("chatgpt", 100, 42)]), summary([model("chatgpt", 100, 40)]));
		expect(noise.alerts).toEqual([]);
		expect(noise.visibilityDelta).toBe(2);
	});

	it("does not report a model move on too few runs", () => {
		const result = comparePeriods(
			summary([model("chatgpt", 100, 40), model("gemini", 3, 0)]),
			summary([model("chatgpt", 100, 40), model("gemini", 3, 3)]),
		);
		expect(result.alerts.filter((a) => a.kind === "model-drop")).toEqual([]);
		expect(result.modelDeltas.find((d) => d.model === "gemini")?.delta).toBe(-100);
	});

	it("reports a competitor that overtakes the brand", () => {
		const result = comparePeriods(
			summary([model("chatgpt", 100, 20)], [{ name: "Globex", runs: 30 }]),
			summary([model("chatgpt", 100, 20)], [{ name: "Globex", runs: 10 }]),
		);
		expect(result.alerts.map((a) => [a.kind, a.subject])).toEqual([["overtaken", "Globex"]]);
	});

	it("does not report overtaking when there is no previous period", () => {
		const result = comparePeriods(summary([model("chatgpt", 100, 20)], [{ name: "Globex", runs: 30 }]), summary([]));
		expect(result.alerts).toEqual([]);
	});

	it("reports a rise in negative sentiment", () => {
		const result = comparePeriods(
			summary([model("chatgpt", 100, 40, { negative: 10, positive: 30 })]),
			summary([model("chatgpt", 100, 40, { negative: 0, positive: 40 })]),
		);
		expect(result.alerts).toContainEqual({ kind: "negative-rise", delta: 25 });
	});

	it("has no delta when a period has no runs", () => {
		const result = comparePeriods(summary([model("chatgpt", 10, 5)]), summary([]));
		expect(result.visibilityDelta).toBeNull();
		expect(result.positionDelta).toBeNull();
		expect(result.alerts).toEqual([]);
	});
});

describe("geoScore", () => {
	it("weighs visibility and the audit, and falls back to either half", () => {
		expect(geoScore({ auditScore: 80, visibility: 0.3 })).toBe(62);
		expect(geoScore({ auditScore: 100, visibility: 0.9 })).toBe(100);
		expect(geoScore({ auditScore: null, visibility: 0.3 })).toBe(50);
		expect(geoScore({ auditScore: 70, visibility: null })).toBe(70);
		expect(geoScore({ auditScore: null, visibility: null })).toBeNull();
	});

	it("grades on the audit's bands", () => {
		expect(geoGrade(90)).toBe("A");
		expect(geoGrade(62)).toBe("C");
		expect(geoGrade(10)).toBe("E");
	});

	it("rounds percents", () => {
		expect(percent(0.4234)).toBe(42);
		expect(percent(null)).toBeNull();
	});
});
