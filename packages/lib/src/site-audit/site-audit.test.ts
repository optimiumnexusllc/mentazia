import { describe, expect, it } from "vitest";
import {
	analyzeHomepage,
	crawlerAccess,
	crawlerChecks,
	decodeEntities,
	gradeFor,
	jsonLdTypes,
	scoreChecks,
	visibleWordCount,
} from "./audit";
import { isAllowed, parseRobots } from "./robots";
import { isPublicAddress, normalizeAuditUrl, UnsafeUrlError } from "./safe-fetch";

describe("parseRobots / isAllowed", () => {
	const robots = parseRobots(`
# comment
User-agent: GPTBot
Disallow: /

User-agent: OAI-SearchBot
User-agent: PerplexityBot
Allow: /

User-agent: *
Disallow: /admin
Allow: /admin/public
Sitemap: https://example.com/sitemap.xml
`);

	it("blocks an agent with its own Disallow: /", () => {
		expect(isAllowed(robots, "GPTBot")).toBe(false);
	});

	it("applies one group to every agent listed above it", () => {
		expect(isAllowed(robots, "OAI-SearchBot")).toBe(true);
		expect(isAllowed(robots, "PerplexityBot")).toBe(true);
	});

	it("falls back to the * group, longest rule winning", () => {
		expect(isAllowed(robots, "ClaudeBot", "/")).toBe(true);
		expect(isAllowed(robots, "ClaudeBot", "/admin/settings")).toBe(false);
		expect(isAllowed(robots, "ClaudeBot", "/admin/public/page")).toBe(true);
	});

	it("collects sitemaps", () => {
		expect(robots.sitemaps).toEqual(["https://example.com/sitemap.xml"]);
	});

	it("treats an empty Disallow as allowing everything", () => {
		expect(isAllowed(parseRobots("User-agent: *\nDisallow:"), "GPTBot")).toBe(true);
	});

	it("supports wildcards and end anchors", () => {
		const rules = parseRobots("User-agent: *\nDisallow: /*.pdf$");
		expect(isAllowed(rules, "GPTBot", "/guide.pdf")).toBe(false);
		expect(isAllowed(rules, "GPTBot", "/guide.pdf.html")).toBe(true);
	});
});

describe("isPublicAddress", () => {
	it.each([
		"127.0.0.1",
		"10.1.2.3",
		"172.16.0.1",
		"192.168.1.1",
		"169.254.169.254",
		"100.64.0.1",
		"0.0.0.0",
		"::1",
		"fd00::1",
		"fe80::1",
		"::ffff:127.0.0.1",
	])("rejects %s", (address) => {
		expect(isPublicAddress(address)).toBe(false);
	});

	it.each(["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"])("accepts %s", (address) => {
		expect(isPublicAddress(address)).toBe(true);
	});
});

describe("normalizeAuditUrl", () => {
	it("adds https to a bare domain", () => {
		expect(normalizeAuditUrl("example.com").toString()).toBe("https://example.com/");
	});

	it.each(["ftp://example.com", "javascript:alert(1)", "https://user:pass@example.com", "localhost", ""])(
		"rejects %s",
		(input) => {
			expect(() => normalizeAuditUrl(input)).toThrow(UnsafeUrlError);
		},
	);
});

describe("decodeEntities", () => {
	it("decodes numeric and named entities", () => {
		expect(decodeEntities("world&#39;s &amp; L&#x2019;IA &quot;ok&quot;")).toBe('world\'s & L’IA "ok"');
	});
});

describe("page analysis", () => {
	it("counts only text a crawler without JavaScript would read", () => {
		const html =
			"<html><script>var a = 'hidden words here';</script><style>.x{}</style><p>Bonjour tout le monde</p></html>";
		expect(visibleWordCount(html)).toBe(4);
	});

	it("reads JSON-LD types, including @graph", () => {
		const html = `<script type="application/ld+json">{"@graph":[{"@type":"Organization"},{"@type":["Product","Thing"]}]}</script>`;
		expect(jsonLdTypes(html)).toEqual(["Organization", "Product", "Thing"]);
	});

	it("flags a JavaScript-only shell and a noindex page", () => {
		const checks = analyzeHomepage({
			url: "https://example.com/",
			status: 200,
			headers: new Headers({ "x-robots-tag": "noindex" }),
			body: '<html><head><title>App</title></head><body><div id="root"></div></body></html>',
			elapsedMs: 10,
		});
		expect(checks.find((c) => c.id === "server-rendered")?.status).toBe("fail");
		expect(checks.find((c) => c.id === "indexable")?.status).toBe("fail");
		expect(checks.find((c) => c.id === "meta")?.status).toBe("warn");
	});
});

describe("crawler checks and scoring", () => {
	it("fails when answer crawlers are blocked but only warns for training crawlers", () => {
		const robots = parseRobots("User-agent: *\nDisallow: /");
		const checks = crawlerChecks(crawlerAccess(robots));
		expect(checks.find((c) => c.id === "answer-crawlers")?.status).toBe("fail");
		expect(checks.find((c) => c.id === "training-crawlers")?.status).toBe("warn");
	});

	it("lets every crawler in when there is no robots.txt", () => {
		expect(crawlerAccess(null).every((crawler) => crawler.allowed)).toBe(true);
	});

	it("weights checks and grades the score", () => {
		const score = scoreChecks([
			{ id: "reachable", status: "pass", weight: 10, details: {} },
			{ id: "sitemap", status: "warn", weight: 10, details: {} },
			{ id: "https", status: "fail", weight: 10, details: {} },
		]);
		expect(score).toBe(50);
		expect(gradeFor(90)).toBe("A");
		expect(gradeFor(39)).toBe("E");
	});
});
