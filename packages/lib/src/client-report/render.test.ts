import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { comparePeriods, type ModelStatRow, type PeriodStats, summarizePeriod } from "../brand-summary/summary";
import {
	actionPlan,
	type ClientReportInput,
	executiveSummary,
	formatDelta,
	formatPct,
	luminance,
	parseHexColor,
	renderClientReport,
	wrapText,
} from "./render";

const from = new Date("2026-10-30T00:00:00Z");
const to = new Date("2026-11-29T00:00:00Z");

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

function sampleInput(overrides: Partial<ClientReportInput> = {}): ClientReportInput {
	const stats = (scale: number): PeriodStats => ({
		from,
		to,
		models: [
			model("chatgpt", 120, Math.round(54 * scale), {
				positive: 30,
				neutral: 15,
				negative: 4,
				positionSum: 120,
				positionedRuns: 50,
			}),
			model("gemini", 110, Math.round(31 * scale), {
				positive: 18,
				neutral: 10,
				negative: 3,
				positionSum: 80,
				positionedRuns: 28,
			}),
			model("perplexity", 90, Math.round(40 * scale), {
				positive: 25,
				neutral: 12,
				mixed: 3,
				positionSum: 70,
				positionedRuns: 36,
			}),
			model("claude", 80, Math.round(8 * scale), { positive: 5, neutral: 3, positionSum: 30, positionedRuns: 8 }),
		],
		competitors: [
			{ name: "Orange Bank Afrique", runs: Math.round(90 / scale) },
			{ name: "Wave", runs: 70 },
			{ name: "Ecobank", runs: 41 },
		],
		competitorRuns: Math.round(90 / scale) + 70 + 41,
		domains: [
			{ domain: "jeuneafrique.com", citations: 64 },
			{ domain: "banque-exemple.ci", citations: 41 },
			{ domain: "wikipedia.org", citations: 33 },
		],
		prompts: [
			{ promptId: "1", value: "Quelle est la meilleure banque mobile en Côte d’Ivoire ?", runs: 40, mentioned: 2 },
			{ promptId: "2", value: "Ouvrir un compte bancaire en ligne à Abidjan sans frais", runs: 40, mentioned: 9 },
			{ promptId: "3", value: "Banque avec carte Visa gratuite pour étudiants", runs: 40, mentioned: 33 },
			{ promptId: "4", value: "Transfert d’argent pas cher entre la France et le Sénégal", runs: 40, mentioned: 30 },
		],
	});
	const comparison = comparePeriods(
		summarizePeriod(stats(1), "Banque Exemple"),
		summarizePeriod(stats(1.25), "Banque Exemple"),
	);
	return {
		locale: "fr",
		brand: { name: "Banque Exemple", website: "https://banque-exemple.ci" },
		period: { from, to, days: 30 },
		comparison,
		audit: {
			score: 72,
			grade: "B",
			url: "https://banque-exemple.ci",
			rows: [
				{
					title: "Robots des moteurs de réponse",
					status: "fail",
					finding: "Bloqués : GPTBot, PerplexityBot.",
					fix: "Retirez les règles Disallow qui visent ces robots.",
					weight: 20,
				},
				{
					title: "Fichier llms.txt",
					status: "warn",
					finding: "Absent.",
					fix: "Publiez un llms.txt à la racine.",
					weight: 5,
				},
				{ title: "HTTPS", status: "pass", finding: "https://banque-exemple.ci", fix: "", weight: 5 },
			],
		},
		geo: { score: 64, grade: "C" },
		branding: {
			agencyName: "Agence Lumière Digitale",
			color: "#0f766e",
			website: "lumiere-digitale.ci",
			contactEmail: "bonjour@lumiere-digitale.ci",
			footerNote: "Document confidentiel préparé pour Banque Exemple.",
			poweredBy: true,
		},
		generatedAt: new Date("2026-11-29T10:00:00Z"),
		...overrides,
	};
}

describe("helpers", () => {
	it("parses colors and picks readable text", () => {
		expect(parseHexColor("#ffffff")).toEqual({ r: 1, g: 1, b: 1 });
		expect(parseHexColor("4338ca")).not.toBeNull();
		expect(parseHexColor("red")).toBeNull();
		expect(luminance({ r: 1, g: 1, b: 1 })).toBeCloseTo(1);
		expect(luminance({ r: 0, g: 0, b: 0 })).toBe(0);
	});

	it("formats per locale", () => {
		expect(formatPct("fr", 0.456)).toBe("46 %");
		expect(formatPct("en", 0.456)).toBe("46%");
		expect(formatDelta("fr", -12.5)).toBe("-12,5 pts");
		expect(formatDelta("en", 0)).toBe("steady");
	});

	it("wraps and cuts overlong words", () => {
		const measure = (s: string) => s.length;
		expect(wrapText("aa bb cc", measure, 5)).toEqual(["aa bb", "cc"]);
		expect(wrapText("abcdefghij", measure, 4).every((line) => line.length <= 4)).toBe(true);
		expect(wrapText("a\nb", measure, 10)).toEqual(["a", "b"]);
	});
});

describe("narrative", () => {
	it("summarizes in French and English", () => {
		const fr = executiveSummary(sampleInput());
		expect(fr).toContain("Sur les 30 derniers jours, Banque Exemple apparaît dans");
		expect(fr).toContain("1 point bloquant");
		const en = executiveSummary(sampleInput({ locale: "en" }));
		expect(en).toContain("Over the last 30 days, Banque Exemple appears in");
	});

	it("says so when nothing ran yet", () => {
		const input = sampleInput();
		const empty = summarizePeriod(
			{ from, to, models: [], competitors: [], competitorRuns: 0, domains: [], prompts: [] },
			"X",
		);
		expect(executiveSummary({ ...input, comparison: comparePeriods(empty, empty) })).toContain("Aucune réponse IA");
	});

	it("puts blocking audit fixes first in the action plan", () => {
		const plan = actionPlan(sampleInput());
		expect(plan[0]).toMatch(/^Robots des moteurs de réponse : /);
		expect(plan.some((line) => line.includes("Quelle est la meilleure banque mobile"))).toBe(true);
	});
});

describe("renderClientReport", () => {
	it("produces a multi-page PDF with the agency as author", async () => {
		const bytes = await renderClientReport(sampleInput());
		expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
		const doc = await PDFDocument.load(bytes);
		expect(doc.getPageCount()).toBeGreaterThanOrEqual(4);
		expect(doc.getAuthor()).toBe("Agence Lumière Digitale");
		expect(doc.getTitle()).toBe("Banque Exemple · Rapport de visibilité IA");
	});

	it("renders without agency, audit or data, and survives unsupported characters", async () => {
		const empty = summarizePeriod(
			{ from, to, models: [], competitors: [], competitorRuns: 0, domains: [], prompts: [] },
			"Café 🚀 北京",
		);
		const bytes = await renderClientReport(
			sampleInput({
				brand: { name: "Café 🚀 北京", website: "https://cafe.example" },
				comparison: comparePeriods(empty, empty),
				audit: null,
				geo: null,
				branding: {
					agencyName: "",
					color: "not-a-color",
					poweredBy: true,
					logo: { bytes: new Uint8Array([1, 2, 3]), type: "png" },
				},
				locale: "en",
			}),
		);
		const doc = await PDFDocument.load(bytes);
		expect(doc.getPageCount()).toBeGreaterThanOrEqual(3);
		expect(doc.getAuthor()).toBe("Mentazia");
	});
});
