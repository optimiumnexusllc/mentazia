import { afterEach, describe, expect, it, vi } from "vitest";
import { marketFor } from "../markets";
import { clearCountryLists } from "./localization";
import { marketCoverage } from "./market-coverage";

afterEach(() => {
	clearCountryLists();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

const markets = ["US", "CI", "AE", "JP"].map((code) => marketFor(code)).filter((market) => market !== undefined);

describe("marketCoverage", () => {
	it("says per country which configured platforms would read it unlocalized", async () => {
		vi.stubEnv("CLORO_API_KEY", "test-key");
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(JSON.stringify(["US", "JP", "AE"]), { status: 200 })),
		);

		const coverage = await marketCoverage(
			[
				{ config: { model: "chatgpt", provider: "cloro", webSearch: true }, label: "ChatGPT" },
				{ config: { model: "bing-ai-mode", provider: "searchapi", webSearch: true }, label: "Copilot" },
			],
			markets,
		);

		expect(coverage).toEqual({
			US: { level: "full", unlocalized: [] },
			JP: { level: "full", unlocalized: [] },
			AE: { level: "partial", unlocalized: ["Copilot"] },
			CI: { level: "none", unlocalized: ["ChatGPT", "Copilot"] },
		});
	});

	it("trusts a provider whose live list can't be read: the run will say if it couldn't localize", async () => {
		vi.stubEnv("CLORO_API_KEY", "test-key");
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response("down", { status: 503 })),
		);
		vi.spyOn(console, "warn").mockImplementation(() => undefined);

		const coverage = await marketCoverage(
			[{ config: { model: "gemini", provider: "cloro", webSearch: true }, label: "Gemini" }],
			markets,
		);

		expect(coverage.CI).toEqual({ level: "full", unlocalized: [] });
	});
});
