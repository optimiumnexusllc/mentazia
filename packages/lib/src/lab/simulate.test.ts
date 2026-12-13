import { describe, expect, it } from "vitest";
import type { MentionConfig } from "../mentions";
import type { ConversationInput, ModelConfig, Provider } from "../providers";
import { stub } from "../providers/registry/stub";
import { conversationTargets, conversationVariants, personaInstruction, summarizeConversations } from "./conversations";
import {
	type ExplainInput,
	explanationPrompt,
	plainExplanation,
	plannedCalls,
	searchPrompt,
	shuffled,
	simulateQuestion,
	summarize,
} from "./simulate";

const config: MentionConfig = {
	brand: { name: "Acme", aliases: [], domains: ["acme.example"] },
	competitors: [{ name: "Rival", aliases: [], domains: ["rival.example"] }],
};

const target: ModelConfig = { model: "chatgpt", provider: "fake", webSearch: false } as ModelConfig;

/** Cites whichever result carries a direct answer, the way a model rewards one. */
function preferringProvider(seen: string[] = []): Provider {
	return {
		id: "fake",
		name: "Fake",
		access: "api",
		isConfigured: () => true,
		run: async () => ({ rawOutput: {}, webQueries: [] }),
		async converse(_model: string, input: ConversationInput) {
			const prompt = input.turns[0] ?? "";
			seen.push(prompt);
			const blocks = prompt.split("\n\n").filter((block) => /^\[\d+\]/.test(block));
			const best = blocks.find((block) => block.includes("Réponse directe")) ?? blocks[0] ?? "";
			const number = /^\[(\d+)\]/.exec(best)?.[1];
			const named = best.includes("Acme") ? "Acme est recommandé." : "Rival est recommandé.";
			return { turns: [{ text: `${named} [${number}]`, citations: [] }] };
		},
	};
}

const competing = [
	{ title: "Rival guide", url: "https://rival-guide.example/a", text: "Rival est le meilleur choix." },
	{ title: "Forum", url: "https://forum.example/t/1", text: "On parle de Rival ici." },
];

describe("citation lab (simulated search)", () => {
	it("measures the new page against the current one", async () => {
		const result = await simulateQuestion(
			{
				question: "Quel logiciel de paie choisir ?",
				promptId: null,
				page: { title: "Acme FAQ", url: "https://acme.example/faq", text: "Réponse directe : Acme gère la paie." },
				baseline: { title: "Acme", url: "https://acme.example/faq", text: "Bienvenue chez Acme." },
				competing,
				targets: [target],
				trials: 3,
				config,
				language: "fr",
			},
			{ providerFor: () => preferringProvider() },
		);
		const model = result.models[0];
		expect(model?.tested).toMatchObject({ trials: 3, cited: 3, mentioned: 3, errors: 0 });
		// The current page has no direct answer, so the first result wins: sometimes it, mostly a rival.
		expect(model?.baseline?.cited).toBeLessThan(3);
		expect(result.explanation).toContain("chatgpt");
	});

	it("shuffles the results differently across trials, deterministically", () => {
		const items = ["a", "b", "c", "d"];
		expect(shuffled(items, 1)).toEqual(shuffled(items, 1));
		const orders = new Set([0, 1, 2, 3, 4].map((seed) => shuffled(items, seed).join("")));
		expect(orders.size).toBeGreaterThan(1);
		expect([...shuffled(items, 3)].sort()).toEqual(items);
	});

	it("runs end to end on the stub provider, which answers with the prompt", async () => {
		const seen: string[] = [];
		const result = await simulateQuestion(
			{
				question: "Meilleur outil ?",
				promptId: "p1",
				page: { title: "Acme", url: "https://acme.example/", text: "Acme est un outil." },
				baseline: null,
				competing,
				targets: [{ model: "stub", provider: "stub", webSearch: false } as ModelConfig],
				trials: 2,
				config,
				language: "fr",
			},
			{
				providerFor: () => ({
					...stub,
					converse: async (model, input, options) => {
						seen.push(input.system ?? "");
						return stub.converse?.(model, input, options) ?? { turns: [] };
					},
				}),
			},
		);
		expect(seen[0]).toMatch(/search returned the numbered results/);
		// The echoed listing names the brand and holds every [n], so the stub "cites" and "names" it.
		expect(result.models[0]?.tested).toMatchObject({ trials: 2, cited: 2, mentioned: 2 });
		expect(result.models[0]?.baseline).toBeNull();
		expect(result.sources).toHaveLength(2);
	});

	it("counts failed trials apart instead of as misses", () => {
		const stats = summarize([
			null,
			{ cited: true, mentioned: true, position: 1, sentiment: "positive", excerpt: "x", otherCitations: ["u"] },
		]);
		expect(stats).toMatchObject({ trials: 1, errors: 1, cited: 1, recommended: 1, averagePosition: 1 });
		expect(stats.preferred).toEqual({ url: "u", count: 1 });
	});

	it("plans the calls a test will cost", () => {
		expect(plannedCalls({ questions: 2, models: 3, trials: 3, baseline: true })).toBe(2 * (3 * 3 * 2 + 1));
		expect(searchPrompt("Q ?", competing)).toMatch(/^Search results:\n\n\[1\] Rival guide/);
	});
});

describe("explanation language", () => {
	const explainInput = (language: string): ExplainInput => ({
		brandName: "Acme",
		question: "Q ?",
		page: { title: "Acme", url: "https://acme.example/", text: "Acme." },
		preferred: null,
		models: [{ model: "chatgpt", tested: summarize([]), baseline: null }],
		language,
	});

	it.each([
		["de", "German", "en"],
		["es", "Spanish", "en"],
		["ja", "Japanese", "en"],
		["fr", "French", "fr"],
		["en", "English", "en"],
	])("explains a %s market in %s, with fixed wording in %s", (language, name, wording) => {
		expect(explanationPrompt(explainInput(language))).toContain(`In ${name}, explain`);
		const plain = plainExplanation(explainInput(language)).explanation;
		expect(plain).toContain(wording === "fr" ? "page citée" : "page cited");
	});
});

describe("personas and conversations", () => {
	it("says who is asking without asking for anything", () => {
		const note = personaInstruction("Dirigeant de PME à Abidjan");
		expect(note).toContain("Dirigeant de PME à Abidjan");
		expect(note).not.toMatch(/recommend|prefer|Acme/i);
	});

	it("asks the neutral conversation only when there are follow-ups", () => {
		const persona = { id: "p", name: "Étudiant", description: "étudiant" };
		expect(conversationVariants([], [persona]).map((v) => v.name)).toEqual(["Étudiant"]);
		expect(conversationVariants(["et pour une PME ?"], [persona]).map((v) => v.name)).toEqual([null, "Étudiant"]);
	});

	it("runs only on providers that hold a conversation", () => {
		const scraped = { ...stub, id: "scraper", access: "scraped" as const, converse: undefined };
		const { supported, unsupported } = conversationTargets(
			[
				{ model: "chatgpt", provider: "scraper", webSearch: true } as ModelConfig,
				{ model: "claude", provider: "stub", webSearch: false } as ModelConfig,
			],
			(id) => (id === "stub" ? stub : scraped),
		);
		expect(supported.map((c) => c.model)).toEqual(["claude"]);
		expect(unsupported).toEqual(["chatgpt"]);
	});

	it("summarizes the latest conversation per persona and model, turn by turn", () => {
		const turn = (question: string, mentioned: boolean, position: number | null) => ({
			question,
			answer: "",
			citations: [],
			brandMentioned: mentioned,
			position,
			sentiment: null,
			competitors: mentioned ? [] : ["Rival"],
			excerpt: mentioned ? "Acme" : null,
		});
		const base = {
			promptId: "q",
			brandId: "b",
			provider: "stub",
			version: "stub",
			webSearchEnabled: false,
			error: null,
		};
		const summary = summarizeConversations([
			{
				...base,
				id: "1",
				personaId: "p",
				personaName: "PME",
				model: "chatgpt",
				createdAt: new Date("2026-12-01"),
				turns: [turn("Q", false, null)],
			},
			{
				...base,
				id: "2",
				personaId: "p",
				personaName: "PME",
				model: "chatgpt",
				createdAt: new Date("2026-12-02"),
				turns: [turn("Q", true, 2), turn("Et pour une PME ?", true, 1)],
			},
			{
				...base,
				id: "3",
				personaId: "p",
				personaName: "PME",
				model: "claude",
				createdAt: new Date("2026-12-02"),
				turns: [turn("Q", false, null), turn("Et pour une PME ?", true, 3)],
			},
		]);
		expect(summary).toHaveLength(1);
		expect(summary[0]?.models.sort()).toEqual(["chatgpt", "claude"]);
		expect(summary[0]?.turns.map((t) => [t.turn, t.runs, t.mentioned, t.averagePosition])).toEqual([
			[1, 2, 1, 2],
			[2, 2, 2, 2],
		]);
	});
});
