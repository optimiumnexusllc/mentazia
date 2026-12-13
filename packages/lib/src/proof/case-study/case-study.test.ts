import { describe, expect, it } from "vitest";
import { buildCaseStudy, type CaseStudyInput } from "./build";
import { twoProportionPValue, wilsonInterval } from "./stats";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

function input(overrides: Partial<CaseStudyInput> = {}): CaseStudyInput {
	return {
		brand: { name: "Banque Exemple", website: "https://banque-exemple.sn" },
		consent: { naming: "named", anonymizedLabel: null },
		windows: {
			before: { from: day("2026-09-01"), to: day("2026-09-29") },
			after: { from: day("2026-11-15"), to: day("2026-12-13") },
		},
		pivot: { date: day("2026-09-29"), source: "kit" },
		models: {
			before: [
				{ model: "chatgpt", runs: 100, mentioned: 20, positionSum: 60, positionedRuns: 20 },
				{ model: "gemini", runs: 50, mentioned: 10, positionSum: 30, positionedRuns: 10 },
			],
			after: [
				{ model: "chatgpt", runs: 100, mentioned: 45, positionSum: 90, positionedRuns: 45 },
				{ model: "perplexity", runs: 80, mentioned: 70, positionSum: 70, positionedRuns: 70 },
			],
		},
		competitorMentions: { before: [{ model: "chatgpt", count: 80 }], after: [{ model: "chatgpt", count: 55 }] },
		ownCitations: { before: [{ model: "chatgpt", count: 5 }], after: [{ model: "chatgpt", count: 15 }] },
		weekly: [
			{ week: "2026-09-07", model: "chatgpt", runs: 25, mentioned: 5 },
			{ week: "2026-09-07", model: "perplexity", runs: 25, mentioned: 25 },
			{ week: "2026-11-30", model: "chatgpt", runs: 25, mentioned: 12 },
			{ week: "2026-12-07", model: "chatgpt", runs: 4, mentioned: 4 },
		],
		traffic: {
			visits: { before: 120, after: 260 },
			conversions: null,
			ga4Sessions: { before: 0, after: 0 },
			ga4KeyEvents: null,
		},
		actions: [
			{ date: day("2026-09-29"), title: { fr: "FAQ structurée", en: "Structured FAQ" }, channel: "kit" },
			{ date: day("2025-01-01"), title: { fr: "Ancienne", en: "Old" }, channel: "kit" },
		],
		now: day("2026-12-13"),
		...overrides,
	};
}

describe("confidence statistics", () => {
	it("gives the Wilson interval used on every rate", () => {
		const interval = wilsonInterval(20, 100);
		expect(interval?.low).toBeCloseTo(0.1333, 3);
		expect(interval?.high).toBeCloseTo(0.2888, 3);
		expect(wilsonInterval(0, 0)).toBeNull();
	});

	it("tells a real change from noise", () => {
		expect(twoProportionPValue({ successes: 20, trials: 100 }, { successes: 45, trials: 100 })).toBeLessThan(0.001);
		expect(twoProportionPValue({ successes: 20, trials: 100 }, { successes: 24, trials: 100 })).toBeGreaterThan(0.3);
	});
});

describe("case study", () => {
	it("compares only the engines tracked in both periods and says which were left out", () => {
		const study = buildCaseStudy(input());
		expect(study.engines).toEqual(["chatgpt"]);
		expect(study.excludedEngines).toEqual(["gemini", "perplexity"]);
		const visibility = study.metrics.find((m) => m.key === "visibility");
		expect(visibility).toMatchObject({ before: 0.2, after: 0.45, sample: { before: 100, after: 100 } });
		expect(visibility?.pValue).toBeLessThan(0.05);
		expect(study.headline.fr).toBe("Banque Exemple : +25 points de visibilité dans les réponses IA");
	});

	it("reports share of voice, citations and measured traffic, and leaves out what was not measured", () => {
		const study = buildCaseStudy(input());
		const keys = study.metrics.map((m) => m.key);
		expect(keys).toEqual(["visibility", "share-of-voice", "position", "citations", "visits"]);
		expect(study.metrics.find((m) => m.key === "share-of-voice")).toMatchObject({ before: 0.2, after: 0.45 });
		expect(study.metrics.find((m) => m.key === "citations")).toMatchObject({ before: 5, after: 15 });
	});

	it("keeps only actions inside the study and weekly points with enough answers", () => {
		const study = buildCaseStudy(input());
		expect(study.actions).toEqual([
			{ date: "2026-09-29", title: { fr: "FAQ structurée", en: "Structured FAQ" }, channel: "kit" },
		]);
		expect(study.weekly.map((w) => w.week)).toEqual(["2026-09-07", "2026-11-30"]);
		expect(study.weekly[0]?.visibility).toBe(0.2);
	});

	it("does not claim a change inside the noise", () => {
		const study = buildCaseStudy(
			input({
				models: {
					before: [{ model: "chatgpt", runs: 100, mentioned: 20, positionSum: 0, positionedRuns: 0 }],
					after: [{ model: "chatgpt", runs: 100, mentioned: 24, positionSum: 0, positionedRuns: 0 }],
				},
			}),
		);
		expect(study.headline.fr).not.toMatch(/points/);
		expect(study.summary.map((line) => line.fr).join(" ")).toMatch(/variation naturelle.*ne peut pas être attribué/);
	});

	it("refuses to give figures when data is too thin", () => {
		const study = buildCaseStudy(
			input({
				models: {
					before: [{ model: "chatgpt", runs: 12, mentioned: 1, positionSum: 0, positionedRuns: 0 }],
					after: [{ model: "chatgpt", runs: 100, mentioned: 60, positionSum: 0, positionedRuns: 0 }],
				},
			}),
		);
		expect(study.sufficient).toBe(false);
		expect(study.metrics).toEqual([]);
		expect(study.insufficientReasons[0]?.fr).toMatch(/Seulement 12 réponses/);
		expect(study.headline.fr).toMatch(/données encore insuffisantes/);
	});

	it("names an anonymized brand only by its description and drops its site", () => {
		const study = buildCaseStudy(
			input({ consent: { naming: "anonymized", anonymizedLabel: "Une banque d’Afrique de l’Ouest" } }),
		);
		expect(study.displayName).toBe("Une banque d’Afrique de l’Ouest");
		expect(study.website).toBeNull();
		expect(JSON.stringify(study)).not.toContain("Banque Exemple");
		expect(JSON.stringify(study)).not.toContain("banque-exemple.sn");
	});
});

describe("case study PDF", () => {
	it("renders a sufficient and an insufficient study in both languages", async () => {
		const { renderCaseStudyPdf } = await import("../../client-report/case-study");
		for (const study of [buildCaseStudy(input()), buildCaseStudy(input({ models: { before: [], after: [] } }))]) {
			for (const locale of ["fr", "en"] as const) {
				const bytes = await renderCaseStudyPdf(study, locale);
				expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
			}
		}
	});
});
