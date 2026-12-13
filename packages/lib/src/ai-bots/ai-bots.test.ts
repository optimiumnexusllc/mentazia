import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { clearGoogleTokenCache } from "../search-engines/google";
import { logToEvents, MAX_BROWSER_CONVERSION_VALUE, parseBatch } from "./batch";
import { assistantFor, classifyCrawler } from "./classify";
import { ga4ErrorCode, normalizeGa4Property, runGa4Report } from "./ga4";
import { collectKeyHint, generateCollectKey, generateSiteId, looksLikeCollectKey, looksLikeSiteId } from "./keys";
import { RateLimiter } from "./rate-limit";
import { cleanIp, clearIpRangeCache, verifyCrawler } from "./verify";
import { dayRange, summarizeCrawlers, visitSeriesOf } from "./view";

const NOW = new Date("2026-12-10T12:00:00Z");

const UA = {
	gptbot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.4; +https://openai.com/gptbot",
	chatgptUser:
		"Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
	searchbot: "Mozilla/5.0 (compatible; OAI-SearchBot/1.4; +https://openai.com/searchbot)",
	meta: "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
	mistral: "Mozilla/5.0 (compatible; MistralAI-User/1.0; +https://docs.mistral.ai/robots)",
	chrome: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
};

function fakeFetch(answer: (url: string, init?: RequestInit) => { status?: number; body: unknown }) {
	const calls: Array<{ url: string; init?: RequestInit }> = [];
	const fetcher = (async (input: string | URL, init?: RequestInit) => {
		const url = String(input);
		calls.push({ url, init });
		const { status = 200, body } = answer(url, init);
		return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
	}) as typeof fetch;
	return { fetcher, calls };
}

describe("crawler classification", () => {
	it("tells live fetches, search indexing and training apart", () => {
		expect(classifyCrawler(UA.chatgptUser)).toMatchObject({ id: "chatgpt-user", kind: "live", owner: "OpenAI" });
		expect(classifyCrawler(UA.searchbot)).toMatchObject({ id: "oai-searchbot", kind: "index" });
		expect(classifyCrawler(UA.gptbot)).toMatchObject({ id: "gptbot", kind: "training" });
		expect(classifyCrawler(UA.meta)).toMatchObject({ id: "meta-externalagent", kind: "training" });
		expect(classifyCrawler(UA.mistral)).toMatchObject({ id: "mistralai-user", kind: "live" });
		expect(classifyCrawler(UA.chrome)).toBeNull();
	});

	it("names the assistant a visitor came from, by referrer or utm_source", () => {
		expect(assistantFor({ referrer: "https://chatgpt.com/", url: "/tarifs" })).toBe("chatgpt");
		expect(assistantFor({ url: "/?utm_source=perplexity" })).toBe("perplexity");
		expect(assistantFor({ url: "https://acme.example/?utm_source=chatgpt.com" })).toBe("chatgpt");
		expect(assistantFor({ referrer: "https://chat.mistral.ai/chat", url: "/" })).toBe("mistral");
		expect(assistantFor({ referrer: "https://www.google.com/", url: "/" })).toBeNull();
	});
});

describe("collection keys", () => {
	it("are random, recognizable and shown masked", () => {
		const key = generateCollectKey();
		expect(looksLikeCollectKey(key)).toBe(true);
		expect(generateCollectKey()).not.toBe(key);
		expect(looksLikeCollectKey("Bearer abc")).toBe(false);
		expect(collectKeyHint(key)).toMatch(/^mzk_.{4}….{4}$/);
		expect(looksLikeSiteId(generateSiteId())).toBe(true);
		expect(looksLikeSiteId(key)).toBe(false);
	});
});

describe("batch validation", () => {
	const crawl = {
		type: "crawl",
		ts: "2026-12-09T08:00:00Z",
		ua: UA.gptbot,
		ip: "203.0.113.9",
		url: "https://acme.example/tarifs?x=1",
		status: 200,
		bytes: 5120,
	};

	it("keeps valid events, refuses bad ones one by one, and drops non-AI traffic", () => {
		const parsed = parseBatch(
			{
				events: [
					crawl,
					{ ...crawl, ua: UA.chrome },
					{ ...crawl, status: 42 },
					{ ...crawl, ts: "2026-09-01T00:00:00Z" },
					{
						type: "visit",
						id: "v1",
						referrer: "https://chatgpt.com/",
						url: "https://acme.example/offre",
						visitId: "v1",
					},
					{ type: "visit", id: "v2", referrer: "https://www.google.com/", url: "/" },
					{ type: "conversion", id: "c1", visitId: "v1", name: "purchase", value: 49.9, currency: "eur" },
					{ type: "unknown" },
				],
			},
			{ now: NOW },
		);
		expect(parsed?.events.map((e) => e.type)).toEqual(["crawl", "visit", "conversion"]);
		expect(parsed?.events[0]).toMatchObject({ crawlerId: "gptbot", path: "/tarifs", status: 200, bytes: 5120 });
		expect(parsed?.events[2]).toMatchObject({ currency: "EUR", value: 49.9 });
		expect(parsed?.rejected).toEqual({ "not-ai": 2, invalid: 2, "too-old": 1 });
	});

	it("gives the same event the same key, so a batch sent twice is stored once", () => {
		const a = parseBatch({ events: [crawl] }, { now: NOW })?.events[0];
		const b = parseBatch({ events: [{ ...crawl, ip: "198.51.100.1" }] }, { now: NOW })?.events[0];
		const c = parseBatch({ events: [{ ...crawl, url: "/autre" }] }, { now: NOW })?.events[0];
		expect(a?.dedupeKey).toBe(b?.dedupeKey);
		expect(a?.dedupeKey).not.toBe(c?.dedupeKey);
		expect(parseBatch({ events: [{ ...crawl, id: "evt-1" }] }, { now: NOW })?.events[0]?.dedupeKey).toBe("id:evt-1");
	});

	it("refuses a server event with neither id nor ts, which would hide the next identical one", () => {
		const { ts: _ts, ...unkeyed } = crawl;
		expect(parseBatch({ events: [unkeyed, unkeyed] }, { now: NOW })?.rejected).toEqual({ unkeyed: 2 });
		expect(parseBatch({ events: [{ ...unkeyed, id: "evt-2" }] }, { now: NOW })?.events).toHaveLength(1);
		const [first, second] =
			parseBatch({ events: [crawl, { ...crawl, ts: "2026-12-09T08:00:01Z" }] }, { now: NOW })?.events ?? [];
		expect(first?.dedupeKey).not.toBe(second?.dedupeKey);
	});

	it("counts a browser conversion once per visit and name, whatever id the page sends", () => {
		const conversion = { type: "conversion", visitId: "v9", name: "purchase", value: 20, currency: "EUR" };
		const parsed = parseBatch(
			{
				events: [
					{ ...conversion, id: "c:v9:1" },
					{ ...conversion, id: "c:v9:2" },
					{ ...conversion, name: "signup" },
				],
			},
			{ now: NOW, origin: "browser" },
		);
		const keys = parsed?.events.map((e) => e.dedupeKey) ?? [];
		expect(keys).toHaveLength(3);
		expect(keys[0]).toBe(keys[1]);
		expect(keys[2]).not.toBe(keys[0]);
	});

	it("caps what a browser conversion may be worth and ties it to a visit", () => {
		const conversion = { type: "conversion", visitId: "v9", name: "purchase", currency: "XOF" };
		const parsed = parseBatch(
			{
				events: [
					{ ...conversion, value: MAX_BROWSER_CONVERSION_VALUE },
					{ ...conversion, name: "big", value: 1e9 },
					{ type: "conversion", name: "orphan", value: 10 },
				],
			},
			{ now: NOW, origin: "browser" },
		);
		expect(parsed?.events).toHaveLength(1);
		expect(parsed?.rejected).toEqual({ invalid: 2 });
		expect(
			parseBatch({ events: [{ ...conversion, id: "c", value: 1e9 }] }, { now: NOW, origin: "server" })?.events,
		).toHaveLength(1);
	});

	it("refuses crawler events from the browser script and oversized batches", () => {
		expect(parseBatch({ events: [crawl] }, { now: NOW, origin: "browser" })?.rejected).toEqual({ invalid: 1 });
		expect(parseBatch({ events: Array.from({ length: 501 }, () => crawl) }, { now: NOW })).toBeNull();
		expect(parseBatch({ nope: true }, { now: NOW })).toBeNull();
	});
});

describe("log upload", () => {
	const line = (ip: string, time: string, path: string, status: number, referrer: string, ua: string) =>
		`${ip} - - [${time} +0000] "GET ${path} HTTP/1.1" ${status} 2048 "${referrer}" "${ua}"`;

	it("turns AI crawler and AI visit lines into events and skips everything else", () => {
		const text = [
			line("203.0.113.7", "09/Dec/2026:10:12:01", "/tarifs", 200, "-", UA.gptbot),
			line("203.0.113.7", "09/Dec/2026:10:12:01", "/tarifs", 200, "-", UA.gptbot),
			line("198.51.100.2", "09/Dec/2026:11:00:00", "/blog?utm_source=chatgpt.com", 200, "-", UA.chrome),
			line("198.51.100.3", "09/Dec/2026:11:00:00", "/", 200, "https://www.google.com/", UA.chrome),
			JSON.stringify({
				ClientIP: "2001:db8::1",
				ClientRequestURI: "/old",
				EdgeResponseStatus: 404,
				ClientRequestUserAgent: UA.searchbot,
				EdgeStartTimestamp: "2026-12-08T09:00:00Z",
				EdgeResponseBytes: 10,
			}),
			"garbage",
		].join("\n");
		const result = logToEvents(text, NOW);
		expect(result.lines).toBe(6);
		expect(result.events.map((e) => e.type)).toEqual(["crawl", "crawl", "visit", "crawl"]);
		expect(result.events[0]).toMatchObject({
			ip: "203.0.113.7",
			bytes: 2048,
			occurredAt: new Date("2026-12-09T10:12:01Z"),
		});
		// Identical lines are two requests, not one sent twice.
		expect(result.events[0]?.dedupeKey).not.toBe(result.events[1]?.dedupeKey);
		expect(result.events[3]).toMatchObject({
			crawlerId: "oai-searchbot",
			status: 404,
			ip: "2001:db8::1",
			path: "/old",
		});
		expect(logToEvents(text, NOW).events.map((e) => e.dedupeKey)).toEqual(result.events.map((e) => e.dedupeKey));
	});
});

describe("crawler verification", () => {
	afterEach(() => clearIpRangeCache());
	const ranges = { prefixes: [{ ipv4Prefix: "20.171.206.0/24" }, { ipv6Prefix: "2600:1f28:365:8000::/56" }] };

	it("checks the address against the owner's published ranges", async () => {
		const { fetcher, calls } = fakeFetch(() => ({ body: ranges }));
		expect(await verifyCrawler("gptbot", "20.171.206.12", { fetcher })).toBe("verified");
		expect(await verifyCrawler("gptbot", "::ffff:20.171.206.12", { fetcher })).toBe("verified");
		expect(await verifyCrawler("gptbot", "203.0.113.9", { fetcher })).toBe("spoofed");
		expect(calls.map((c) => c.url)).toEqual(["https://openai.com/gptbot.json"]);
	});

	it("says unverified when there is no list, no address, or the list can't be read", async () => {
		const { fetcher } = fakeFetch(() => ({ status: 500, body: {} }));
		expect(await verifyCrawler("meta-externalagent", "203.0.113.9", { fetcher })).toBe("unverified");
		expect(await verifyCrawler("gptbot", undefined, { fetcher })).toBe("unverified");
		const resolver = { reverse: () => Promise.reject(new Error("timeout")), lookup: () => Promise.resolve([]) };
		expect(await verifyCrawler("bingbot", "203.0.113.9", { fetcher, resolver })).toBe("unverified");
		expect(cleanIp("[2001:db8::1]:443")).toBe("2001:db8::1");
		expect(cleanIp("203.0.113.9:8080")).toBe("203.0.113.9");
		expect(cleanIp("not-an-ip")).toBeNull();
	});
});

describe("daily summaries", () => {
	const days = dayRange(3, NOW);

	it("totals crawler hits by kind and day, keeping impostors apart", () => {
		const summary = summarizeCrawlers(
			[
				{ day: days[1] as string, crawlerId: "gptbot", verification: "verified", status: 200, hits: 5 },
				{ day: days[1] as string, crawlerId: "gptbot", verification: "spoofed", status: 200, hits: 3 },
				{ day: days[2] as string, crawlerId: "chatgpt-user", verification: "unverified", status: 404, hits: 2 },
			],
			days,
		);
		expect(days).toEqual(["2026-12-08", "2026-12-09", "2026-12-10"]);
		expect(summary.totals).toMatchObject({ crawlerHits: 7, verifiedHits: 5, spoofedHits: 3, errorHits: 2 });
		expect(summary.crawlerDays).toEqual([
			{ day: "2026-12-08", live: 0, index: 0, training: 0, agent: 0 },
			{ day: "2026-12-09", live: 0, index: 0, training: 5, agent: 0 },
			{ day: "2026-12-10", live: 2, index: 0, training: 0, agent: 0 },
		]);
		expect(summary.crawlers[0]).toMatchObject({ id: "gptbot", hits: 5, verified: 5, spoofed: 3, errors: 0 });
	});

	it("keeps the four biggest assistants and folds the rest into Other", () => {
		const rows = ["chatgpt", "perplexity", "gemini", "copilot", "claude", "grok"].map((assistant, i) => ({
			day: "2026-12-10",
			assistant,
			visits: 10 - i,
		}));
		const result = visitSeriesOf(rows, days);
		expect(result.series).toEqual(["chatgpt", "perplexity", "gemini", "copilot", "other"]);
		expect(result.days[2]).toMatchObject({ chatgpt: 10, other: 11 });
	});
});

describe("GA4", () => {
	afterEach(() => clearGoogleTokenCache());
	const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
	const account = {
		clientEmail: "mentazia@projet.iam.gserviceaccount.com",
		privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
	};

	it("accepts the property id as GA4 shows it", () => {
		expect(normalizeGa4Property("properties/123456789")).toBe("123456789");
		expect(normalizeGa4Property(" 123456789 ")).toBe("123456789");
		expect(normalizeGa4Property("G-ABC123")).toBeNull();
	});

	it("asks runReport for sessions and key events by source, and keeps AI sources only", async () => {
		const { fetcher, calls } = fakeFetch((url) =>
			url.includes("oauth2")
				? { body: { access_token: "tok", expires_in: 3600 } }
				: {
						body: {
							dimensionHeaders: [{ name: "date" }, { name: "sessionSource" }],
							metricHeaders: [{ name: "sessions" }, { name: "keyEvents" }, { name: "totalRevenue" }],
							rows: [
								{
									dimensionValues: [{ value: "20261208" }, { value: "chatgpt.com" }],
									metricValues: [{ value: "12" }, { value: "2" }, { value: "99.5" }],
								},
								{
									dimensionValues: [{ value: "20261208" }, { value: "openai" }],
									metricValues: [{ value: "3" }, { value: "0" }, { value: "0" }],
								},
								{
									dimensionValues: [{ value: "20261209" }, { value: "perplexity.ai" }],
									metricValues: [{ value: "4" }, { value: "1" }, { value: "0" }],
								},
								{
									dimensionValues: [{ value: "20261209" }, { value: "claude-fan-blog.example" }],
									metricValues: [{ value: "9" }, { value: "0" }, { value: "0" }],
								},
							],
							rowCount: 4,
						},
					},
		);
		const days = await runGa4Report(account, "123456789", { fetcher, now: NOW });
		expect(days).toEqual([
			{ day: "2026-12-08", assistant: "chatgpt", sessions: 15, keyEvents: 2, revenue: 99.5 },
			{ day: "2026-12-09", assistant: "perplexity", sessions: 4, keyEvents: 1, revenue: 0 },
		]);
		const token = calls[0];
		const assertion = new URLSearchParams(String(token?.init?.body)).get("assertion") ?? "";
		const claims = JSON.parse(Buffer.from(assertion.split(".")[1] ?? "", "base64url").toString());
		expect(claims.scope).toBe("https://www.googleapis.com/auth/analytics.readonly");
		const report = calls[1];
		expect(report?.url).toBe("https://analyticsdata.googleapis.com/v1beta/properties/123456789:runReport");
		expect(report?.init?.headers).toMatchObject({ authorization: "Bearer tok" });
		const body = JSON.parse(String(report?.init?.body));
		expect(body.dimensions).toEqual([{ name: "date" }, { name: "sessionSource" }]);
		expect(body.metrics.map((m: { name: string }) => m.name)).toEqual(["sessions", "keyEvents", "totalRevenue"]);
		expect(body.dateRanges).toEqual([{ startDate: "2026-11-12", endDate: "yesterday" }]);
	});

	it("explains a refused property", async () => {
		const { fetcher } = fakeFetch((url) =>
			url.includes("oauth2")
				? { body: { access_token: "tok", expires_in: 3600 } }
				: { status: 403, body: { error: { message: "User does not have sufficient permissions" } } },
		);
		const error = await runGa4Report(account, "123456789", { fetcher, now: NOW }).catch((e) => e);
		expect(ga4ErrorCode(error)).toBe("no-access");
	});
});

describe("rate limiter", () => {
	it("lets a burst through, then refills over time", () => {
		const limiter = new RateLimiter({ capacity: 2, perSecond: 1 });
		expect(limiter.take("a", 1, 0)).toBe(true);
		expect(limiter.take("a", 1, 0)).toBe(true);
		expect(limiter.take("a", 1, 0)).toBe(false);
		expect(limiter.take("b", 1, 0)).toBe(true);
		expect(limiter.take("a", 1, 1_000)).toBe(true);
	});
});
