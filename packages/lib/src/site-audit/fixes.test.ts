import { describe, expect, it } from "vitest";
import type { AuditCheck, SiteAuditResult } from "./audit";
import { generateFixes, siteNameFrom } from "./fixes";

function result(checks: AuditCheck[]): SiteAuditResult {
	return {
		url: "https://acme.ci/",
		finalUrl: "https://www.acme.ci/",
		auditedAt: "2026-11-29T00:00:00.000Z",
		score: 50,
		grade: "D",
		checks,
		crawlers: [],
	};
}

const c = (id: AuditCheck["id"], status: AuditCheck["status"], details: AuditCheck["details"] = {}): AuditCheck => ({
	id,
	status,
	weight: 1,
	details,
});

describe("siteNameFrom", () => {
	it("keeps the brand part of a title", () => {
		expect(siteNameFrom("Acme | Meilleurs gadgets à Abidjan", "https://acme.ci")).toBe("Acme");
	});

	it("falls back to the host", () => {
		expect(siteNameFrom("", "https://www.acme.ci")).toBe("acme.ci");
	});
});

describe("generateFixes", () => {
	it("allows the blocked answer crawlers and adds a sitemap line", () => {
		const fixes = generateFixes(
			result([
				c("answer-crawlers", "fail", { blocked: ["OAI-SearchBot", "PerplexityBot"] }),
				c("robots-txt", "pass"),
				c("sitemap", "fail", { url: "" }),
				c("llms-txt", "pass"),
				c("structured-data", "pass"),
			]),
		);
		expect(fixes).toHaveLength(1);
		expect(fixes[0]?.content).toContain("User-agent: OAI-SearchBot\nUser-agent: PerplexityBot\nAllow: /");
		expect(fixes[0]?.content).toContain("Sitemap: https://www.acme.ci/sitemap.xml");
	});

	it("drafts llms.txt and Organization JSON-LD from the page's title and description", () => {
		const fixes = generateFixes(
			result([
				c("answer-crawlers", "pass", { blocked: [] }),
				c("robots-txt", "pass"),
				c("sitemap", "pass", { url: "https://www.acme.ci/sitemap.xml" }),
				c("llms-txt", "warn"),
				c("structured-data", "fail", { types: [] }),
				c("meta", "pass", { title: "Acme | Gadgets", description: "Gadgets livrés à Abidjan.", lang: "fr" }),
			]),
		);
		expect(fixes.map((fix) => fix.kind)).toEqual(["llms-txt", "json-ld"]);
		expect(fixes[0]?.content).toContain("# Acme\n\n> Gadgets livrés à Abidjan.");
		const json = fixes[1]?.content.replace(/<\/?script[^>]*>/g, "") ?? "";
		expect(JSON.parse(json)).toMatchObject({ "@type": "Organization", name: "Acme", url: "https://www.acme.ci/" });
	});

	it("returns nothing for a site that passes everything", () => {
		expect(
			generateFixes(
				result([
					c("answer-crawlers", "pass", { blocked: [] }),
					c("robots-txt", "pass"),
					c("sitemap", "pass", { url: "x" }),
					c("llms-txt", "pass"),
					c("structured-data", "pass"),
				]),
			),
		).toEqual([]);
	});
});
