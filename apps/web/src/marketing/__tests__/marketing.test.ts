import { runWithLocale } from "@workspace/i18n/server";
import { describe, expect, it } from "vitest";
import { decideHost, hostsFromEnv, requestLocale } from "@/lib/site-routing";
import { CITIES, GLOSSARY, INDUSTRIES } from "../content";
import { allPages, appRobots, llmsFullTxt, llmsTxt, siteRobots, siteSitemap } from "../feeds";
import { howItWorksHead, servicesHead } from "../heads";
import { isMarketingPath, localeOfPath, PAGES } from "../paths";
import { jsonLdScript, marketingHead } from "../seo";
import { HOW_FAQ, HOW_STEPS, SERVICE_PILLARS, SERVICE_PROCESS, SERVICES_FAQ } from "../services-content";

const hosts = hostsFromEnv({ PUBLIC_SITE_URL: "https://www.mentazia.com", APP_URL: "https://app.mentazia.com" });
const at = (url: string) => decideHost(new URL(url), hosts);

describe("paths", () => {
	it("knows marketing pages in both languages", () => {
		for (const page of Object.values(PAGES)) {
			expect(isMarketingPath(page.fr)).toBe(true);
			expect(isMarketingPath(page.en)).toBe(true);
		}
		expect(isMarketingPath("/secteurs/banques")).toBe(true);
		expect(isMarketingPath("/tarifs/")).toBe(true);
		for (const path of ["/app", "/auth/login", "/badge/abc", "/legal/terms", "/api/health", "/admin"]) {
			expect(isMarketingPath(path)).toBe(false);
		}
	});

	it("reads the language from the URL", () => {
		expect(localeOfPath("/en")).toBe("en");
		expect(localeOfPath("/en/pricing")).toBe("en");
		expect(localeOfPath("/tarifs")).toBe("fr");
		expect(localeOfPath("/enterprise")).toBe("fr");
	});
});

describe("host routing", () => {
	it("is off without a separate public site", () => {
		expect(hostsFromEnv({ APP_URL: "http://localhost:3000" })).toBeNull();
		expect(hostsFromEnv({ PUBLIC_SITE_URL: "https://a.com", APP_URL: "https://a.com" })).toBeNull();
		expect(decideHost(new URL("http://localhost:3000/tarifs"), null)).toEqual({ onSite: false });
	});

	it("keeps marketing pages on www and the app on app", () => {
		expect(at("https://www.mentazia.com/")).toEqual({ onSite: true });
		expect(at("https://www.mentazia.com/en/pricing")).toEqual({ onSite: true });
		expect(at("https://www.mentazia.com/_serverFn/abc")).toEqual({ onSite: true });
		expect(at("https://www.mentazia.com/app/org/x?y=1").redirect).toEqual({
			location: "https://app.mentazia.com/app/org/x?y=1",
			status: 302,
		});
		expect(at("https://app.mentazia.com/tarifs?utm_source=x").redirect).toEqual({
			location: "https://www.mentazia.com/tarifs?utm_source=x",
			status: 301,
		});
		expect(at("https://app.mentazia.com/")).toEqual({ onSite: false });
		expect(at("https://app.mentazia.com/badge/abc")).toEqual({ onSite: false });
		expect(at("https://app.mentazia.com/robots.txt")).toEqual({ onSite: false });
	});

	it("sends the bare domain to www", () => {
		expect(at("https://mentazia.com/geo").redirect).toEqual({ location: "https://www.mentazia.com/geo", status: 301 });
	});

	it("takes the language from the page, and server functions from the page that called them", () => {
		const req = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers });
		expect(requestLocale(req("https://www.mentazia.com/en/geo", { cookie: "mentazia_locale=fr" }), true)).toBe("en");
		expect(requestLocale(req("https://www.mentazia.com/geo", { cookie: "mentazia_locale=en" }), true)).toBe("fr");
		expect(
			requestLocale(
				req("https://www.mentazia.com/_serverFn/x", { referer: "https://www.mentazia.com/en/audit" }),
				true,
			),
		).toBe("en");
		expect(requestLocale(req("https://app.mentazia.com/", { cookie: "mentazia_locale=en" }), false)).toBe("en");
		expect(requestLocale(req("https://app.mentazia.com/app", { "accept-language": "en-US" }), false)).toBe("en");
	});
});

describe("content", () => {
	it("has unique slugs, both languages, and valid cross-references", () => {
		const unique = (values: string[]) => new Set(values).size === values.length;
		expect(unique(INDUSTRIES.flatMap((i) => [i.slug.fr]))).toBe(true);
		expect(unique(INDUSTRIES.map((i) => i.slug.en))).toBe(true);
		expect(unique(GLOSSARY.map((t) => t.slug.fr))).toBe(true);
		expect(unique(GLOSSARY.map((t) => t.slug.en))).toBe(true);
		expect(unique(CITIES.map((c) => c.slug))).toBe(true);
		for (const term of GLOSSARY) {
			for (const slug of term.related) expect(GLOSSARY.some((t) => t.slug.fr === slug)).toBe(true);
			expect(term.definition.fr.length).toBeGreaterThan(60);
			expect(term.definition.en.length).toBeGreaterThan(60);
		}
		for (const city of CITIES) {
			for (const slug of city.focus) expect(INDUSTRIES.some((i) => i.slug.fr === slug)).toBe(true);
		}
		for (const pair of allPages()) {
			expect(pair.fr).toMatch(/^\/[a-z0-9/-]*$/);
			expect(pair.en).toMatch(/^\/en(\/[a-z0-9-]+)*$/);
		}
	});
});

describe("feeds", () => {
	it("opens the site to every AI crawler and keeps private areas closed", () => {
		const robots = siteRobots("https://www.mentazia.com");
		for (const agent of ["GPTBot", "OAI-SearchBot", "ClaudeBot", "PerplexityBot", "Google-Extended"]) {
			expect(robots).toContain(`User-agent: ${agent}`);
		}
		expect(robots).toContain("Allow: /\n");
		expect(robots).toContain("Disallow: /app/");
		expect(robots).toContain("Sitemap: https://www.mentazia.com/sitemap.xml");
		expect(appRobots("https://www.mentazia.com", "https://app.mentazia.com")).toContain("Disallow: /\n");
	});

	it("lists every page in both languages with hreflang pairs", () => {
		const sitemap = siteSitemap();
		const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
		expect(locs).toHaveLength(allPages().length * 2);
		expect(new Set(locs).size).toBe(locs.length);
		expect(locs).toContain("https://www.mentazia.com");
		expect(locs).toContain("https://www.mentazia.com/en/industries/banks");
		expect(sitemap).toContain('hreflang="x-default"');
	});

	it("follows the llms.txt format", () => {
		const llms = llmsTxt();
		expect(llms.startsWith("# Mentazia\n\n> ")).toBe(true);
		expect(llms).toMatch(/\n## Free tools\n/);
		expect(llms).toMatch(/\n## Optional\n/);
		for (const line of llms.split("\n").filter((l) => l.startsWith("- ["))) {
			expect(line).toMatch(/^- \[[^\]]+\]\(https?:\/\/[^)]+\)(: .+)?$/);
		}
		const full = llmsFullTxt();
		expect(full).toContain("## English");
		expect(full).toContain("## Français");
		expect(full).toContain("$29/month");
	});

	it("lists white-label reports on every plan that has the agency tools", () => {
		const lines = llmsFullTxt()
			.split("\n")
			.filter((line) => /^- (Starter|Basic|Pro|Business|Agency):/.test(line));
		const withWhiteLabel = lines
			.filter((line) => line.includes("white-label reports"))
			.map((line) => line.slice(2, line.indexOf(":")));
		expect([...new Set(withWhiteLabel)]).toEqual(["Pro", "Business", "Agency"]);
	});
});

describe("seo", () => {
	it("gives each language its own canonical and pairs them", () => {
		const head = runWithLocale("en", () =>
			marketingHead({ path: PAGES.pricing, title: { fr: "T", en: "Pricing" }, description: { fr: "d", en: "desc" } }),
		);
		expect(head.links).toContainEqual({ rel: "canonical", href: "https://www.mentazia.com/en/pricing" });
		expect(head.links).toContainEqual({ rel: "alternate", hrefLang: "fr", href: "https://www.mentazia.com/tarifs" });
		expect(head.links).toContainEqual({
			rel: "alternate",
			hrefLang: "x-default",
			href: "https://www.mentazia.com/tarifs",
		});
		const graph = JSON.parse(head.scripts[0].children);
		expect(graph["@graph"].map((node: { "@type": string }) => node["@type"])).toEqual(["Organization", "WebSite"]);
	});

	it("cannot be broken out of its script tag", () => {
		expect(jsonLdScript({ x: "</script><script>alert(1)</script>" }).children).not.toContain("</script>");
	});
});

describe("how it works and GEO services", () => {
	it("are public pages in both languages, in the sitemap and llms.txt", () => {
		for (const page of [PAGES.howItWorks, PAGES.services]) {
			expect(isMarketingPath(page.fr) && isMarketingPath(page.en)).toBe(true);
			expect(siteSitemap()).toContain(`https://www.mentazia.com${page.en}`);
			expect(llmsTxt()).toContain(`https://www.mentazia.com${page.en}`);
		}
		expect(llmsFullTxt()).toContain("GEO services: FAQ");
	});

	it("have every text in both languages", () => {
		const texts = [
			...HOW_STEPS.flatMap((step) => [step.title, step.when, step.summary, ...step.mentazia, ...step.you]),
			...[...HOW_FAQ, ...SERVICES_FAQ].flatMap((faq) => [faq.q, faq.a]),
			...SERVICE_PILLARS.flatMap((pillar) => [pillar.title, pillar.text, ...pillar.points]),
			...SERVICE_PROCESS.flatMap((step) => [step.title, step.text]),
		];
		for (const text of texts) {
			expect(text.fr.length).toBeGreaterThan(2);
			expect(text.en.length).toBeGreaterThan(2);
		}
	});

	it("describe themselves to search engines and AI", () => {
		const how = runWithLocale("fr", () => howItWorksHead());
		const howGraph = JSON.parse(how.scripts[0].children)["@graph"];
		const howTo = howGraph.find((node: { "@type": string }) => node["@type"] === "HowTo");
		expect(howTo.step).toHaveLength(HOW_STEPS.length);
		expect(howGraph.map((node: { "@type": string }) => node["@type"])).toContain("FAQPage");

		const services = runWithLocale("en", () => servicesHead());
		const graph = JSON.parse(services.scripts[0].children)["@graph"];
		const service = graph.find((node: { "@type": string }) => node["@type"] === "Service");
		expect(service.hasOfferCatalog.itemListElement).toHaveLength(3);
		expect(service.url).toBe("https://www.mentazia.com/en/geo-services");
	});
});
