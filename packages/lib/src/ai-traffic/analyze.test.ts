import { describe, expect, it } from "vitest";
import { AiTrafficAggregator, aiSourceFor, crawlerFor, pagePath, parseLogLine } from "./analyze";

const UA = {
	gptbot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
	chatgptUser:
		"Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
	perplexity: "Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)",
	chrome: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
};

const combined = (day: string, path: string, status: number, referrer: string, ua: string) =>
	`203.0.113.7 - - [${day}/Nov/2026:10:12:01 +0000] "GET ${path} HTTP/1.1" ${status} 5120 "${referrer}" "${ua}"`;

describe("parseLogLine", () => {
	it("reads Nginx/Apache combined logs", () => {
		expect(parseLogLine(combined("05", "/tarifs?x=1", 200, "-", UA.chrome))).toEqual({
			path: "/tarifs?x=1",
			status: 200,
			userAgent: UA.chrome,
			referrer: "",
			day: "2026-11-05",
		});
	});

	it("reads Caddy JSON logs", () => {
		const line = JSON.stringify({
			ts: 1764410000.5,
			status: 404,
			request: { uri: "/old", headers: { "User-Agent": [UA.gptbot], Referer: ["https://chatgpt.com/"] } },
		});
		expect(parseLogLine(line)).toMatchObject({ path: "/old", status: 404, userAgent: UA.gptbot, day: "2025-11-29" });
	});

	it("reads Caddy lines prefixed by docker compose", () => {
		const json = JSON.stringify({
			ts: 1764410000,
			status: 200,
			request: { uri: "/", headers: { "User-Agent": [UA.gptbot] } },
		});
		expect(parseLogLine(`caddy-1  | ${json}`)).toMatchObject({ path: "/", userAgent: UA.gptbot });
	});

	it("reads Cloudflare Logpush JSON", () => {
		const line = JSON.stringify({
			ClientRequestURI: "/blog",
			EdgeResponseStatus: 200,
			ClientRequestUserAgent: UA.perplexity,
			ClientRequestReferer: "",
			EdgeStartTimestamp: "2026-11-20T08:00:00Z",
		});
		expect(parseLogLine(line)).toMatchObject({ path: "/blog", status: 200, day: "2026-11-20" });
	});

	it("skips what it can't read", () => {
		for (const line of ["", "garbage", "{not json", '{"foo":1}']) expect(parseLogLine(line)).toBeNull();
	});
});

describe("classification", () => {
	it("tells AI crawlers apart, preferring the most specific name", () => {
		expect(crawlerFor(UA.chatgptUser)?.id).toBe("chatgpt-user");
		expect(crawlerFor(UA.gptbot)?.id).toBe("gptbot");
		expect(crawlerFor("Mozilla/5.0 (compatible; Claude-User/1.0)")?.id).toBe("claude-user");
		expect(crawlerFor(UA.chrome)).toBeNull();
	});

	it("finds the assistant a visit came from by Referer or utm_source", () => {
		expect(aiSourceFor({ referrer: "https://chatgpt.com/", path: "/" })?.id).toBe("chatgpt");
		expect(aiSourceFor({ referrer: "https://www.perplexity.ai/search?q=x", path: "/" })?.id).toBe("perplexity");
		expect(aiSourceFor({ referrer: "", path: "/offre?utm_source=chatgpt.com" })?.id).toBe("chatgpt");
		expect(aiSourceFor({ referrer: "https://www.google.com/", path: "/" })).toBeNull();
		expect(aiSourceFor({ referrer: "https://notchatgpt.com.evil.example/", path: "/" })).toBeNull();
	});

	it("normalizes pages", () => {
		expect(pagePath("/a?b=1#c")).toBe("/a");
		expect(pagePath("")).toBe("/");
	});
});

describe("AiTrafficAggregator", () => {
	it("builds the report", () => {
		const agg = new AiTrafficAggregator();
		const lines = [
			combined("01", "/", 200, "-", UA.gptbot),
			combined("01", "/tarifs", 200, "-", UA.gptbot),
			combined("02", "/tarifs", 200, "-", UA.chatgptUser),
			combined("02", "/ancienne-page", 404, "-", UA.perplexity),
			combined("02", "/style.css", 200, "-", UA.gptbot),
			combined("03", "/tarifs?utm_source=chatgpt.com", 200, "-", UA.chrome),
			combined("03", "/", 200, "https://www.perplexity.ai/", UA.chrome),
			combined("03", "/logo.png", 200, "https://chatgpt.com/", UA.chrome),
			combined("04", "/", 200, "https://www.google.com/", UA.chrome),
			"not a log line",
		];
		for (const line of lines) agg.add(line);
		const report = agg.report();
		expect(report).toMatchObject({
			lines: 10,
			parsed: 9,
			firstDay: "2026-11-01",
			lastDay: "2026-11-04",
			crawlerHits: 5,
			answerHits: 2,
			trainingHits: 3,
			crawlerErrors: 1,
			referralVisits: 2,
		});
		expect(report.crawlers.map((c) => [c.id, c.hits, c.errors])).toEqual([
			["gptbot", 3, 0],
			["chatgpt-user", 1, 0],
			["perplexitybot", 1, 1],
		]);
		expect(report.pagesRead[0]).toEqual({ key: "/tarifs", count: 2 });
		expect(report.failingPages).toEqual([{ key: "404 /ancienne-page", count: 1 }]);
		expect(report.sources.map((s) => [s.label, s.visits])).toEqual([
			["ChatGPT", 1],
			["Perplexity", 1],
		]);
		expect(report.days).toEqual([
			{ day: "2026-11-01", crawlerHits: 2, referralVisits: 0 },
			{ day: "2026-11-02", crawlerHits: 3, referralVisits: 0 },
			{ day: "2026-11-03", crawlerHits: 0, referralVisits: 2 },
		]);
	});

	it("stays fast and bounded on a large file", () => {
		const agg = new AiTrafficAggregator();
		const start = Date.now();
		for (let i = 0; i < 200_000; i++) agg.add(combined("10", `/page-${i}`, 200, "-", i % 2 ? UA.gptbot : UA.chrome));
		const report = agg.report();
		expect(report.crawlerHits).toBe(100_000);
		expect(report.pagesRead).toHaveLength(15);
		expect(Date.now() - start).toBeLessThan(5_000);
	});
});
