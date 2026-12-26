import { readdirSync } from "node:fs";
import { join } from "node:path";
import { BRAND } from "@workspace/config/brand";
import { planPrice } from "@workspace/config/currency";
import { PLAN_KEYS, PLANS } from "@workspace/config/plans";
import type { Locale } from "@workspace/i18n";
import { runWithLocale } from "@workspace/i18n/server";
import { describe, expect, it, vi } from "vitest";
import { decideHost, hostsFromEnv, requestLocale } from "@/lib/site-routing";
import { CITIES, GLOSSARY, INDUSTRIES } from "../content";
import { allPages, appRobots, llmsFullTxt, llmsTxt, sitemapEntries, siteRobots, siteSitemap } from "../feeds";
import { GUIDE_UPDATED } from "../guide";
import {
	aboutHead,
	aiCheckHead,
	auditHead,
	featuresHead,
	fitDescription,
	fitTitle,
	glossaryHead,
	guideHead,
	homeHead,
	howItWorksHead,
	industriesHead,
	industryHead,
	locationHead,
	locationsHead,
	pricingHead,
	servicesHead,
	termHead,
} from "../heads";
import { cardPath, sectionLabel } from "../og-card";
import {
	caseStudyPath,
	industryPath,
	isMarketingPath,
	type Localized,
	localeOfPath,
	locationPath,
	PAGES,
	SITE_URL,
	termPath,
} from "../paths";
import { barometerHead, caseStudiesHead, methodologyHead } from "../proof-heads";
import { canonicalMarketingPath, isAppPath } from "../routing";
import { articleLd, jsonLdScript, marketingHead } from "../seo";
import { HOW_FAQ, HOW_STEPS, SERVICE_PILLARS, SERVICE_PROCESS, SERVICES_FAQ } from "../services-content";
import { STATIC_META, stripHydration, withSiteScript } from "../static-html";
import { atomFeed, rssFeed } from "../syndication";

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
		expect(graph["@graph"].map((node: { "@type": string }) => node["@type"])).toEqual([
			"Organization",
			"WebSite",
			"WebPage",
		]);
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

type Head = ReturnType<typeof marketingHead>;
type Node = Record<string, unknown> & { "@type": string };

const graphOf = (head: Head): Node[] => JSON.parse(head.scripts[0].children)["@graph"];
const metaOf = (head: Head, key: string) =>
	head.meta.find((meta) => ("property" in meta && meta.property === key) || ("name" in meta && meta.name === key));

/** Every page's head, built as its route builds it, in both languages. */
function everyHead(): Array<{ locale: Locale; path: string; head: Head }> {
	const builders: Array<[Localized, () => Head]> = [
		[PAGES.home, homeHead],
		[PAGES.features, featuresHead],
		[PAGES.pricing, pricingHead],
		[PAGES.guide, guideHead],
		[PAGES.industries, industriesHead],
		[PAGES.locations, locationsHead],
		[PAGES.glossary, glossaryHead],
		[PAGES.about, aboutHead],
		[PAGES.howItWorks, howItWorksHead],
		[PAGES.services, servicesHead],
		[PAGES.audit, auditHead],
		[PAGES.aiCheck, aiCheckHead],
		[PAGES.methodology, methodologyHead],
		[PAGES.caseStudies, caseStudiesHead],
		[PAGES.barometer, barometerHead],
		...INDUSTRIES.map((industry): [Localized, () => Head] => [
			industryPath(industry.slug),
			() => industryHead(industry),
		]),
		...CITIES.map((city): [Localized, () => Head] => [locationPath(city.slug), () => locationHead(city)]),
		...GLOSSARY.map((term): [Localized, () => Head] => [termPath(term.slug), () => termHead(term)]),
	];
	return builders.flatMap(([path, build]) =>
		(["fr", "en"] as const).map((locale) => ({ locale, path: path[locale], head: runWithLocale(locale, build) })),
	);
}

describe("technical SEO of every page", () => {
	const heads = everyHead();

	it("covers pages of the sitemap", () => {
		const sitemapPaths = new Set(allPages().flatMap((pair) => [pair.fr, pair.en]));
		for (const entry of heads) expect(sitemapPaths.has(entry.path), entry.path).toBe(true);
	});

	it("gives each page a title and a description that fit search results, unique across the site", () => {
		const titles = heads.map(({ head }) => (head.meta[0] as { title: string }).title);
		const descriptions = heads.map(({ head }) => String(metaOf(head, "description")?.content));
		for (const title of titles) expect(title.length, title).toBeGreaterThanOrEqual(20);
		for (const title of titles) expect(title.length, title).toBeLessThanOrEqual(65);
		for (const text of descriptions) expect(text.length, text).toBeGreaterThanOrEqual(70);
		for (const text of descriptions) expect(text.length, text).toBeLessThanOrEqual(165);
		expect(new Set(titles).size).toBe(titles.length);
		expect(new Set(descriptions).size).toBe(descriptions.length);
	});

	it("names itself as canonical and pairs both languages, x-default on the French page", () => {
		const byUrl = new Map(heads.map((entry) => [`${SITE_URL}${entry.path === "/" ? "" : entry.path}`, entry.head]));
		for (const [url, head] of byUrl) {
			expect(head.links.filter((link) => link.rel === "canonical")).toEqual([{ rel: "canonical", href: url }]);
			const alternates = head.links.filter((link) => link.rel === "alternate" && "hrefLang" in link);
			expect(alternates.map((link) => link.hrefLang)).toEqual(["fr", "en", "x-default"]);
			expect(alternates.some((link) => link.href === url)).toBe(true);
			expect(alternates[2].href).toBe(alternates[0].href);
			for (const alternate of alternates) {
				const other = byUrl.get(alternate.href);
				expect(other, `${alternate.href} from ${url}`).toBeDefined();
				expect(other?.links.some((link) => link.rel === "alternate" && link.href === url)).toBe(true);
			}
			expect(metaOf(head, "og:url")?.content).toBe(url);
		}
	});

	it("shares an image drawn for the page, with complete Open Graph and Twitter tags", () => {
		for (const { head, path } of heads) {
			const image = String(metaOf(head, "og:image")?.content);
			expect(image.startsWith(`${SITE_URL}/og${path === "/" ? "/index" : path}.png?`)).toBe(true);
			// The URL names the page and nothing else: no text anyone could swap for their own.
			expect([...new URL(image).searchParams.keys()]).toEqual(["v"]);
			expect(metaOf(head, "twitter:image")?.content).toBe(image);
			for (const key of ["og:site_name", "og:image:width", "og:image:alt", "og:locale", "twitter:card"]) {
				expect(metaOf(head, key), key).toBeDefined();
			}
			expect(String(metaOf(head, "robots")?.content)).not.toContain("noindex");
			expect(String(metaOf(head, "og:logo")?.content), "the site's own host, not the app's").toBe(
				`${SITE_URL}/icons/mentazia-icon-512.png`,
			);
		}
	});

	it("serves every page without React, forms and calculators included: they work with the site script", () => {
		for (const { head, path } of heads) {
			expect(
				head.meta.some((meta) => "name" in meta && meta.name === STATIC_META.name),
				path,
			).toBe(true);
		}
	});

	it("describes the publisher, the site and the product with real prices", () => {
		const graph = graphOf(runWithLocale("fr", homeHead));
		const organization = graph.find((node) => node["@type"] === "Organization");
		expect(organization).toMatchObject({ legalName: BRAND.legalEntity, url: SITE_URL });
		expect(organization).not.toHaveProperty("sameAs");
		const software = graph.find((node) => node["@type"] === "SoftwareApplication") as unknown as {
			offers: { lowPrice: number; offers: Array<{ name: string; price: number; priceCurrency: string }> };
		};
		// The currency a crawler sees on the page, which renders without the site script: euros in French.
		expect(software.offers.offers).toEqual(
			PLAN_KEYS.map((key) =>
				expect.objectContaining({ name: PLANS[key].name, price: planPrice(key, "eur").monthly, priceCurrency: "EUR" }),
			),
		);
		expect(software.offers.lowPrice).toBe(Math.min(...PLAN_KEYS.map((key) => planPrice(key, "eur").monthly)));
		const english = graphOf(runWithLocale("en", homeHead)).find(
			(node) => node["@type"] === "SoftwareApplication",
		) as unknown as {
			offers: { priceCurrency: string; offers: Array<{ price: number; priceCurrency: string }> };
		};
		expect(english.offers.priceCurrency).toBe("USD");
		expect(english.offers.offers[0]).toMatchObject({ price: PLANS.starter.monthlyPriceUsd, priceCurrency: "USD" });
		expect(graph.find((node) => node["@type"] === "WebSite")).toMatchObject({ "@id": `${SITE_URL}/#website` });
	});

	it("lists the organization's profiles only when the operator configures them", () => {
		vi.stubEnv("BRAND_SAME_AS", "https://www.linkedin.com/company/mentazia, http://insecure.example");
		try {
			const organization = graphOf(runWithLocale("fr", aboutHead)).find((node) => node["@type"] === "Organization");
			expect(organization?.sameAs).toEqual(["https://www.linkedin.com/company/mentazia"]);
			expect(organization).not.toHaveProperty("address");
			expect(organization).not.toHaveProperty("foundingDate");
			expect(organization?.logo).toMatchObject({ url: `${SITE_URL}/icons/mentazia-icon-512.png` });
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it("declares a FAQ only where the page shows one, a term set for the glossary and an article for the guide", () => {
		const withFaq = new Set<string>(
			[PAGES.home, PAGES.pricing, PAGES.guide, PAGES.howItWorks, PAGES.services, PAGES.audit].flatMap((page) => [
				page.fr,
				page.en,
			]),
		);
		for (const { head, path } of heads) {
			expect(
				graphOf(head).some((node) => node["@type"] === "FAQPage"),
				path,
			).toBe(withFaq.has(path));
		}
		const glossary = graphOf(runWithLocale("en", glossaryHead)).find((node) => node["@type"] === "DefinedTermSet");
		expect(glossary?.hasDefinedTerm).toHaveLength(GLOSSARY.length);
		const term = graphOf(runWithLocale("fr", () => termHead(GLOSSARY[0]))).find(
			(node) => node["@type"] === "DefinedTerm",
		);
		expect(term).toMatchObject({ name: GLOSSARY[0].term.fr, description: GLOSSARY[0].definition.fr });
		const article = graphOf(runWithLocale("fr", guideHead)).find((node) => node["@type"] === "Article");
		expect(article).toMatchObject({ datePublished: GUIDE_UPDATED, publisher: { "@id": `${SITE_URL}/#organization` } });
	});

	it("puts breadcrumbs in the structured data only on pages that show them, with absolute links", () => {
		for (const page of [PAGES.home, PAGES.features, PAGES.pricing, PAGES.audit, PAGES.aiCheck]) {
			const head = runWithLocale("fr", () => heads.find((entry) => entry.path === page.fr)?.head as Head);
			expect(graphOf(head).some((node) => node["@type"] === "BreadcrumbList")).toBe(false);
		}
		const crumbs = graphOf(runWithLocale("en", () => industryHead(INDUSTRIES[0]))).find(
			(node) => node["@type"] === "BreadcrumbList",
		) as unknown as { itemListElement: Array<{ position: number; item: string }> };
		expect(crumbs.itemListElement.map((item) => item.position)).toEqual([1, 2, 3]);
		for (const item of crumbs.itemListElement) expect(item.item.startsWith(SITE_URL)).toBe(true);
	});

	it("builds articles for future resources with their real author and dates", () => {
		const credited = articleLd({
			path: "/ressources/exemple",
			headline: "Titre",
			description: "Résumé",
			locale: "fr",
			datePublished: "2026-12-01",
			author: { name: "Auteur Réel" },
		});
		expect(credited).toMatchObject({
			"@type": "Article",
			dateModified: "2026-12-01",
			author: { "@type": "Person", name: "Auteur Réel" },
			mainEntityOfPage: { "@id": `${SITE_URL}/ressources/exemple#webpage` },
		});
		expect(
			articleLd({
				path: "/x",
				headline: "T",
				description: "D",
				locale: "en",
				datePublished: "2026-12-01",
			}),
		).toMatchObject({
			author: { "@type": "Organization" },
		});
	});

	it("fits generated titles and descriptions without cutting a word", () => {
		expect(fitTitle(["A very long candidate title that can never fit within sixty-five characters", "Short one"])).toBe(
			"Short one · Mentazia",
		);
		const cut = fitDescription(`${"mot ".repeat(60)}fin`);
		expect(cut.length).toBeLessThanOrEqual(160);
		expect(cut.endsWith("mot…")).toBe(true);
	});
});

describe("sitemap and robots", () => {
	const sitemap = siteSitemap([{ path: caseStudyPath("exemple"), updated: "2026-12-10" }]);
	const urls = [...sitemap.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((match) => match[1]);

	it("dates every page and pairs every page with its other language, both listed", () => {
		const locs = new Set(urls.map((url) => url.match(/<loc>([^<]+)<\/loc>/)?.[1]));
		for (const url of urls) {
			expect(url).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
			const alternates = [...url.matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)];
			expect(alternates.map((match) => match[1])).toEqual(["fr", "en", "x-default"]);
			for (const [, , href] of alternates) expect(locs.has(href)).toBe(true);
		}
		expect(locs.has(`${SITE_URL}/etudes-de-cas/exemple`)).toBe(true);
		expect(sitemap).toContain("<lastmod>2026-12-10</lastmod>");
		expect(sitemapEntries().every((entry) => entry.updated <= new Date().toISOString().slice(0, 10))).toBe(true);
	});

	it("keeps private areas closed on the site and the whole app closed but its public pages", () => {
		const robots = siteRobots(SITE_URL);
		for (const path of ["/app/", "/admin/", "/api/", "/auth/", "/partage/", "/pitch/", "/_serverFn/"]) {
			expect(robots).toContain(`Disallow: ${path}\n`);
		}
		expect(robots).not.toMatch(/Disallow: \/\n/);
		const app = appRobots(SITE_URL, "https://app.mentazia.com");
		expect(app).toContain("Allow: /legal/");
		expect(app).toMatch(/Disallow: \/\n/);
	});
});

describe("addresses and status codes", () => {
	it("sends variants of a page to its one address with a permanent redirect", () => {
		expect(at("https://www.mentazia.com/tarifs/").redirect).toEqual({
			location: "https://www.mentazia.com/tarifs",
			status: 301,
		});
		expect(at("https://www.mentazia.com/En/Pricing?x=1").redirect).toEqual({
			location: "https://www.mentazia.com/en/pricing?x=1",
			status: 301,
		});
		expect(at("https://www.mentazia.com/")).toEqual({ onSite: true });
		expect(canonicalMarketingPath("/tarifs")).toBeNull();
		expect(canonicalMarketingPath("/Auth/Login")).toBeNull();
	});

	it("leaves percent escapes as they are, so an encoded address is not redirected for its hex digits", () => {
		expect(canonicalMarketingPath("/villes/caf%C3%A9")).toBeNull();
		expect(canonicalMarketingPath("/VILLES/caf%C3%A9")).toBe("/villes/caf%C3%A9");
	});

	it("answers a missing page of the site itself, with a 404, instead of sending it to the app", () => {
		expect(at("https://www.mentazia.com/page-inconnue")).toEqual({ onSite: true });
		expect(at("https://www.mentazia.com/og/tarifs.png")).toEqual({ onSite: true });
		expect(at("https://www.mentazia.com/auth/login").redirect?.status).toBe(302);
	});

	it("knows every top-level route as either a page of the site or a part of the app", () => {
		const routes = readdirSync(join(__dirname, "../../routes"))
			.map((name) => name.replace(/\.tsx?$/, "").replace(/\[\.\]/g, "."))
			.filter((name) => !name.startsWith("_") && name !== "en" && name !== "index");
		const handledElsewhere = new Set([
			"robots.txt",
			"sitemap.xml",
			"llms.txt",
			"llms-full.txt",
			".well-known",
			"brand-facts.json",
			"ressources.rss.xml",
		]);
		for (const path of ["/brand-facts.json", "/ressources/rss.xml", "/og/tarifs.png"]) {
			expect(at(`https://www.mentazia.com${path}`), path).toEqual({ onSite: true });
		}
		for (const name of routes) {
			if (handledElsewhere.has(name)) continue;
			const path = `/${name.replace(/\.(index|\$\w+)$/, "")}`;
			expect(isMarketingPath(path) || isAppPath(path), path).toBe(true);
		}
		for (const name of readdirSync(join(__dirname, "../../routes/_authed")).map((n) => n.replace(/\.tsx?$/, ""))) {
			expect(isAppPath(`/${name.replace(/\.(index|\$\w+)$/, "")}`), name).toBe(true);
		}
	});
});

describe("delivery of content pages", () => {
	const staticTag = `<meta name="${STATIC_META.name}" content="${STATIC_META.content}" nonce="abc"/>`;
	const html = `<html><head>${staticTag}<link rel="modulepreload" href="/assets/a.js"/><link rel="stylesheet" href="/a.css"/><script type="application/ld+json">{"a":1}</script><script defer src="/api/plausible/js/script" data-domain="x"></script></head><body><h1>T</h1><script>self.$_TSR={}</script><script type="module" async src="/assets/index.js"></script></body></html>`;

	it("drops the app runtime and keeps structured data, analytics by URL and the language choice", () => {
		const out = withSiteScript(stripHydration(html) ?? "");
		expect(out).not.toContain("modulepreload");
		expect(out).not.toContain('type="module"');
		expect(out).not.toContain("$_TSR");
		expect(out).not.toContain(STATIC_META.name);
		expect(out).toContain('<script type="application/ld+json">{"a":1}</script>');
		expect(out).toContain("/api/plausible/js/script");
		expect(out).toContain('<link rel="stylesheet" href="/a.css"/>');
		expect(out).toContain("mentazia_locale");
	});

	it("leaves pages that keep JavaScript untouched", () => {
		expect(stripHydration(html.replace(staticTag, ""))).toBeNull();
	});
});

describe("share images and feeds", () => {
	it("draws a card only for a page of the site", () => {
		expect(cardPath("index.png")).toBe("/");
		expect(cardPath("en/pricing.png")).toBe("/en/pricing");
		expect(cardPath("secteurs/banques.png")).toBe("/secteurs/banques");
		expect(cardPath("app/secret.png")).toBeNull();
		expect(cardPath("tarifs.jpg")).toBeNull();
		expect(sectionLabel("/secteurs/banques")).toBe("Secteurs");
		expect(sectionLabel("/en/glossary/geo")).toBe("Glossary");
	});

	it("writes RSS and Atom feeds, newest first and escaped", () => {
		const input = {
			title: "Ressources <GEO>",
			description: "Articles & guides",
			locale: "fr" as const,
			path: "/ressources",
			feedPath: "/ressources/rss.xml",
			items: [
				{ title: "Ancien", path: "/ressources/a", summary: "A & B", published: "2026-11-01" },
				{ title: "Récent", path: "/ressources/b", summary: "C", published: "2026-12-01", author: "Auteur" },
			],
		};
		const rss = rssFeed(input);
		expect(rss).toContain("<title>Ressources &lt;GEO&gt;</title>");
		expect(rss.indexOf("Récent")).toBeLessThan(rss.indexOf("Ancien"));
		expect(rss).toContain(`<guid isPermaLink="true">${SITE_URL}/ressources/b</guid>`);
		expect(rss).toContain("<description>A &amp; B</description>");
		const atom = atomFeed(input);
		expect(atom).toContain('<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="fr">');
		expect(atom).toContain("<updated>2026-12-01T00:00:00.000Z</updated>");
		expect(atom).toContain("<author><name>Auteur</name></author>");
	});
});
