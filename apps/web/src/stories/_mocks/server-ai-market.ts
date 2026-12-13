/** Mock for @/server/ai-market-fn: a brand read from Côte d’Ivoire, one platform Copilot can't localize there. */
import type { AiMarketView } from "@/server/ai-market-core";

let view: AiMarketView = {
	country: "CI",
	language: "fr",
	deduced: true,
	markets: [
		{ code: "CI", name: "Côte d’Ivoire" },
		{ code: "SN", name: "Sénégal" },
		{ code: "FR", name: "France" },
	],
	targets: [
		{ model: "chatgpt", label: "ChatGPT", provider: "cloro", expected: "varies" },
		{ model: "google-ai-mode", label: "Google AI Mode", provider: "dataforseo", expected: "native" },
		{ model: "bing-ai-mode", label: "Copilot", provider: "searchapi", expected: "none" },
	],
	coverage: {
		CI: { level: "partial", unlocalized: ["Copilot"] },
		SN: { level: "partial", unlocalized: ["Copilot"] },
		FR: { level: "full", unlocalized: [] },
	},
	recent: { runs: 42, unlocalized: [{ label: "Copilot", runs: 6 }] },
};

export const getAiMarketFn = async (_args: { data: unknown }): Promise<AiMarketView> => view;

export const setAiMarketFn = async ({ data }: { data: { market: { country: string; language: string } | null } }) => {
	view = data.market
		? { ...view, ...data.market, deduced: false }
		: { ...view, country: "CI", language: "fr", deduced: true };
	return { ok: true };
};

export type { AiMarketView };
