import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractRun } from "../../text-extraction";

const dataforseoClient = vi.hoisted(() => ({
	chatgptLlmResponsesLive: vi.fn(),
	perplexityLlmResponsesLive: vi.fn(),
	geminiLlmResponsesLive: vi.fn(),
	googleAiModeLiveAdvanced: vi.fn(),
	googleOrganicLiveAdvanced: vi.fn(),
	chatGptLlmScraperLiveAdvanced: vi.fn(),
	geminiLlmScraperLiveAdvanced: vi.fn(),
}));

vi.mock("dataforseo-client", () => ({
	AiOptimizationApi: class {
		chatGptLlmResponsesLive = dataforseoClient.chatgptLlmResponsesLive;
		perplexityLlmResponsesLive = dataforseoClient.perplexityLlmResponsesLive;
		geminiLlmResponsesLive = dataforseoClient.geminiLlmResponsesLive;
		chatGptLlmScraperLiveAdvanced = dataforseoClient.chatGptLlmScraperLiveAdvanced;
		geminiLlmScraperLiveAdvanced = dataforseoClient.geminiLlmScraperLiveAdvanced;
	},
	SerpApi: class {
		googleAiModeLiveAdvanced = dataforseoClient.googleAiModeLiveAdvanced;
		googleOrganicLiveAdvanced = dataforseoClient.googleOrganicLiveAdvanced;
	},
	SerpGoogleAiModeLiveAdvancedRequestInfo: class {
		constructor(args: Record<string, unknown>) {
			Object.assign(this, args);
		}
	},
	SerpGoogleOrganicLiveAdvancedRequestInfo: class {
		constructor(args: Record<string, unknown>) {
			Object.assign(this, args);
		}
	},
	AiOptimizationChatGptLlmResponsesLiveRequestInfo: class {
		constructor(args: Record<string, unknown>) {
			Object.assign(this, args);
		}
	},
	AiOptimizationPerplexityLlmResponsesLiveRequestInfo: class {
		constructor(args: Record<string, unknown>) {
			Object.assign(this, args);
		}
	},
	AiOptimizationGeminiLlmResponsesLiveRequestInfo: class {
		constructor(args: Record<string, unknown>) {
			Object.assign(this, args);
		}
	},
	AiOptimizationChatGptLlmScraperLiveAdvancedRequestInfo: class {
		constructor(args: Record<string, unknown>) {
			Object.assign(this, args);
		}
	},
	AiOptimizationGeminiLlmScraperLiveAdvancedRequestInfo: class {
		constructor(args: Record<string, unknown>) {
			Object.assign(this, args);
		}
	},
}));

import { extractCitations, extractTextContent } from "../../text-extraction";
import { clearCountryLists } from "../localization";
import { dataforseo } from "./dataforseo";

/** What a run stores: extraction reads the payload, so a provider is right only if its payload yields this. */
const stored = (result: { rawOutput: unknown }) => extractRun(result.rawOutput, "dataforseo");

afterEach(() => {
	vi.clearAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

const AI_OVERVIEW_OK = {
	tasks: [
		{
			status_code: 20000,
			status_message: "Ok.",
			result: [
				{
					items: [
						{ type: "organic", title: "some result" },
						{
							type: "ai_overview",
							markdown: "The Sonos Era 300 is a well-reviewed speaker released recently.",
							references: [{ url: "https://www.whathifi.com/reviews/sonos-era-300", title: "Sonos Era 300 review" }],
						},
					],
				},
			],
		},
	],
};

describe("dataforseo provider", () => {
	it("rejects prompts longer than DataForSEO's 500 character limit before calling the API", async () => {
		await expect(dataforseo.run("chatgpt", "x".repeat(501), { webSearch: true })).rejects.toThrow(
			/DataForSEO prompts must be 500 characters or fewer/,
		);

		expect(dataforseoClient.chatgptLlmResponsesLive).not.toHaveBeenCalled();
		expect(dataforseoClient.chatGptLlmScraperLiveAdvanced).not.toHaveBeenCalled();
	});

	describe("route selection", () => {
		function scraperResponse(result: Record<string, unknown>) {
			return { tasks: [{ status_code: 20000, status_message: "Ok.", result: [result] }] };
		}

		const CHATGPT_SCRAPE = {
			model: "gpt-5-5",
			markdown: "The JBL Xtreme 5 launched last month and reviewed well.",
			fan_out_queries: ["best speakers released July 2026"],
			sources: [{ url: "https://www.techradar.com/audio/jbl-xtreme-5", title: "JBL Xtreme 5 review" }],
			// Results the model was shown, not sources it cited — must not become citations.
			search_results: [{ url: "https://example.com/not-cited", title: "Not cited" }],
		};

		it("scrapes the live ChatGPT UI when no model is pinned, forcing web search", async () => {
			dataforseoClient.chatGptLlmScraperLiveAdvanced.mockResolvedValueOnce(scraperResponse(CHATGPT_SCRAPE));

			const result = await dataforseo.run("chatgpt", "What speaker released last month reviews well?", {
				webSearch: true,
			});

			expect(dataforseoClient.chatgptLlmResponsesLive).not.toHaveBeenCalled();
			const [payload] = dataforseoClient.chatGptLlmScraperLiveAdvanced.mock.calls[0];
			expect(payload[0]).toMatchObject({ location_code: 2840, force_web_search: true });

			expect(stored(result).textContent).toContain("JBL Xtreme 5");
			expect(result.webQueries).toEqual(["best speakers released July 2026"]);
			expect(stored(result).citations).toHaveLength(1);
			expect(stored(result).citations[0].domain).toBe("techradar.com");
			expect(result.modelVersion).toBe("gpt-5-5");
		});

		it("routes to LLM Responses instead when the target pins a model_name", async () => {
			dataforseoClient.chatgptLlmResponsesLive.mockResolvedValueOnce({
				tasks: [
					{
						status_code: 20000,
						status_message: "Ok.",
						result: [
							{ model_name: "gpt-4.1", items: [{ type: "message", sections: [{ type: "text", text: "Hi." }] }] },
						],
					},
				],
			});

			const result = await dataforseo.run("chatgpt", "What speaker reviews well?", {
				webSearch: true,
				version: "gpt-4.1",
			});

			expect(dataforseoClient.chatGptLlmScraperLiveAdvanced).not.toHaveBeenCalled();
			expect(dataforseoClient.chatgptLlmResponsesLive.mock.calls[0][0][0]).toMatchObject({ model_name: "gpt-4.1" });
			expect(result.modelVersion).toBe("gpt-4.1");
		});

		it("always uses LLM Responses for Perplexity, which has no scraper endpoint", async () => {
			dataforseoClient.perplexityLlmResponsesLive.mockResolvedValueOnce({
				tasks: [
					{
						status_code: 20000,
						status_message: "Ok.",
						result: [{ model_name: "sonar", items: [{ type: "message", sections: [{ type: "text", text: "Hi." }] }] }],
					},
				],
			});

			await dataforseo.run("perplexity", "What speaker reviews well?", { webSearch: true });

			expect(dataforseoClient.perplexityLlmResponsesLive).toHaveBeenCalledTimes(1);
		});

		it("rejects a version slug on a surface that is scraped rather than requested by model", () => {
			expect(
				dataforseo.validateTarget?.({
					model: "google-ai-mode",
					provider: "dataforseo",
					version: "gpt-4.1",
					webSearch: true,
				}),
			).toMatch(/does not accept a version slug/);
		});

		it("reads scraped citations from sources and dedupes them against the per-item copies", async () => {
			const url = "https://www.whathifi.com/reviews/sonos-era-300";
			dataforseoClient.geminiLlmScraperLiveAdvanced.mockResolvedValueOnce(
				scraperResponse({
					model: "3.5 Flash-Lite",
					markdown: "The Sonos Era 300 is a strong recent release.",
					sources: [{ url, title: "Sonos Era 300 review" }],
					items: [{ type: "gemini_text", sources: [{ url, title: "Sonos Era 300 review" }] }],
				}),
			);

			const result = await dataforseo.run("gemini", "What speaker reviews well?", { webSearch: true });

			expect(stored(result).citations).toHaveLength(1);
			expect(stored(result).citations[0].domain).toBe("whathifi.com");
			// Gemini's scraper reports no fan-out queries.
			expect(result.webQueries).toEqual(["unavailable"]);
		});

		it("re-extracts every shape the one provider id stores from rawOutput", async () => {
			dataforseoClient.chatGptLlmScraperLiveAdvanced.mockResolvedValueOnce(scraperResponse(CHATGPT_SCRAPE));
			const scraped = await dataforseo.run("chatgpt", "What speaker reviews well?", { webSearch: true });

			// Stored rows carry provider "dataforseo" whichever route produced them,
			// so the shared extractors have to tell the shapes apart.
			expect(extractTextContent(scraped.rawOutput, "dataforseo")).toContain("JBL Xtreme 5");
			expect(extractCitations(scraped.rawOutput, "dataforseo")).toHaveLength(1);

			dataforseoClient.googleOrganicLiveAdvanced.mockResolvedValueOnce(AI_OVERVIEW_OK);
			const serp = await dataforseo.run("google-ai-overview", "What speaker reviews well?", { webSearch: true });
			expect(extractTextContent(serp.rawOutput, "dataforseo")).toContain("Sonos Era 300");
			expect(extractCitations(serp.rawOutput, "dataforseo")).toHaveLength(1);
		});
	});

	it("does not send country localization for DataForSEO LLM Responses targets", async () => {
		dataforseoClient.chatgptLlmResponsesLive.mockResolvedValueOnce({
			tasks: [
				{
					status_code: 20000,
					status_message: "Ok.",
					result: [
						{
							model_name: "gpt-4o",
							fan_out_queries: ["current laptop reviews"],
							items: [
								{
									type: "message",
									sections: [
										{
											type: "text",
											text: "A current well-reviewed laptop is the Framework Laptop 13, based on recent reviews.",
											annotations: [{ url: "https://example.com/review", title: "Example review" }],
										},
									],
								},
							],
						},
					],
				},
			],
		});

		// country isn't a ProviderOptions field (intentionally not exposed); force it
		// through to prove DataForSEO never forwards it as web_search_country_iso_code.
		// The version pin is what selects the LLM Responses route.
		const options = { webSearch: true, version: "gpt-5.5", country: "GB" } as unknown as Parameters<
			typeof dataforseo.run
		>[2];
		await dataforseo.run("chatgpt", "What is a well-reviewed laptop this month?", options);

		const [payload] = dataforseoClient.chatgptLlmResponsesLive.mock.calls[0];
		expect(payload[0]).not.toHaveProperty("web_search_country_iso_code");
		expect(payload[0]).toMatchObject({
			user_prompt: "What is a well-reviewed laptop this month?",
			model_name: "gpt-5.5",
			web_search: true,
		});
	});

	it("fetches Google AI Overview from the organic SERP endpoint with async loading on", async () => {
		dataforseoClient.googleOrganicLiveAdvanced.mockResolvedValueOnce(AI_OVERVIEW_OK);

		const result = await dataforseo.run("google-ai-overview", "What is a well-reviewed speaker released last month?", {
			webSearch: true,
		});

		const [payload] = dataforseoClient.googleOrganicLiveAdvanced.mock.calls[0];
		expect(payload[0]).toMatchObject({
			keyword: "What is a well-reviewed speaker released last month?",
			location_code: 2840,
			load_async_ai_overview: true,
		});

		expect(stored(result).textContent).toContain("Sonos Era 300");
		expect(stored(result).citations).toHaveLength(1);
		expect(stored(result).citations[0].domain).toBe("whathifi.com");
		expect(result.webQueries).toEqual(["unavailable"]);
	});

	it("retries the AI Overview request when DataForSEO returns a transient server error", async () => {
		vi.useFakeTimers();
		dataforseoClient.googleOrganicLiveAdvanced
			.mockResolvedValueOnce({
				tasks: [{ status_code: 40602, status_message: "Internal SE Server Error.", result: null }],
			})
			.mockResolvedValueOnce(AI_OVERVIEW_OK);

		const promise = dataforseo.run("google-ai-overview", "What is a well-reviewed speaker released last month?", {
			webSearch: true,
		});
		await vi.runAllTimersAsync();
		const result = await promise;

		expect(dataforseoClient.googleOrganicLiveAdvanced).toHaveBeenCalledTimes(2);
		expect(stored(result).textContent).toContain("Sonos Era 300");
		expect(stored(result).citations).toHaveLength(1);
	});

	it("throws after exhausting retries when every AI Overview attempt fails", async () => {
		vi.useFakeTimers();
		dataforseoClient.googleOrganicLiveAdvanced.mockResolvedValue({
			tasks: [{ status_code: 40602, status_message: "Internal SE Server Error.", result: null }],
		});

		const promise = dataforseo.run("google-ai-overview", "What is a well-reviewed speaker released last month?", {
			webSearch: true,
		});
		const assertion = expect(promise).rejects.toThrow("DataForSEO API Error: 40602 Internal SE Server Error.");
		await vi.runAllTimersAsync();
		await assertion;

		expect(dataforseoClient.googleOrganicLiveAdvanced).toHaveBeenCalledTimes(3);
	});

	it("resolves Gemini Vertex grounding-redirect citation URLs to the real source", async () => {
		const realUrl = "https://www.whathifi.com/best-buys/hi-fi/best-hi-fi-speakers";
		const redirectUrl = "https://vertexaisearch.cloud.google.com/grounding-api-redirect/ABC123";

		dataforseoClient.geminiLlmResponsesLive.mockResolvedValueOnce({
			tasks: [
				{
					status_code: 20000,
					status_message: "Ok.",
					result: [
						{
							model_name: "gemini-2.5-flash",
							fan_out_queries: ["best speakers"],
							items: [
								{
									type: "message",
									sections: [
										{
											type: "text",
											text: "The What Hi-Fi roundup highlights several strong speakers released recently for review.",
											annotations: [{ url: redirectUrl, title: "whathifi.com" }],
										},
									],
								},
							],
						},
					],
				},
			],
		});

		// resolveGroundingRedirect uses global fetch with redirect:"manual" and reads
		// the Location header. The client call itself is mocked separately above.
		const fetchMock = vi.fn().mockResolvedValue({
			headers: { get: (k: string) => (k === "location" ? realUrl : null) },
		});
		vi.stubGlobal("fetch", fetchMock);

		const result = await dataforseo.run("gemini", "What are well-reviewed speakers?", {
			webSearch: true,
			version: "gemini-2.5-flash",
		});

		expect(fetchMock).toHaveBeenCalledWith(redirectUrl, expect.objectContaining({ redirect: "manual" }));
		expect(stored(result).citations).toHaveLength(1);
		expect(stored(result).citations[0].url).toBe(realUrl);
		expect(stored(result).citations[0].domain).toBe("whathifi.com");
		// The raw output is rewritten in place, so re-extraction stays consistent.
		const raw = result.rawOutput as {
			tasks: { result: { items: { sections: { annotations: { url: string }[] }[] }[] }[] }[];
		};
		const rawUrl = raw.tasks[0].result[0].items[0].sections[0].annotations[0].url;
		expect(rawUrl).toBe(realUrl);
	});
});

describe("dataforseo localization", () => {
	const ok = (result: Record<string, unknown>) => ({
		tasks: [{ status_code: 20000, status_message: "Ok.", result: [result] }],
	});
	const ABIDJAN = { country: "CI", language: "fr" } as const;

	function locationsFetch(countries: string[]) {
		return vi.fn(async (_url: string) =>
			jsonResponse({ tasks: [{ status_code: 20000, result: countries.map((c) => ({ country_iso_code: c })) }] }),
		);
	}

	function jsonResponse(body: unknown): Response {
		return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
	}

	beforeEach(() => {
		clearCountryLists();
		vi.stubEnv("DATAFORSEO_LOGIN", "login");
		vi.stubEnv("DATAFORSEO_PASSWORD", "password");
	});

	afterEach(() => vi.unstubAllEnvs());

	it("reads AI Mode from the market's Google location and language", async () => {
		dataforseoClient.googleAiModeLiveAdvanced.mockResolvedValueOnce(AI_OVERVIEW_OK);

		const result = await dataforseo.run("google-ai-mode", "meilleure banque", { webSearch: true, locale: ABIDJAN });

		expect(dataforseoClient.googleAiModeLiveAdvanced.mock.calls[0][0][0]).toMatchObject({
			location_code: 2384,
			language_code: "fr",
		});
		expect(result.localization).toEqual({ method: "native" });
	});

	it.each([
		[{ country: "US", language: "en" }, 2840, "en"],
		[{ country: "US", language: "es" }, 2840, "es"],
		[{ country: "BR", language: "pt" }, 2076, "pt-BR"],
		[{ country: "JP", language: "ja" }, 2392, "ja"],
		[{ country: "AE", language: "ar" }, 2784, "ar"],
		[{ country: "CI", language: "fr" }, 2384, "fr"],
		[{ country: "CA", language: "en" }, 2124, "en"],
		[{ country: "TW", language: "zh" }, 2158, "zh-TW"],
		[{ country: "EE", language: "et" }, 2233, "en"],
	])("reads AI Mode for %o from location %i in %s", async (locale, location, language) => {
		dataforseoClient.googleAiModeLiveAdvanced.mockResolvedValueOnce(AI_OVERVIEW_OK);

		await dataforseo.run("google-ai-mode", "best bank", { webSearch: true, locale });

		expect(dataforseoClient.googleAiModeLiveAdvanced.mock.calls[0][0][0]).toMatchObject({
			location_code: location,
			language_code: language,
		});
	});

	it("reads the ChatGPT scraper from the market when DataForSEO lists it", async () => {
		const fetchMock = locationsFetch(["CI", "US"]);
		vi.stubGlobal("fetch", fetchMock);
		dataforseoClient.chatGptLlmScraperLiveAdvanced.mockResolvedValueOnce(ok({ model: "gpt-5-5", markdown: "Oui." }));

		const result = await dataforseo.run("chatgpt", "meilleure banque", { webSearch: true, locale: ABIDJAN });

		expect(String(fetchMock.mock.calls[0][0])).toBe(
			"https://api.dataforseo.com/v3/ai_optimization/chat_gpt/llm_scraper/locations",
		);
		expect(dataforseoClient.chatGptLlmScraperLiveAdvanced.mock.calls[0][0][0]).toMatchObject({
			location_code: 2384,
			language_code: "fr",
		});
		expect(result.localization?.method).toBe("native");
	});

	it("falls back to the US and says so when the scraper doesn't serve the market", async () => {
		vi.stubGlobal("fetch", locationsFetch(["US", "FR"]));
		dataforseoClient.geminiLlmScraperLiveAdvanced.mockResolvedValueOnce(ok({ model: "gemini", markdown: "Oui." }));

		const result = await dataforseo.run("gemini", "meilleure banque", { webSearch: true, locale: ABIDJAN });

		expect(dataforseoClient.geminiLlmScraperLiveAdvanced.mock.calls[0][0][0]).toMatchObject({
			location_code: 2840,
			language_code: "en",
		});
		expect(result.localization?.method).toBe("none");
	});

	it("localizes a pinned ChatGPT model's web search by country", async () => {
		dataforseoClient.chatgptLlmResponsesLive.mockResolvedValueOnce(ok({ model_name: "gpt-5.5", items: [] }));

		const result = await dataforseo.run("chatgpt", "meilleure banque", {
			webSearch: true,
			version: "gpt-5.5",
			locale: ABIDJAN,
		});

		const body = dataforseoClient.chatgptLlmResponsesLive.mock.calls[0][0][0];
		expect(body).toMatchObject({ web_search_country_iso_code: "CI" });
		expect(body).not.toHaveProperty("system_message");
		expect(result.localization?.method).toBe("native");
	});

	it("tells Gemini's LLM Responses the user's market, which has no country setting", async () => {
		dataforseoClient.geminiLlmResponsesLive.mockResolvedValueOnce(ok({ model_name: "gemini-2.5-flash", items: [] }));

		const result = await dataforseo.run("gemini", "meilleure banque", {
			webSearch: true,
			version: "gemini-2.5-flash",
			locale: ABIDJAN,
		});

		const body = dataforseoClient.geminiLlmResponsesLive.mock.calls[0][0][0];
		expect(body.system_message).toContain("Côte d’Ivoire (CI)");
		expect(body.system_message).toContain("French");
		expect(body).not.toHaveProperty("web_search_country_iso_code");
		expect(result.localization?.method).toBe("instruction");
	});
});
