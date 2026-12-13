import { afterEach, describe, expect, it, vi } from "vitest";
import { extractRun } from "../../text-extraction";
import { brightdata, extractWebQueries, readAnswer, storedRecord } from "./brightdata";

const { cancelSnapshot } = vi.hoisted(() => ({ cancelSnapshot: vi.fn() }));

vi.mock("@brightdata/sdk", () => ({
	bdclient: class {
		scrape = { snapshot: { cancel: cancelSnapshot, fetch: vi.fn() } };
		close = vi.fn().mockResolvedValue(undefined);
	},
}));

afterEach(() => {
	vi.clearAllMocks();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("extractWebQueries", () => {
	it("reports the queries a run expanded the prompt into", () => {
		expect(
			extractWebQueries({
				web_search_query: ["best running shoes", "running shoe reviews"],
			}),
		).toEqual(["best running shoes", "running shoe reviews"]);
	});

	it("keeps queries on a run that reports web_search_triggered false", () => {
		// Real ChatGPT runs mostly carry `false` here while still reporting a query
		// derived from the prompt, so the flag cannot be used to discard them —
		// doing so drops the bulk of genuine fan-out data.
		expect(
			extractWebQueries({
				web_search_triggered: false,
				web_search_query: ["test 1 meaning"],
			}),
		).toEqual(["test 1 meaning"]);
	});

	it("reads ChatGPT's nested query shape", () => {
		expect(
			extractWebQueries({ metadata: { search_model_queries: { queries: ["trail shoes", "hiking boots"] } } }),
		).toEqual(["trail shoes", "hiking boots"]);
	});

	it("drops blanks and non-strings rather than recording them as searches", () => {
		expect(extractWebQueries({ web_search_query: ["ok", "", "   ", null, 7] })).toEqual(["ok"]);
	});

	it("reports nothing when the payload carries no query fields", () => {
		expect(extractWebQueries({ answer_text: "hello" })).toEqual([]);
	});
});

describe("storedRecord", () => {
	it("drops the HTML when the answer lives in a structured field", () => {
		const stored = storedRecord({ answer_text: "Acme leads.", answer_html: "<p>Acme leads.</p>", response_raw: "raw" });
		expect(stored).toEqual({ answer_text: "Acme leads." });
	});

	it("keeps response_raw when it is the only answer, so a replay still finds the text", () => {
		const stored = storedRecord({ response_raw: "Acme leads.", answer_html: "<p>Acme leads.</p>" });
		expect(extractRun(stored, "brightdata").textContent).toBe("Acme leads.");
	});
});

describe("readAnswer", () => {
	it("reads the answer the chatbot gave, preferring the markdown form", () => {
		expect(readAnswer({ answer_text_markdown: "  **Yes**  ", answer_text: "Yes" }, "chatgpt snapshot sd_1")).toBe(
			"**Yes**",
		);
	});

	it("fails a run BrightData could not collect, naming the reason it gave", () => {
		const record = {
			timestamp: "2026-09-06T10:37:52.406Z",
			input: { url: "https://www.perplexity.ai/", prompt: "best speakers", index: 1 },
			error: "Crawler error: Unexpected Status 502 (no_peer)",
			error_code: "no_peers",
		};
		expect(() => readAnswer(record, "perplexity snapshot sd_2")).toThrow(
			/perplexity snapshot sd_2 .*Crawler error: Unexpected Status 502 \(no_peer\).*no_peers/,
		);
	});

	it("fails a row with no answer rather than passing the payload off as one", () => {
		expect(() => readAnswer({ input: { prompt: "best speakers" } }, "gemini snapshot sd_3")).toThrow(
			/gemini snapshot sd_3/,
		);
	});

	it("keeps an answer that arrived alongside an error field", () => {
		expect(readAnswer({ answer_text: "Yes", error: "partial page load" }, "copilot snapshot sd_4")).toBe("Yes");
	});

	it("treats an empty error field as no error at all", () => {
		expect(() => readAnswer({ error: "", error_code: null }, "chatgpt snapshot sd_5")).toThrow(/no answer/);
	});
});

describe("brightdata polling", () => {
	it("cancels a snapshot it gave up waiting on, so it stops counting against the running-jobs cap", async () => {
		vi.useFakeTimers();
		vi.stubEnv("BRIGHTDATA_API_TOKEN", "test-token");
		vi.stubGlobal(
			"fetch",
			vi
				.fn()
				.mockImplementation((url: string) =>
					Promise.resolve(
						url.includes("/trigger") ? jsonResponse({ snapshot_id: "sd_stuck" }) : jsonResponse({ status: "running" }),
					),
				),
		);

		const promise = brightdata.run("gemini", "What is a well-reviewed speaker?", { webSearch: true });
		const settled: Promise<Error> = promise.then(
			() => {
				throw new Error("expected the run to reject");
			},
			(e: unknown) => e as Error,
		);
		await vi.runAllTimersAsync();
		const error = await settled;

		expect(error.message).toMatch(/sd_stuck timed out/);
		expect(cancelSnapshot).toHaveBeenCalledWith("sd_stuck");
	});
});

describe("brightdata localization", () => {
	it("reads AI Overview from the market's Google country and language", async () => {
		vi.stubEnv("BRIGHTDATA_API_TOKEN", "test-token");
		const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ai_overview: { texts: [] } }));
		vi.stubGlobal("fetch", fetchMock);

		const result = await brightdata.run("google-ai-overview", "meilleure banque", {
			webSearch: true,
			locale: { country: "CI", language: "fr" },
		});

		const { url } = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(new URL(url).searchParams.get("gl")).toBe("ci");
		expect(new URL(url).searchParams.get("hl")).toBe("fr");
		expect(result.localization).toEqual({ method: "native" });
	});

	it("asks the AI Mode scraper from the market's country, in its language", async () => {
		vi.useFakeTimers();
		vi.stubEnv("BRIGHTDATA_API_TOKEN", "test-token");
		const fetchMock = vi.fn((url: string) =>
			Promise.resolve(
				url.includes("/trigger") ? jsonResponse({ snapshot_id: "sd_1" }) : jsonResponse({ status: "failed" }),
			),
		);
		vi.stubGlobal("fetch", fetchMock);

		const run = brightdata.run("google-ai-mode", "meilleure banque", {
			webSearch: true,
			locale: { country: "SN", language: "fr" },
		});
		const settled = run.catch(() => undefined);
		await vi.runAllTimersAsync();
		await settled;

		const [input] = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
		expect(input).toMatchObject({ prompt: "meilleure banque", country: "SN", hl: "fr" });
	});

	it("asks Google's AI Overview in Brazilian Portuguese from Brazil", async () => {
		vi.stubEnv("BRIGHTDATA_API_TOKEN", "test-token");
		const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ai_overview: { texts: [] } }));
		vi.stubGlobal("fetch", fetchMock);

		await brightdata.run("google-ai-overview", "melhor banco", {
			webSearch: true,
			locale: { country: "BR", language: "pt" },
		});

		const { url } = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(new URL(url).searchParams.get("gl")).toBe("br");
		expect(new URL(url).searchParams.get("hl")).toBe("pt-br");
	});

	it("expects a country off Bright Data's published ChatGPT list to read unlocalized", () => {
		const chatgpt = { model: "chatgpt", provider: "brightdata", webSearch: true } as const;
		expect(brightdata.expectedLocalization?.(chatgpt, { country: "US", language: "en" })).toBe("native");
		expect(brightdata.expectedLocalization?.(chatgpt, { country: "CN", language: "zh" })).toBe("none");
	});
});
