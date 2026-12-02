import { createVerify, generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { maskSecret, openSecret, sealSecret } from "../secret-box";
import { bingCrawlInfo, bingInboundLinks, matchBingSite, parseBingDate, summarizeQueries } from "./bing";
import {
	clearGoogleTokenCache,
	inProperty,
	inspectPages,
	normalizeProperty,
	parseInspection,
	propertyAccess,
	searchPerformance,
	serviceAccountFrom,
	signedAssertion,
} from "./google";
import {
	generateIndexNowKey,
	INDEXNOW_ENDPOINT,
	indexNowOutcome,
	isIndexNowKey,
	keyFileMatches,
	keyFileUrl,
	submitIndexNow,
	urlsForHost,
} from "./indexnow";
import { parseSitemap } from "./sitemap";

type Call = { url: string; init?: RequestInit };
function fakeFetch(answer: (url: string, init?: RequestInit) => { status?: number; body: unknown }) {
	const calls: Call[] = [];
	const fetcher = (async (url: string, init?: RequestInit) => {
		calls.push({ url, init });
		const { status = 200, body } = answer(url, init);
		return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
	}) as unknown as typeof fetch;
	return { fetcher, calls };
}

describe("secret box", () => {
	const secret = "a-server-secret-long-enough";
	it("seals and opens, and refuses another key or a tampered value", () => {
		const sealed = sealSecret("bing-key-123", secret);
		expect(sealed).not.toContain("bing-key");
		expect(openSecret(sealed, secret)).toBe("bing-key-123");
		expect(openSecret(sealed, "another-secret-long-enough")).toBeNull();
		expect(openSecret(`${sealed.slice(0, -2)}xx`, secret)).toBeNull();
		expect(sealSecret("x", secret)).not.toBe(sealSecret("x", secret));
		expect(() => sealSecret("x", "short")).toThrow();
		expect(maskSecret("0123456789abcdef")).toBe("0123…cdef");
	});
});

describe("IndexNow", () => {
	it("makes and checks keys", () => {
		const key = generateIndexNowKey();
		expect(key).toMatch(/^[0-9a-f]{32}$/);
		expect(isIndexNowKey(key)).toBe(true);
		expect(isIndexNowKey("short")).toBe(false);
		expect(isIndexNowKey("has space in it")).toBe(false);
		expect(keyFileUrl("https://www.example.com/blog/", key)).toBe(`https://www.example.com/${key}.txt`);
		expect(keyFileMatches(`${key}\n`, key)).toBe(true);
		expect(keyFileMatches("<html>404</html>", key)).toBe(false);
		expect(keyFileMatches(null, key)).toBe(false);
	});

	it("keeps URLs of exactly the host", () => {
		expect(
			urlsForHost(
				[
					"https://www.example.com/a",
					"https://www.example.com/a#x",
					"https://example.com/b",
					"ftp://www.example.com/c",
					"nope",
				],
				"www.example.com",
			),
		).toEqual(["https://www.example.com/a"]);
	});

	it("posts the documented body and reads the answer", async () => {
		const { fetcher, calls } = fakeFetch(() => ({ status: 202, body: "" }));
		const result = await submitIndexNow(
			{ host: "www.example.com", key: "abcdef12", urls: ["https://www.example.com/a", "https://autre.com/x"] },
			fetcher,
		);
		expect(result).toEqual({ outcome: "pending", status: 202, submitted: 1 });
		expect(calls[0]?.url).toBe(INDEXNOW_ENDPOINT);
		expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
			host: "www.example.com",
			key: "abcdef12",
			urlList: ["https://www.example.com/a"],
		});
	});

	it("splits large lists and stops at the first refusal", async () => {
		const urls = Array.from({ length: 10_001 }, (_, i) => `https://www.example.com/p${i}`);
		const ok = fakeFetch(() => ({ status: 200, body: "" }));
		expect(await submitIndexNow({ host: "www.example.com", key: "abcdef12", urls }, ok.fetcher)).toMatchObject({
			outcome: "accepted",
			submitted: 10_001,
		});
		expect(ok.calls).toHaveLength(2);
		const refused = fakeFetch(() => ({ status: 403, body: "" }));
		expect(await submitIndexNow({ host: "www.example.com", key: "abcdef12", urls }, refused.fetcher)).toMatchObject({
			outcome: "key-rejected",
			submitted: 0,
		});
		expect(refused.calls).toHaveLength(1);
		expect(indexNowOutcome(422)).toBe("wrong-host");
		expect(indexNowOutcome(429)).toBe("rate-limited");
	});
});

describe("sitemap", () => {
	it("reads pages with their last change, and the children of an index", () => {
		const set = parseSitemap(
			`<urlset><url><loc>https://x.com/a?b=1&amp;c=2</loc><lastmod>2026-11-30</lastmod></url><url><loc><![CDATA[https://x.com/b]]></loc></url></urlset>`,
		);
		expect(set.entries).toEqual([
			{ url: "https://x.com/a?b=1&c=2", lastmod: new Date("2026-11-30") },
			{ url: "https://x.com/b", lastmod: null },
		]);
		expect(
			parseSitemap("<sitemapindex><sitemap><loc>https://x.com/s1.xml</loc></sitemap></sitemapindex>").children,
		).toEqual(["https://x.com/s1.xml"]);
	});
});

describe("Google Search Console", () => {
	const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
	const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
	const account = { clientEmail: "mentazia@projet.iam.gserviceaccount.com", privateKey: pem };
	afterEach(() => clearGoogleTokenCache());

	it("reads the service account key as JSON or base64", () => {
		const json = JSON.stringify({ client_email: account.clientEmail, private_key: pem.replace(/\n/g, "\\n") });
		expect(serviceAccountFrom(json)?.privateKey).toBe(pem);
		expect(serviceAccountFrom(Buffer.from(json).toString("base64"))?.clientEmail).toBe(account.clientEmail);
		expect(serviceAccountFrom("")).toBeNull();
		expect(serviceAccountFrom("{}")).toBeNull();
	});

	it("signs a token request Google can verify", () => {
		const jwt = signedAssertion(account, Date.UTC(2026, 11, 3));
		const [header, payload, signature] = jwt.split(".");
		const claims = JSON.parse(Buffer.from(payload ?? "", "base64url").toString());
		expect(claims).toMatchObject({ iss: account.clientEmail, aud: "https://oauth2.googleapis.com/token" });
		expect(claims.exp - claims.iat).toBe(3600);
		expect(
			createVerify("RSA-SHA256")
				.update(`${header}.${payload}`)
				.verify(publicKey, Buffer.from(signature ?? "", "base64url")),
		).toBe(true);
	});

	it("names properties the way Search Console does", () => {
		expect(normalizeProperty("sc-domain:Example.com")).toBe("sc-domain:example.com");
		expect(normalizeProperty("https://www.example.com")).toBe("https://www.example.com/");
		expect(normalizeProperty("ftp://x")).toBeNull();
		expect(inProperty("sc-domain:example.com", "https://blog.example.com/a")).toBe(true);
		expect(inProperty("https://www.example.com/", "https://example.com/a")).toBe(false);
	});

	it("checks access, reads 28 days of performance and inspects pages", async () => {
		const { fetcher, calls } = fakeFetch((url, init) => {
			if (url.includes("oauth2")) return { body: { access_token: "tok", expires_in: 3600 } };
			if (url.endsWith("/sites/sc-domain%3Aexample.com")) return { body: { permissionLevel: "siteRestrictedUser" } };
			if (url.includes("searchAnalytics")) {
				const body = JSON.parse(String(init?.body));
				if (!body.dimensions)
					return { body: { rows: [{ clicks: 120, impressions: 4000, ctr: 0.03, position: 8.24 }] } };
				return {
					body: { rows: [{ keys: ["banque pme abidjan"], clicks: 40, impressions: 900, ctr: 0.044, position: 3.16 }] },
				};
			}
			return {
				body: {
					inspectionResult: {
						indexStatusResult: {
							verdict: "FAIL",
							coverageState: "Crawled - currently not indexed",
							pageFetchState: "SUCCESSFUL",
						},
					},
				},
			};
		});
		expect(await propertyAccess(account, "sc-domain:example.com", fetcher)).toBe("siteRestrictedUser");
		const performance = await searchPerformance(
			account,
			"sc-domain:example.com",
			new Date("2026-12-03T12:00:00Z"),
			fetcher,
		);
		expect(performance).toMatchObject({
			startDate: "2026-11-03",
			endDate: "2026-11-30",
			totals: { clicks: 120, position: 8.2 },
		});
		expect(performance.queries[0]).toMatchObject({ key: "banque pme abidjan", position: 3.2 });
		const pages = await inspectPages(
			account,
			"sc-domain:example.com",
			["https://www.example.com/", "https://autre.com/"],
			"fr",
			fetcher,
		);
		expect(pages).toHaveLength(1);
		expect(pages[0]).toMatchObject({ verdict: "FAIL", coverageState: "Crawled - currently not indexed" });
		const inspect = calls.find((call) => call.url.includes("urlInspection"));
		expect(JSON.parse(String(inspect?.init?.body))).toEqual({
			inspectionUrl: "https://www.example.com/",
			siteUrl: "sc-domain:example.com",
			languageCode: "fr-FR",
		});
		// One token for all calls.
		expect(calls.filter((call) => call.url.includes("oauth2"))).toHaveLength(1);
		expect(String((calls[1]?.init?.headers as Record<string, string>)?.authorization)).toBe("Bearer tok");
	});

	it("reports a property the account cannot read", async () => {
		const { fetcher } = fakeFetch((url) =>
			url.includes("oauth2")
				? { body: { access_token: "t" } }
				: { status: 403, body: { error: { message: "User does not have sufficient permission" } } },
		);
		await expect(propertyAccess(account, "sc-domain:example.com", fetcher)).rejects.toMatchObject({ status: 403 });
		expect(parseInspection("u", {}).verdict).toBe("UNKNOWN");
	});
});

describe("Bing Webmaster Tools", () => {
	it("reads .NET dates and ignores 'never'", () => {
		expect(parseBingDate("/Date(1399100400000)/")?.toISOString()).toBe("2014-05-03T07:00:00.000Z");
		expect(parseBingDate("/Date(1399100400000-0700)/")?.getTime()).toBe(1399100400000);
		expect(parseBingDate("/Date(-62135596800000)/")).toBeNull();
		expect(parseBingDate(undefined)).toBeNull();
	});

	it("merges the last four weeks per query, weighting positions by impressions", () => {
		const now = new Date("2026-12-03T00:00:00Z");
		const week = (days: number) => `/Date(${now.getTime() - days * 86_400_000})/`;
		const queries = summarizeQueries(
			[
				{ Query: "banque abidjan", Clicks: 3, Impressions: 100, AvgImpressionPosition: 4, Date: week(5) },
				{ Query: "banque abidjan", Clicks: 1, Impressions: 300, AvgImpressionPosition: 8, Date: week(12) },
				{ Query: "banque abidjan", Clicks: 50, Impressions: 999, AvgImpressionPosition: 1, Date: week(60) },
				{ Query: "compte pme", Clicks: 0, Impressions: 50, AvgImpressionPosition: 12, Date: week(3) },
			],
			now,
		);
		expect(queries).toEqual([
			{ query: "banque abidjan", clicks: 4, impressions: 400, position: 7 },
			{ query: "compte pme", clicks: 0, impressions: 50, position: 12 },
		]);
	});

	it("matches the customer's site, verified only", () => {
		const sites = [
			{ url: "https://www.example.com/", verified: true },
			{ url: "https://autre.com/", verified: false },
		];
		expect(matchBingSite(sites, "http://example.com")).toBe("https://www.example.com/");
		expect(matchBingSite(sites, "autre.com")).toBeNull();
	});

	it("reads inbound links and crawl dates through the JSON API", async () => {
		const { fetcher, calls } = fakeFetch((url) => {
			if (url.includes("GetLinkCounts")) {
				return {
					body: {
						d: {
							Links: [
								{ Url: "https://x.com/a", Count: 3 },
								{ Url: "https://x.com/", Count: 40 },
							],
							TotalPages: 2,
						},
					},
				};
			}
			if (url.includes("unknown")) return { status: 400, body: { Message: "NotFound" } };
			return {
				body: {
					d: { HttpStatus: 200, LastCrawledDate: "/Date(1764547200000)/", DiscoveryDate: "/Date(1700000000000)/" },
				},
			};
		});
		const links = await bingInboundLinks("key", "https://x.com/", fetcher);
		expect(links.pages[0]).toEqual({ url: "https://x.com/", links: 40 });
		const crawl = await bingCrawlInfo("key", "https://x.com/", ["https://x.com/", "https://x.com/unknown"], fetcher);
		expect(crawl[0]).toMatchObject({ httpStatus: 200, lastCrawled: "2025-12-01T00:00:00.000Z" });
		expect(crawl[1]).toMatchObject({ httpStatus: 0, lastCrawled: null });
		expect(calls[0]?.url).toBe(
			"https://ssl.bing.com/webmaster/api.svc/json/GetLinkCounts?siteUrl=https%3A%2F%2Fx.com%2F&page=0&apikey=key",
		);
	});
});
