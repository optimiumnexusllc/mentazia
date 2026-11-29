import { describe, expect, it } from "vitest";
import { INDUSTRIES } from "@/marketing/content";
import { fillQuestion, packQuestions, SECTOR_PACKS } from "../sector-packs";

describe("sector packs", () => {
	it("covers every industry of the site, with as many questions in each language", () => {
		expect(SECTOR_PACKS.map((pack) => pack.sector).sort()).toEqual(INDUSTRIES.map((i) => i.slug.fr).sort());
		for (const pack of SECTOR_PACKS) {
			expect(pack.questions.fr.length).toBeGreaterThanOrEqual(10);
			expect(pack.questions.en.length).toBe(pack.questions.fr.length);
			expect(new Set(pack.questions.fr).size).toBe(pack.questions.fr.length);
		}
	});

	it("fills the city, or drops the place phrase cleanly", () => {
		expect(fillQuestion("Quelle est la meilleure banque en ligne à {ville} ?", "Abidjan")).toBe(
			"Quelle est la meilleure banque en ligne à Abidjan ?",
		);
		expect(fillQuestion("Quelle est la meilleure banque en ligne à {ville} ?", "  ")).toBe(
			"Quelle est la meilleure banque en ligne ?",
		);
		expect(fillQuestion("Which hotel is near the airport in {city}?", "")).toBe("Which hotel is near the airport?");
		expect(fillQuestion("Quel hôtel près de l’aéroport de {ville} ?", "")).toBe("Quel hôtel près de l’aéroport ?");
		for (const pack of SECTOR_PACKS) {
			for (const language of ["fr", "en"] as const) {
				for (const template of pack.questions[language]) {
					const filled = fillQuestion(template, "");
					expect(filled).not.toContain("{");
					expect(filled).not.toMatch(/\s{2}/);
					// French keeps its space before "?"; English never has one.
					if (language === "en") expect(filled).not.toMatch(/\s\?$/);
				}
			}
		}
	});

	it("marks questions already tracked, ignoring case and accents", () => {
		const rows = packQuestions("banques", "fr", "Abidjan", ["quelle est la meilleure banque en ligne a abidjan ?"]);
		expect(rows[0]).toMatchObject({ tracked: true });
		expect(rows.filter((r) => r.tracked)).toHaveLength(1);
		expect(packQuestions("inconnu", "fr", "", [])).toEqual([]);
	});

	it("flags questions that need a word filled in", () => {
		const rows = packQuestions("logiciels", "fr", "", []);
		expect(rows.find((r) => r.value.includes("[concurrent]"))?.needsEditing).toBe(true);
	});
	it("elides de before a city starting with a vowel", () => {
		expect(fillQuestion("Quel hôtel près de l’aéroport de {ville} ?", "Abidjan")).toBe(
			"Quel hôtel près de l’aéroport d’Abidjan ?",
		);
		expect(fillQuestion("Quel hôtel près de l’aéroport de {ville} ?", "Dakar")).toBe(
			"Quel hôtel près de l’aéroport de Dakar ?",
		);
		expect(fillQuestion("Near the airport of {city}?", "Abidjan")).toBe("Near the airport of Abidjan?");
	});
});
