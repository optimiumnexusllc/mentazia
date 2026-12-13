import { describe, expect, it } from "vitest";
import { parseRobots } from "../site-audit/robots";
import fixtures from "./__fixtures__/insights.json";
import { detectAlerts } from "./alerts";
import { type CrawlerDailyRow, landingShare, pageFreshness, summarizeCrawlers } from "./insights";
import { recommendations } from "./recommendations";
import { robotsFindings } from "./robots-check";

const NO_ROBOTS = { found: false, findings: [], optedOut: [] };
const NO_PAGES = { errorPages: [], redirectPages: [], stalePages: [], neverRead: [] };
const pages = fixtures.pages.map((page) => ({ ...page, lastmod: new Date(page.lastmod) }));

type Compact = [crawlerId: string, status: number, hits: number];
const rows = (list: (string | number)[][]): CrawlerDailyRow[] =>
	(list as Compact[]).map(([crawlerId, status, hits]) => ({
		day: fixtures.days[1] as string,
		crawlerId,
		verification: "verified",
		status,
		hits,
	}));

describe("crawler health", () => {
	it("counts redirects, errors, firewall blocks, size and response time per crawler", () => {
		const { health, days } = fixtures;
		const summary = summarizeCrawlers(health.rows, days, health.previous);
		expect(summary.crawlers.find((crawler) => crawler.id === "oai-searchbot")).toMatchObject(health.searchbot);
		expect(summary.totals).toMatchObject(health.totals);
		expect(summary.statusClasses).toEqual(health.statusClasses);
		expect(summary.crawlerDays[1]).toMatchObject(health.day);
	});
});

describe("page freshness", () => {
	it("flags pages changed since an answer crawler last read them, and pages none of them read", () => {
		const result = pageFreshness(fixtures.crawled, pages);
		expect(result.pages.map((page) => [page.path, page.stale])).toEqual(fixtures.freshness.pages);
		expect(result.neverRead).toEqual(fixtures.freshness.neverRead);
		expect(result).toMatchObject(fixtures.freshness.counts);
	});

	it("sets visits from AI against Google clicks on the same landing page", () => {
		expect(landingShare(fixtures.landing.input, pages)).toEqual(fixtures.landing.expected);
	});
});

describe("alerts", () => {
	it.each(fixtures.alerts)("reports $name", (fixture) => {
		const alerts = detectAlerts({
			current: rows(fixture.current),
			previous: rows(fixture.previous),
			robots: "robots" in fixture ? robotsFindings(parseRobots(fixture.robots as string)) : NO_ROBOTS,
			visits: new Map(Object.entries("visits" in fixture ? (fixture.visits as Record<string, number>) : {})),
			earlierVisits: new Map(
				Object.entries("earlierVisits" in fixture ? (fixture.earlierVisits as Record<string, number>) : {}),
			),
		});
		expect(alerts.map((alert) => [alert.kind, alert.subject])).toEqual(fixture.expected);
	});
});

describe("recommendations", () => {
	it("gives the Cloudflare rule that lets a blocked answer crawler through, and only it", () => {
		const { crawlers } = summarizeCrawlers(fixtures.blockedSearchbot, fixtures.days);
		const [first] = recommendations({ crawlers, robots: NO_ROBOTS, ...NO_PAGES, errorPages: fixtures.blockedPages });
		expect(first).toMatchObject({ kind: "firewall-block", severity: "critical", crawlers: ["OAI-SearchBot"] });
		expect(first?.fix?.content).toContain('(cf.client.bot and (lower(http.user_agent) contains "oai-searchbot"))');
	});

	it("writes the robots.txt lines that open the blocked pages to answer crawlers only", () => {
		const robots = robotsFindings(parseRobots("User-agent: *\nDisallow: /produits"), ["/produits", "/"]);
		const fix = recommendations({ crawlers: [], robots, ...NO_PAGES }).find((item) => item.kind === "robots-block");
		expect(fix?.fix?.content).toContain("User-agent: OAI-SearchBot\nAllow: /produits");
		expect(fix?.fix?.content).not.toContain("GPTBot");
	});
});
