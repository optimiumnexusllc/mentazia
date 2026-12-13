/** Each provider's documented answer, through the shapes the smoke test enforces and the app's own parsers. */

import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseGa4Report } from "../../ai-bots/ga4";
import { ga4WebStreamHosts, propertySummaries } from "../../ai-bots/ga4-admin";
import { ipRangesIn } from "../../ai-bots/verify";
import { jwkThumbprint, readSignatureDirectory } from "../../ai-bots/web-bot-auth";
import * as shapes from "../../proof/shapes";
import { cloroCredits } from "../../providers/registry/cloro";
import { linkSummary } from "../../search-engines/backlinks";
import {
	bingCrawlInfo,
	bingCrawlStats,
	bingInboundLinks,
	bingQueries,
	bingSites,
	matchBingSite,
} from "../../search-engines/bing";
import { DataForSeoError, dataForSeoErrorCode, dfsGet, dfsPost } from "../../search-engines/dataforseo";
import { clearGoogleTokenCache, inspectPage, listSites, searchPerformance } from "../../search-engines/google";
import { readSerp } from "../../search-engines/ranks";
import { extractRun } from "../../text-extraction";
import * as docs from "./fixtures";

const json = (body: unknown, status = 200) => (async () => Response.json(body, { status })) as unknown as typeof fetch;

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const account = {
	clientEmail: "contracts@project.iam.gserviceaccount.com",
	privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
};

/** Answers the token request, then the documented body for every other call. */
function google(body: unknown): typeof fetch {
	return (async (input: RequestInfo | URL) => {
		const url = String(input instanceof Request ? input.url : input);
		if (url.startsWith("https://oauth2.googleapis.com/token"))
			return Response.json({ access_token: "t", expires_in: 3600 });
		return Response.json(body);
	}) as typeof fetch;
}

beforeEach(() => {
	vi.stubEnv("DATAFORSEO_LOGIN", "login");
	vi.stubEnv("DATAFORSEO_PASSWORD", "password");
	vi.stubEnv("CLORO_API_KEY", "key");
	clearGoogleTokenCache();
});
afterEach(() => vi.unstubAllEnvs());

describe("DataForSEO", () => {
	it("reads the account data the free user_data endpoint documents", async () => {
		expect(shapes.shapeProblem(shapes.dfsEnvelopeShape, docs.dfsUserData)).toBeNull();
		const [user] = await dfsGet<{ login: string; money: { balance: number } }>(
			"/appendix/user_data",
			json(docs.dfsUserData),
		);
		expect(shapes.shapeProblem(shapes.dfsUserDataShape, user)).toBeNull();
		expect(user?.money.balance).toBeCloseTo(-3809.63, 2);
	});

	it("reads the backlinks summary fields by their documented names", async () => {
		const result = docs.dfsBacklinksSummary.tasks[0]?.result[0];
		expect(shapes.shapeProblem(shapes.dfsBacklinksSummaryShape, result)).toBeNull();
		expect(await linkSummary("forbes.com", json(docs.dfsBacklinksSummary))).toEqual({
			target: "forbes.com",
			backlinks: 34584627,
			referringDomains: 231218,
			referringMainDomains: 186046,
			nofollowDomains: 41548,
			rank: 94,
			brokenBacklinks: 1066325,
			spamScore: 2,
		});
	});

	it("finds organic positions and AI Overview references at every documented depth", async () => {
		const result = await dfsPost<{ items: unknown[] }>(
			"/serp/google/organic/live/advanced",
			{},
			json(docs.dfsSerpWithOverview),
		);
		expect(shapes.shapeProblem(shapes.dfsSerpShape, result)).toBeNull();
		const reading = readSerp(
			result as never,
			["exemple-banque.sn"],
			[{ name: "Concurrent", domains: ["concurrent.sn"] }],
			true,
		);
		expect(reading.position).toBe(2);
		expect(reading.competitors[0]?.position).toBe(1);
		expect(reading.aiOverview).toMatchObject({ cited: true, competitors: ["Concurrent"], sources: 2 });
	});

	it("classifies every documented error code", async () => {
		const fail = (status_code: number) =>
			json({ status_code: 20000, status_message: "Ok.", tasks: [{ status_code, status_message: "x", result: null }] });
		const code = async (status: number) => dataForSeoErrorCode(await dfsPost("/p", {}, fail(status)).catch((e) => e));
		expect(await code(40100)).toBe("credentials");
		expect(await code(40101)).toBe("api");
		expect(await code(40104)).toBe("access");
		expect(await code(40200)).toBe("balance");
		expect(await code(40202)).toBe("api");
		expect(await code(40203)).toBe("api");
		expect(await code(40204)).toBe("access");
		expect(await code(40207)).toBe("access");
		expect(await code(40209)).toBe("api");
		expect(await code(40210)).toBe("balance");
		expect(await code(40501)).toBe("invalid");
		expect(await code(50000)).toBe("api");
	});

	it("treats 'no search results' as an empty page rather than a failure", async () => {
		await expect(
			dfsPost(
				"/serp/google/organic/live/advanced",
				{},
				json({
					status_code: 20000,
					status_message: "Ok.",
					tasks: [{ status_code: 40102, status_message: "No Search Results.", result: null }],
				}),
			),
		).resolves.toBeNull();
		const envelopeError = await dfsPost("/p", {}, json(docs.dfsErrors.unauthorized)).catch((e) => e);
		expect(envelopeError).toBeInstanceOf(DataForSeoError);
	});
});

describe("Google Search Console", () => {
	it("lists the properties the service account was added to", async () => {
		expect(shapes.shapeProblem(shapes.gscSitesShape, docs.gscSites)).toBeNull();
		expect(await listSites(account, google(docs.gscSites))).toEqual([
			{ siteUrl: "sc-domain:exemple-banque.sn", permissionLevel: "siteRestrictedUser" },
			{ siteUrl: "https://www.exemple-banque.sn/", permissionLevel: "siteFullUser" },
		]);
	});

	it("reads Search Analytics rows (ctr 0–1, position rounded to a tenth)", async () => {
		expect(shapes.shapeProblem(shapes.gscAnalyticsShape, docs.gscAnalytics)).toBeNull();
		const performance = await searchPerformance(
			account,
			"sc-domain:exemple-banque.sn",
			new Date("2026-12-10"),
			google(docs.gscAnalytics),
		);
		expect(performance.queries[0]).toEqual({
			key: "banque en ligne",
			clicks: 120,
			impressions: 4200,
			ctr: 0.028571428571428571,
			position: 7.5,
		});
	});

	it("reads URL inspection verdicts and RFC 3339 crawl times", async () => {
		expect(shapes.shapeProblem(shapes.gscInspectionShape, docs.gscInspection)).toBeNull();
		const status = await inspectPage(
			account,
			"sc-domain:exemple-banque.sn",
			"https://www.exemple-banque.sn/",
			"fr",
			google(docs.gscInspection),
		);
		expect(status).toMatchObject({
			verdict: "PASS",
			indexingState: "INDEXING_ALLOWED",
			lastCrawlTime: "2026-11-30T08:15:23Z",
		});
		// PARTIAL is documented as "Reserved, no longer in use": the app keeps it as unknown.
		const partial = structuredClone(docs.gscInspection);
		partial.inspectionResult.indexStatusResult.verdict = "PARTIAL";
		expect(
			(
				await inspectPage(
					account,
					"sc-domain:exemple-banque.sn",
					"https://www.exemple-banque.sn/",
					"fr",
					google(partial),
				)
			).verdict,
		).toBe("UNKNOWN");
	});
});

describe("Google Analytics 4", () => {
	it("sums AI sources per day from the documented report rows", () => {
		expect(shapes.shapeProblem(shapes.ga4ReportShape, docs.ga4Report)).toBeNull();
		expect(parseGa4Report(docs.ga4Report)).toEqual([
			{ day: "2026-12-01", assistant: "chatgpt", sessions: 14, keyEvents: 2, revenue: 35000 },
			{ day: "2026-12-01", assistant: "perplexity", sessions: 3, keyEvents: 0, revenue: 0 },
		]);
	});

	it("keeps only web streams' hosts", async () => {
		expect(shapes.shapeProblem(shapes.ga4DataStreamsShape, docs.ga4DataStreams)).toBeNull();
		expect(await ga4WebStreamHosts(account, "123456789", google(docs.ga4DataStreams))).toEqual([
			"www.exemple-banque.sn",
		]);
	});

	it("lists readable properties from account summaries", () => {
		expect(shapes.shapeProblem(shapes.ga4AccountSummariesShape, docs.ga4AccountSummaries)).toBeNull();
		expect(propertySummaries(docs.ga4AccountSummaries)).toEqual([
			{ property: "properties/123456789", displayName: "Site public" },
		]);
	});
});

describe("Bing Webmaster", () => {
	it("reads sites, queries, crawl stats, link counts and URL info from the WCF JSON wrapper", async () => {
		expect(shapes.shapeProblem(shapes.bingSitesShape, docs.bingUserSites)).toBeNull();
		expect(shapes.shapeProblem(shapes.bingQueryStatsShape, docs.bingQueryStats)).toBeNull();
		expect(shapes.shapeProblem(shapes.bingCrawlStatsShape, docs.bingCrawlStats)).toBeNull();
		expect(shapes.shapeProblem(shapes.bingLinkCountsShape, docs.bingLinkCounts)).toBeNull();
		expect(shapes.shapeProblem(shapes.bingUrlInfoShape, docs.bingUrlInfo)).toBeNull();

		const sites = await bingSites("k", json(docs.bingUserSites));
		expect(matchBingSite(sites, "exemple-banque.sn")).toBe("https://www.exemple-banque.sn/");
		vi.useFakeTimers({ now: new Date("2026-12-10T00:00:00Z"), toFake: ["Date"] });
		const queries = await bingQueries("k", "https://www.exemple-banque.sn/", json(docs.bingQueryStats));
		vi.useRealTimers();
		expect(queries).toEqual([{ query: "banque en ligne", clicks: 8, impressions: 200, position: 3 }]);
		expect(await bingCrawlStats("k", "s", json(docs.bingCrawlStats))).toMatchObject({
			inIndex: 250,
			crawlErrors: 3,
			code4xx: 3,
		});
		expect((await bingInboundLinks("k", "s", json(docs.bingLinkCounts))).pages[0]).toEqual({
			url: "https://www.exemple-banque.sn/",
			links: 40,
		});
		expect(
			(await bingCrawlInfo("k", "s", ["https://www.exemple-banque.sn/"], json(docs.bingUrlInfo)))[0],
		).toMatchObject({
			httpStatus: 200,
			lastCrawled: "2026-12-06T00:00:00.000Z",
		});
	});
});

describe("Cloro", () => {
	it("reads the free credit balance", async () => {
		expect(shapes.shapeProblem(shapes.cloroCreditsShape, docs.cloroCredits)).toBeNull();
		expect(await cloroCredits(json(docs.cloroCredits))).toEqual({
			remaining: 48209.9,
			perCycle: 1562500,
			cycleResetsAt: "2026-08-10T17:35:27.000Z",
		});
	});

	it("accepts the countries list and a completed task as documented", () => {
		expect(shapes.shapeProblem(shapes.cloroCountriesShape, docs.cloroCountries)).toBeNull();
		expect(shapes.shapeProblem(shapes.cloroTaskShape, docs.cloroCompletedTask)).toBeNull();
		const run = extractRun(docs.cloroCompletedTask.response, "cloro");
		expect(run.textContent).toBe("Here are some of the best AI apps available today.");
		expect(run.citations.map((c) => c.url)).toContain("https://www.top10.com/best-lists/best-ai-apps");
	});
});

describe("Resend and Stripe", () => {
	it("accept the documented list answers", () => {
		expect(shapes.shapeProblem(shapes.resendDomainsShape, docs.resendDomains)).toBeNull();
		expect(shapes.shapeProblem(shapes.stripePriceListShape, docs.stripePrices)).toBeNull();
	});

	it("notice a renamed or retyped field", () => {
		const renamed = { ...docs.stripePrices, data: [{ ...docs.stripePrices.data[0], unit_amount: "1000" }] };
		expect(shapes.shapeProblem(shapes.stripePriceListShape, renamed)).toMatch(/unit_amount/);
		const status = { ...docs.resendDomains, data: [{ ...docs.resendDomains.data[0], status: "ok" }] };
		expect(shapes.shapeProblem(shapes.resendDomainsShape, status)).toMatch(/status/);
	});
});

describe("Crawler verification sources", () => {
	it("reads the Web Bot Auth key directory and names keys by their JWK thumbprint", async () => {
		expect(shapes.shapeProblem(shapes.signatureDirectoryShape, docs.signatureDirectory)).toBeNull();
		const keys = await readSignatureDirectory("https://agent.example", json(docs.signatureDirectory));
		const key = docs.signatureDirectory.keys[0] as { crv: string; x: string; kid: string };
		// The draft's example `kid` is not the RFC 7638 thumbprint signatures name keys by: both are accepted.
		expect(jwkThumbprint(key)).not.toBe(key.kid);
		expect(keys).toEqual(expect.arrayContaining([jwkThumbprint(key), key.kid]));
	});

	it("reads every published IP list format", () => {
		for (const list of [docs.openAiRanges, docs.googleRanges, docs.anthropicRanges]) {
			expect(shapes.shapeProblem(shapes.ipRangeListShape, list)).toBeNull();
			expect(ipRangesIn(JSON.stringify(list))).toHaveLength(2);
		}
		expect(ipRangesIn(docs.amazonRangesHtml)).toEqual(["3.81.245.78"]);
	});
});
