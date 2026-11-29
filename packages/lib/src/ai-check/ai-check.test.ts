import { describe, expect, it } from "vitest";
import type { Provider } from "../providers/types";
import { buildQuestion, checkScore, entryName, fold, hostOf, listItems, mentions, readAnswer } from "./analyze";
import { pickTargets, runAiCheck } from "./run";

const ANSWER = `Voici les meilleures banques en ligne à Abidjan :

1. **Ecobank** – large réseau et application mobile complète.
2. **Société Générale Côte d’Ivoire** : solide pour les PME.
3. NSIA Banque - tarifs compétitifs.
4. **Banque Atlantique** – compte ouvert en 48 h depuis le site banqueatlantique.net.
5. [Orange Bank](https://orange.example) (néobanque)

En résumé, tout dépend de vos besoins.`;

describe("question", () => {
	it("asks for a ranked list in the prospect's language", () => {
		expect(buildQuestion("banque en ligne à Abidjan ?", "fr")).toBe(
			"Quelles sont les meilleures options pour : banque en ligne à Abidjan ? Donne un classement de 5 à 10 noms précis (entreprises, marques ou services), avec une phrase d’explication pour chacun.",
		);
		expect(buildQuestion("CRM for small agencies", "en")).toMatch(
			/^What are the best options for: CRM for small agencies\?/,
		);
	});
});

describe("matching", () => {
	it("folds accents and case and matches whole words only", () => {
		expect(fold("Société Générale!")).toBe(" societe generale ");
		expect(mentions("La societe generale propose…", "Société Générale", "")).toBe(true);
		expect(mentions("Acmeville is nice", "Acme", "")).toBe(false);
		expect(mentions("see acme.com", "Zeta", "https://www.acme.com/fr")).toBe(true);
	});

	it("reads hosts", () => {
		expect(hostOf("www.Acme.com")).toBe("acme.com");
		expect(hostOf("https://shop.acme.co.uk/x")).toBe("shop.acme.co.uk");
		expect(hostOf("")).toBeNull();
	});

	it("reads list entries and their names", () => {
		const items = listItems(ANSWER);
		expect(items).toHaveLength(5);
		expect(items.map(entryName)).toEqual([
			"Ecobank",
			"Société Générale Côte d’Ivoire",
			"NSIA Banque",
			"Banque Atlantique",
			"Orange Bank",
		]);
		expect(listItems("### 1. Alpha\ntext\n### 2. Beta")).toEqual(["Alpha", "Beta"]);
	});
});

describe("readAnswer", () => {
	it("finds the brand's rank and who was recommended instead", () => {
		const reading = readAnswer(ANSWER, "Banque Atlantique", "https://www.banqueatlantique.net");
		expect(reading.mentioned).toBe(true);
		expect(reading.position).toBe(4);
		expect(reading.excerpt).toContain("compte ouvert en 48 h");
		expect(reading.recommended).toEqual(["Ecobank", "Société Générale Côte d’Ivoire", "NSIA Banque", "Orange Bank"]);
	});

	it("reports absence with the answer's opening", () => {
		const reading = readAnswer(ANSWER, "Coris Bank", "coris.example");
		expect(reading).toMatchObject({ mentioned: false, position: null });
		expect(reading.excerpt.startsWith("Voici les meilleures banques")).toBe(true);
		expect(reading.recommended).toHaveLength(5);
	});

	it("finds a mention outside any list", () => {
		const reading = readAnswer("Many people pick Acme. Others prefer Zeta.", "acme", "");
		expect(reading).toMatchObject({ mentioned: true, position: null, excerpt: "Many people pick Acme." });
	});
});

describe("checkScore", () => {
	it("rewards being named and ranked high", () => {
		expect(checkScore([])).toBe(0);
		expect(checkScore([{ mentioned: true, position: 1 }])).toBe(100);
		expect(
			checkScore([
				{ mentioned: true, position: 5 },
				{ mentioned: true, position: null },
				{ mentioned: false, position: null },
			]),
		).toBe(47);
	});
});

describe("runAiCheck", () => {
	const targets = [
		{ model: "claude", provider: "openrouter", webSearch: false },
		{ model: "chatgpt", provider: "cloro", webSearch: true },
		{ model: "chatgpt", provider: "other", webSearch: true },
		{ model: "kimi", provider: "openrouter", webSearch: false },
		{ model: "perplexity", provider: "openrouter", webSearch: true },
		{ model: "gemini", provider: "missing", webSearch: true },
	];

	it("prefers well-known engines, once each, with configured providers", () => {
		const picked = pickTargets(targets, (p) => p !== "missing");
		expect(picked.map((t) => t.model)).toEqual(["chatgpt", "perplexity", "claude"]);
	});

	function provider(run: Provider["run"]): Provider {
		return { id: "x", name: "x", access: "api", isConfigured: () => true, run };
	}

	it("asks each engine and survives one failing or hanging", async () => {
		const result = await runAiCheck(
			{
				brandName: "Banque Atlantique",
				website: "banqueatlantique.net",
				need: "banque en ligne à Abidjan",
				locale: "fr",
			},
			{
				targets: [
					{ model: "kimi", provider: "stub", webSearch: false },
					{ model: "claude", provider: "boom", webSearch: false },
					{ model: "perplexity", provider: "slow", webSearch: false },
				],
				getProvider: (id) =>
					provider(async () => {
						if (id === "boom") throw new Error("quota");
						if (id === "slow") await new Promise((r) => setTimeout(r, 200));
						return { rawOutput: { answer_markdown: ANSWER }, webQueries: [] };
					}),
				timeoutMs: 50,
			},
		);
		expect(result.engines.map((e) => [e.model, e.ok, e.position])).toEqual([
			["kimi", true, 4],
			["claude", false, null],
			["perplexity", false, null],
		]);
		expect(result.score).toBe(80);
		expect(result.question).toContain("banque en ligne à Abidjan");
	});

	it("fails when no engine answers", async () => {
		await expect(
			runAiCheck(
				{ brandName: "A", website: "", need: "x", locale: "en" },
				{
					targets: [{ model: "chatgpt", provider: "x", webSearch: false }],
					getProvider: () => provider(async () => ({ rawOutput: {}, webQueries: [] })),
				},
			),
		).rejects.toThrow("No engine answered");
	});
});
