import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { dfsDate, linkGap, linkSummary, parseDomains, referringDomains } from "./backlinks";
import { latestCrawlStats } from "./bing";
import { judgePage, namesAny } from "./cited-sources";
import {
	countCoverage,
	nightsToFullCoverage,
	pageKey,
	planBingChecks,
	planInspections,
	stateFromInspection,
} from "./coverage";
import { DataForSeoError, dataForSeoErrorCode, dfsPost, failsEveryKeyword } from "./dataforseo";
import { clearGoogleTokenCache, pagesWithImpressions } from "./google";
import {
	cleanKeywords,
	defaultMarket,
	onDomain,
	overviewReferences,
	rankChange,
	readSerp,
	suggestKeywords,
} from "./ranks";

const NOW = new Date("2026-12-03T02:00:00Z");
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

function row(url: string, extra: Record<string, unknown> = {}) {
	return {
		url,
		lastmod: null,
		googleState: null,
		googleSource: null,
		googleCheckedAt: null,
		bingCheckedAt: null,
		...extra,
	} as Parameters<typeof planInspections>[0][number];
}

describe("index coverage", () => {
	it("inspects never-checked pages first, then changed ones, then stale problems, and skips pages with traffic", () => {
		const rows = [
			row("https://x.com/indexed-recently", {
				googleState: "indexed",
				googleSource: "inspection",
				googleCheckedAt: days(3),
			}),
			row("https://x.com/traffic", { googleState: "indexed", googleSource: "traffic", googleCheckedAt: days(1) }),
			row("https://x.com/old-indexed", {
				googleState: "indexed",
				googleSource: "inspection",
				googleCheckedAt: days(40),
			}),
			row("https://x.com/problem", {
				googleState: "not-indexed",
				googleSource: "inspection",
				googleCheckedAt: days(10),
			}),
			row("https://x.com/changed", {
				googleState: "indexed",
				googleSource: "inspection",
				googleCheckedAt: days(5),
				lastmod: days(1),
			}),
			row("https://x.com/new-older", { lastmod: days(20) }),
			row("https://x.com/new-newer", { lastmod: days(2) }),
		];
		expect(planInspections(rows, NOW)).toEqual([
			"https://x.com/new-newer",
			"https://x.com/new-older",
			"https://x.com/changed",
			"https://x.com/problem",
			"https://x.com/old-indexed",
		]);
		expect(planInspections(rows, NOW, 2)).toHaveLength(2);
	});

	it("asks Bing about pages never asked, then answers older than two weeks", () => {
		const rows = [
			row("https://x.com/a", { bingCheckedAt: days(3) }),
			row("https://x.com/b", { bingCheckedAt: days(20) }),
			row("https://x.com/c"),
		];
		expect(planBingChecks(rows, NOW)).toEqual(["https://x.com/c", "https://x.com/b"]);
	});

	it("reads Google's verdicts", () => {
		const base = {
			url: "u",
			pageFetchState: "",
			indexingState: "",
			robotsTxtState: "",
			lastCrawlTime: null,
			googleCanonical: null,
			userCanonical: null,
		};
		expect(stateFromInspection({ ...base, verdict: "PASS", coverageState: "Submitted and indexed" })).toBe("indexed");
		expect(stateFromInspection({ ...base, verdict: "NEUTRAL", coverageState: "URL is unknown to Google" })).toBe(
			"unknown",
		);
		expect(stateFromInspection({ ...base, verdict: "NEUTRAL", coverageState: "Excluded by ‘noindex’ tag" })).toBe(
			"excluded",
		);
		expect(stateFromInspection({ ...base, verdict: "FAIL", coverageState: "Crawled - currently not indexed" })).toBe(
			"not-indexed",
		);
	});

	it("matches a page whatever its scheme, www or trailing slash", () => {
		expect(pageKey("https://www.x.com/a/")).toBe(pageKey("http://x.com/a"));
		expect(pageKey("https://x.com/a?p=2")).not.toBe(pageKey("https://x.com/a"));
	});

	it("counts pages per state and estimates the nights left", () => {
		const counts = countCoverage([
			{ googleState: "indexed", googleSource: "traffic", bingCheckedAt: NOW, bingLastCrawl: NOW },
			{ googleState: "not-indexed", googleSource: "inspection", bingCheckedAt: NOW, bingLastCrawl: null },
			{ googleState: null, googleSource: null, bingCheckedAt: null, bingLastCrawl: null },
		]);
		expect(counts).toMatchObject({ total: 3, indexed: 1, indexedByTraffic: 1, notIndexed: 1, unchecked: 1 });
		expect(counts).toMatchObject({ bingCrawled: 1, bingNeverCrawled: 1, bingUnchecked: 1 });
		expect(nightsToFullCoverage(1200)).toBe(3);
	});
});

describe("Search Console pages with impressions", () => {
	const pem = generateKeyPairSync("rsa", { modulusLength: 2048 })
		.privateKey.export({ type: "pkcs8", format: "pem" })
		.toString();
	const account = { clientEmail: "m@p.iam.gserviceaccount.com", privateKey: pem };
	afterEach(() => clearGoogleTokenCache());

	it("pages through every row", async () => {
		const bodies: { startRow: number }[] = [];
		const fetcher = (async (url: string, init?: RequestInit) => {
			if (url.includes("oauth2")) return new Response(JSON.stringify({ access_token: "t", expires_in: 3600 }));
			const body = JSON.parse(String(init?.body));
			bodies.push(body);
			const count = body.startRow === 0 ? 25_000 : 3;
			const rows = Array.from({ length: count }, (_, i) => ({
				keys: [`https://x.com/${body.startRow + i}`],
				clicks: 1,
				impressions: 2,
			}));
			return new Response(JSON.stringify({ rows }));
		}) as typeof fetch;
		const pages = await pagesWithImpressions(account, "sc-domain:x.com", NOW, fetcher);
		expect(pages).toHaveLength(25_003);
		expect(bodies.map((body) => body.startRow)).toEqual([0, 25_000]);
		expect(bodies[0]).toMatchObject({ dimensions: ["page"], type: "web", endDate: "2026-11-30" });
	});
});

describe("Bing crawl stats", () => {
	it("keeps the latest day", () => {
		const stats = latestCrawlStats([
			{ Date: "/Date(1764460800000)/", InIndex: 100, CrawlErrors: 3 },
			{ Date: "/Date(1764633600000)/", InIndex: 120, CrawlErrors: 1, Code4xx: 1, CrawledPages: 30 },
		]);
		expect(stats).toMatchObject({ inIndex: 120, crawlErrors: 1, code4xx: 1, crawledPages: 30 });
		expect(latestCrawlStats([])).toBeNull();
	});
});

describe("DataForSEO", () => {
	afterEach(() => {
		delete process.env.DATAFORSEO_LOGIN;
		delete process.env.DATAFORSEO_PASSWORD;
	});

	it("sends one task with basic auth and returns its first result", async () => {
		process.env.DATAFORSEO_LOGIN = "me@x.com";
		process.env.DATAFORSEO_PASSWORD = "pw";
		let seen: { url: string; init?: RequestInit } | null = null;
		const fetcher = (async (url: string, init?: RequestInit) => {
			seen = { url, init };
			return new Response(JSON.stringify({ status_code: 20000, tasks: [{ status_code: 20000, result: [{ ok: 1 }] }] }));
		}) as typeof fetch;
		expect(await dfsPost("/serp/google/organic/live/advanced", { keyword: "k" }, fetcher)).toEqual({ ok: 1 });
		const call = seen as unknown as { url: string; init: RequestInit };
		expect(call.url).toBe("https://api.dataforseo.com/v3/serp/google/organic/live/advanced");
		expect(JSON.parse(String(call.init.body))).toEqual([{ keyword: "k" }]);
		expect((call.init.headers as Record<string, string>).Authorization).toBe(
			`Basic ${Buffer.from("me@x.com:pw").toString("base64")}`,
		);
	});

	it("turns task errors into short codes", async () => {
		process.env.DATAFORSEO_LOGIN = "me@x.com";
		process.env.DATAFORSEO_PASSWORD = "pw";
		const failing = (code: number) =>
			(async () =>
				new Response(
					JSON.stringify({ status_code: 20000, tasks: [{ status_code: code, status_message: "x" }] }),
				)) as unknown as typeof fetch;
		await expect(dfsPost("/p", {}, failing(40501))).rejects.toBeInstanceOf(DataForSeoError);
		expect(dataForSeoErrorCode(await dfsPost("/p", {}, failing(40210)).catch((e) => e))).toBe("balance");
		expect(dataForSeoErrorCode(await dfsPost("/p", {}, failing(40204)).catch((e) => e))).toBe("access");
		expect(dataForSeoErrorCode(await dfsPost("/p", {}, failing(40501)).catch((e) => e))).toBe("invalid");
		const unauthorized = (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch;
		expect(dataForSeoErrorCode(await dfsPost("/p", {}, unauthorized).catch((e) => e))).toBe("credentials");
	});

	it("tells a keyword DataForSEO rejects from a request every keyword would fail", () => {
		expect(failsEveryKeyword(new DataForSeoError(40501, "Invalid Field: 'keyword'."))).toBe(false);
		expect(failsEveryKeyword(new DataForSeoError(40501, "Invalid Field: 'location_code'."))).toBe(true);
		expect(failsEveryKeyword(new DataForSeoError(40505, "You are using old data."))).toBe(true);
		expect(failsEveryKeyword(new DataForSeoError(40210, "Payment required."))).toBe(true);
		expect(failsEveryKeyword(new DataForSeoError(50000, "Internal error."))).toBe(false);
		expect(failsEveryKeyword(new TypeError("fetch failed"))).toBe(false);
	});

	it("says when no account is set", async () => {
		expect(dataForSeoErrorCode(await dfsPost("/p", {}).catch((e) => e))).toBe("not-configured");
	});
});

describe("keyword positions", () => {
	const competitors = [
		{ name: "Ecobank", domains: ["ecobank.com"] },
		{ name: "SGCI", domains: ["societegenerale.ci"] },
	];
	const serp = {
		items: [
			{
				type: "ai_overview",
				items: [
					{
						type: "ai_overview_element",
						references: [
							{ type: "ai_overview_reference", url: "https://www.ecobank.com/ci/pme" },
							{ type: "ai_overview_reference", url: "https://blog.banqueatlantique.net/guide" },
						],
					},
				],
				references: [{ type: "ai_overview_reference", url: "https://jeuneafrique.com/x" }],
			},
			{ type: "organic", rank_group: 1, domain: "www.ecobank.com", url: "https://www.ecobank.com/ci" },
			{ type: "people_also_ask", rank_group: 1 },
			{ type: "organic", rank_group: 2, domain: "fr.wikipedia.org", url: "https://fr.wikipedia.org/x" },
			{
				type: "organic",
				rank_group: 3,
				domain: "www.banqueatlantique.net",
				url: "https://www.banqueatlantique.net/ci/pme",
			},
			{ type: "organic", rank_group: 4, domain: "banqueatlantique.net", url: "https://banqueatlantique.net/other" },
		],
	};

	it("reads the brand's best organic position, its competitors' and the AI Overview", () => {
		const reading = readSerp(serp, ["banqueatlantique.net"], competitors, true);
		expect(reading.position).toBe(3);
		expect(reading.url).toBe("https://www.banqueatlantique.net/ci/pme");
		expect(reading.competitors).toEqual([
			{ name: "Ecobank", position: 1, url: "https://www.ecobank.com/ci" },
			{ name: "SGCI", position: null, url: null },
		]);
		expect(reading.aiOverview).toEqual({
			cited: true,
			citedUrl: "https://blog.banqueatlantique.net/guide",
			competitors: ["Ecobank"],
			sources: 3,
		});
	});

	it("reports no AI Overview for Bing, and no position when the brand is absent", () => {
		const reading = readSerp(serp, ["absent.com"], [], false);
		expect(reading).toMatchObject({ position: null, url: null, aiOverview: null });
		expect(readSerp(null, ["x.com"], [], true).aiOverview).toBeNull();
		expect(overviewReferences(serp.items)).toHaveLength(3);
	});

	it("matches domains and their subdomains only", () => {
		expect(onDomain("https://blog.x.com/a", ["x.com"])).toBe(true);
		expect(onDomain("notx.com", ["x.com"])).toBe(false);
	});

	it("guesses the market from the country domain", () => {
		expect(defaultMarket("https://www.banqueatlantique.ci").code).toBe("CI");
		expect(defaultMarket("https://www.example.sn/").code).toBe("SN");
		expect(defaultMarket("https://example.com").code).toBe("FR");
	});

	it("cleans pasted keywords and suggests unbranded queries", () => {
		expect(cleanKeywords("crédit pme\n  Crédit PME ,ouvrir   un compte;x")).toEqual(["crédit pme", "ouvrir un compte"]);
		expect(
			suggestKeywords(
				[
					{ key: "banque atlantique horaires", impressions: 900 },
					{ key: "crédit pme abidjan", impressions: 300 },
					{ key: "taux livret", impressions: 500 },
					{ key: "Crédit immobilier", impressions: 100 },
				],
				["crédit immobilier"],
				["Banque Atlantique"],
			),
		).toEqual(["taux livret", "crédit pme abidjan"]);
	});

	it("measures moves, counting 'beyond 30' as 31", () => {
		expect(rankChange(5, 8)).toBe(3);
		expect(rankChange(null, 20)).toBe(-11);
		expect(rankChange(12, null)).toBe(19);
		expect(rankChange(4, undefined)).toBeNull();
		expect(rankChange(null, null)).toBeNull();
	});
});

describe("links", () => {
	afterEach(() => {
		delete process.env.DATAFORSEO_LOGIN;
		delete process.env.DATAFORSEO_PASSWORD;
	});

	it("reads DataForSEO dates and referring domains", () => {
		expect(dfsDate("2026-11-04 08:12:00 +00:00")).toBe("2026-11-04T08:12:00.000Z");
		expect(dfsDate(null)).toBeNull();
		expect(
			parseDomains({
				items: [{ domain: "a.com", rank: 40, backlinks: 3, first_seen: "2026-11-04 08:12:00 +00:00" }, {}],
			}),
		).toEqual([
			{ domain: "a.com", rank: 40, backlinks: 3, firstSeen: "2026-11-04T08:12:00.000Z", lostDate: null, spamScore: 0 },
		]);
	});

	it("asks for the bare domain on a 0–100 scale", async () => {
		process.env.DATAFORSEO_LOGIN = "l";
		process.env.DATAFORSEO_PASSWORD = "p";
		const sent: unknown[] = [];
		const fetcher = (async (_url: string, init?: RequestInit) => {
			sent.push(JSON.parse(String(init?.body))[0]);
			return new Response(
				JSON.stringify({
					status_code: 20000,
					tasks: [{ status_code: 20000, result: [{ backlinks: 10, referring_domains: 4, rank: 31, items: [] }] }],
				}),
			);
		}) as typeof fetch;
		expect(await linkSummary("https://www.x.com/", fetcher)).toMatchObject({
			target: "x.com",
			backlinks: 10,
			referringDomains: 4,
			rank: 31,
		});
		await referringDomains(
			"x.com",
			{ status: "lost", filters: ["lost_date", ">", "2026-11-03 00:00:00 +00:00"] },
			fetcher,
		);
		expect(sent[0]).toMatchObject({ target: "x.com", rank_scale: "one_hundred" });
		expect(sent[1]).toMatchObject({
			backlinks_status_type: "lost",
			filters: ["lost_date", ">", "2026-11-03 00:00:00 +00:00"],
		});
	});

	it("lists sites linking to competitors but not to the brand, most competitors first", () => {
		const d = (domain: string, rank: number, spamScore = 0) => ({
			domain,
			rank,
			backlinks: 1,
			firstSeen: null,
			lostDate: null,
			spamScore,
		});
		const gap = linkGap(
			[
				{ name: "A", domains: [d("press.ci", 50), d("annuaire.ci", 20), d("deja.ci", 70), d("spam.biz", 90, 80)] },
				{ name: "B", domains: [d("annuaire.ci", 25), d("www.blog.ci", 30)] },
			],
			new Set(["deja.ci"]),
			["brand.ci"],
		);
		expect(gap.map((item) => item.domain)).toEqual(["annuaire.ci", "press.ci", "blog.ci"]);
		expect(gap[0]).toMatchObject({ rank: 25, competitors: ["A", "B"] });
	});
});

describe("pages AI assistants cite", () => {
	const brand = { domains: ["banqueatlantique.net"], terms: ["Banque Atlantique", "BACI"] };
	const rivals = [{ name: "Ecobank", domains: ["ecobank.com"] }];

	it("tells a link from a mention from nothing", () => {
		expect(judgePage('<a href="https://www.banqueatlantique.net/ci">ici</a>', brand, rivals).verdict).toBe("link");
		expect(judgePage("<p>La BACI et Ecobank proposent…</p>", brand, rivals)).toEqual({
			verdict: "mention",
			competitors: ["Ecobank"],
		});
		expect(judgePage('<p>Rien</p><a href="https://ecobank.com">e</a>', brand, rivals)).toEqual({
			verdict: "absent",
			competitors: ["Ecobank"],
		});
	});

	it("matches whole words only, and ignores scripts", () => {
		expect(namesAny("vol transatlantique", ["Atlantique"])).toBe(false);
		expect(namesAny("la banque atlantique, enfin", ["Banque Atlantique"])).toBe(true);
		expect(judgePage("<script>var x='Banque Atlantique'</script>", brand, []).verdict).toBe("absent");
	});
});
