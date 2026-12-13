import { describe, expect, it } from "vitest";
import { buildCaseStudy, type CaseStudyInput, type ModelWindowRow } from "./build";
import { appliedActionTitle, namesWhatItMustNot, sanitizeCaseStudy } from "./privacy";
import { type Cluster, clusteredInterval, pairedClusterPValue, studentTwoSidedPValue, wilsonInterval } from "./stats";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const PROMPTS = ["p1", "p2", "p3", "p4", "p5"];

/** One engine's answers spread evenly over the five tracked questions. */
function spread(model: string, runs: number, mentioned: number, positioned = mentioned): ModelWindowRow[] {
	return PROMPTS.map((prompt, index) => {
		const share = (total: number) => Math.floor(total / 5) + (index < total % 5 ? 1 : 0);
		const named = share(mentioned);
		const placed = share(positioned);
		return { prompt, model, runs: share(runs), mentioned: named, positionSum: placed * 3, positionedRuns: placed };
	});
}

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
			before: [...spread("chatgpt", 100, 20), ...spread("gemini", 50, 10)],
			after: [...spread("chatgpt", 100, 45), ...spread("perplexity", 80, 70)],
		},
		competitorMentions: {
			before: [{ prompt: "p1", model: "chatgpt", count: 80 }],
			after: [{ prompt: "p1", model: "chatgpt", count: 55 }],
		},
		ownCitations: {
			before: [{ prompt: "p2", model: "chatgpt", count: 5 }],
			after: [{ prompt: "p2", model: "chatgpt", count: 15 }],
		},
		weekly: [
			{ week: "2026-09-07", prompt: "p1", model: "chatgpt", runs: 25, mentioned: 5 },
			{ week: "2026-09-07", prompt: "p1", model: "perplexity", runs: 25, mentioned: 25 },
			{ week: "2026-11-30", prompt: "p1", model: "chatgpt", runs: 25, mentioned: 12 },
			{ week: "2026-12-07", prompt: "p1", model: "chatgpt", runs: 4, mentioned: 4 },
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

	it("matches Student's t distribution", () => {
		expect(studentTwoSidedPValue(2.776, 4)).toBeCloseTo(0.05, 3);
		expect(studentTwoSidedPValue(1.96, 100_000)).toBeCloseTo(0.05, 3);
		expect(studentTwoSidedPValue(0, 9)).toBeCloseTo(1, 6);
	});

	it("tells a change seen on every question from noise", () => {
		const before: Cluster[] = [
			{ successes: 4, trials: 20 },
			{ successes: 3, trials: 20 },
			{ successes: 5, trials: 20 },
			{ successes: 4, trials: 20 },
			{ successes: 4, trials: 20 },
		];
		const after: Cluster[] = [
			{ successes: 9, trials: 20 },
			{ successes: 10, trials: 20 },
			{ successes: 8, trials: 20 },
			{ successes: 9, trials: 20 },
			{ successes: 9, trials: 20 },
		];
		expect(pairedClusterPValue(before, after)).toBeLessThan(0.05);
	});

	it("does not count a change carried by one question as significant, unlike a test on answers alone", () => {
		const before: Cluster[] = Array.from({ length: 5 }, () => ({ successes: 4, trials: 20 }));
		const after: Cluster[] = [{ successes: 20, trials: 20 }, ...before.slice(1)];
		// The same 20 → 36 out of 100 would look clear-cut if the 100 answers were independent.
		expect(pairedClusterPValue(before, after)).toBeGreaterThan(0.2);
		expect(pairedClusterPValue(before.slice(0, 1), after.slice(0, 1))).toBeNull();
	});

	it("widens the interval when questions disagree, never narrows it", () => {
		const alike = clusteredInterval(Array.from({ length: 5 }, () => ({ successes: 4, trials: 20 })));
		const raw = wilsonInterval(20, 100);
		expect(alike).toEqual(raw);
		const apart = clusteredInterval([
			{ successes: 20, trials: 20 },
			{ successes: 0, trials: 20 },
			{ successes: 0, trials: 20 },
			{ successes: 0, trials: 20 },
			{ successes: 0, trials: 20 },
		]);
		expect((apart?.high ?? 0) - (apart?.low ?? 0)).toBeGreaterThan(((raw?.high ?? 0) - (raw?.low ?? 0)) * 2);
	});
});

describe("case study", () => {
	it("compares only the engines tracked in both periods and says which were left out", () => {
		const study = buildCaseStudy(input());
		expect(study.engines).toEqual(["chatgpt"]);
		expect(study.excludedEngines).toEqual(["gemini", "perplexity"]);
		const visibility = study.metrics.find((m) => m.key === "visibility");
		expect(visibility).toMatchObject({ before: 0.2, after: 0.45, sample: { before: 100, after: 100 } });
		expect(study.prompts).toBe(5);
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
				models: { before: spread("chatgpt", 100, 20, 0), after: spread("chatgpt", 100, 24, 0) },
			}),
		);
		expect(study.headline.fr).not.toMatch(/points/);
		expect(study.summary.map((line) => line.fr).join(" ")).toMatch(/variation naturelle.*ne peut pas être attribué/);
	});

	it("refuses to give figures when data is too thin", () => {
		const study = buildCaseStudy(
			input({
				models: { before: spread("chatgpt", 12, 1, 0), after: spread("chatgpt", 100, 60, 0) },
			}),
		);
		expect(study.sufficient).toBe(false);
		expect(study.metrics).toEqual([]);
		expect(study.insufficientReasons[0]?.fr).toMatch(/Seulement 12 réponses/);
		expect(study.headline.fr).toMatch(/données encore insuffisantes/);
	});

	it("compares only the questions read in both periods", () => {
		const added = PROMPTS.map((_, index) => ({
			prompt: `new-${index}`,
			model: "chatgpt",
			runs: 40,
			mentioned: 40,
			positionSum: 40,
			positionedRuns: 40,
		}));
		const study = buildCaseStudy(
			input({ models: { before: spread("chatgpt", 100, 20), after: [...spread("chatgpt", 100, 20), ...added] } }),
		);
		expect(study.metrics.find((m) => m.key === "visibility")).toMatchObject({
			before: 0.2,
			after: 0.2,
			sample: { before: 100, after: 100 },
		});
		expect(study.prompts).toBe(5);
	});

	it("will not compare fewer than five questions", () => {
		const one = (mentioned: number) => [
			{ prompt: "p1", model: "chatgpt", runs: 100, mentioned, positionSum: 0, positionedRuns: 0 },
		];
		const study = buildCaseStudy(input({ models: { before: one(20), after: one(60) } }));
		expect(study.sufficient).toBe(false);
		expect(study.insufficientReasons[0]?.fr).toMatch(/Seulement 1 question/);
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

describe("case study privacy", () => {
	const terms = {
		brandName: "Banque Exemple",
		domains: ["https://banque-exemple.sn", "exemple-pay.com"],
		competitors: [{ name: "Rivale Finance", aliases: ["RF Bank"], domains: ["rivale.sn"] }],
	};
	const anonymized = (actions: CaseStudyInput["actions"]) =>
		buildCaseStudy(
			input({ consent: { naming: "anonymized", anonymizedLabel: "Une banque d’Afrique de l’Ouest" }, actions }),
		);

	it("titles an applied change by its kind, never by the text stored with it", () => {
		expect(appliedActionTitle("faq", null).fr).toBe("FAQ publiée sur le site");
		expect(appliedActionTitle("unknown-kind", null).fr).toBe("Changement appliqué sur le site");
		expect(JSON.stringify(appliedActionTitle("page", "not-a-recommendation"))).not.toMatch(/Banque/);
	});

	it("passes a study whose wording is fixed", () => {
		const study = anonymized([
			{ date: day("2026-09-29"), title: appliedActionTitle("faq", null), channel: "WordPress" },
		]);
		expect(namesWhatItMustNot(study, terms)).toBe(false);
	});

	it("catches the brand, its sites or a competitor in an anonymized study", () => {
		for (const leak of ["Banque Exemple vs Rivale", "Comparatif rf-bank", "Page exemple-pay.com/offres"]) {
			const study = anonymized([{ date: day("2026-09-29"), title: { fr: leak, en: leak }, channel: "kit" }]);
			expect(namesWhatItMustNot(study, terms)).toBe(true);
		}
		const labelled = buildCaseStudy(
			input({ consent: { naming: "anonymized", anonymizedLabel: "La banque exemple du Sénégal" } }),
		);
		expect(namesWhatItMustNot(labelled, terms)).toBe(true);
	});

	it("lets a named study show the brand but not a competitor", () => {
		expect(namesWhatItMustNot(buildCaseStudy(input()), terms)).toBe(false);
		const study = buildCaseStudy(
			input({
				actions: [{ date: day("2026-09-29"), title: { fr: "Face à Rivale Finance", en: "x" }, channel: "kit" }],
			}),
		);
		expect(namesWhatItMustNot(study, terms)).toBe(true);
	});

	it("replaces free text frozen in a stored study", () => {
		const stored = anonymized([
			{
				date: day("2026-09-29"),
				title: { fr: "Banque Exemple vs Rivale Finance", en: "Banque Exemple vs Rivale Finance" },
				channel: "hosted-x",
			},
			{ date: day("2026-09-30"), title: appliedActionTitle("faq", null), channel: "WordPress" },
		]);
		const clean = sanitizeCaseStudy(stored);
		expect(clean.actions.map((action) => action.title.fr)).toEqual([
			"Changement appliqué sur le site",
			"FAQ publiée sur le site",
		]);
		expect(clean.actions[0]?.channel).toBe("autre");
		expect(namesWhatItMustNot(clean, terms)).toBe(false);
	});
});
