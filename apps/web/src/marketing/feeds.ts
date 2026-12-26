/**
 * robots.txt, sitemap.xml, llms.txt and llms-full.txt, generated from the same
 * data as the pages so they can never drift apart. Pure functions; the routes
 * only pick which variant a host gets.
 */

import { BRAND } from "@workspace/config/brand";
import { SERVICE_OFFERS } from "@workspace/config/geo-services";
import { legalPagePath } from "@workspace/config/legal";
import { AGENCY_TOOLS_PLANS, PLAN_KEYS, PLANS } from "@workspace/config/plans";
import { LOCALES } from "@workspace/i18n";
import { AI_CRAWLERS } from "@workspace/lib/site-audit/crawlers";
import { LEGAL_CONTENT } from "@/lib/legal-content";
import { acquisitionPages } from "./acquisition/pages";
import { CITIES, FEATURES, GLOSSARY, HOME_FAQ, INDUSTRIES } from "./content";
import { ENGINES_SENTENCE } from "./engines";
import { GUIDE_FAQ, GUIDE_INTRO, GUIDE_SECTIONS, GUIDE_TITLE, GUIDE_UPDATED } from "./guide";
import {
	APP_URL,
	absolute,
	industryPath,
	type Localized,
	locationPath,
	PAGES,
	type PageKey,
	resourcePath,
	termPath,
} from "./paths";
import { PRICING_FAQ } from "./pricing-faq";
import { ARTICLES } from "./resources/articles";
import {
	HOW_FAQ,
	HOW_INTRO,
	HOW_STEPS,
	HOW_TITLE,
	SERVICES_FAQ,
	SERVICES_INTRO,
	SERVICES_TITLE,
} from "./services-content";

/** Bumped when the site's content changes; the lastmod of a page with no date of its own. */
export const SITE_UPDATED = GUIDE_UPDATED;

/**
 * When each page's content last changed in substance (text, prices, data), as the
 * sitemap's lastmod. Bump the date of a page when its content changes.
 */
export const PAGE_UPDATED: Partial<Record<PageKey, string>> = {
	home: "2026-12-13",
	features: "2026-12-13",
	pricing: "2026-12-13",
	guide: GUIDE_UPDATED,
	industries: "2026-12-13",
	locations: "2026-12-13",
	glossary: "2026-12-13",
	about: "2026-11-29",
	howItWorks: "2026-12-02",
	services: "2026-12-02",
	audit: "2026-12-13",
	aiCheck: "2026-11-29",
	methodology: "2026-12-13",
	caseStudies: "2026-12-13",
	barometer: "2026-12-13",
	press: "2026-12-14",
	compare: "2026-12-14",
	countries: "2026-12-14",
	useCases: "2026-12-14",
	resources: ARTICLES.map((article) => article.updated)
		.sort()
		.at(-1),
};

/** Comparisons, countries and use cases: their data and text were last revised together. */
const ACQUISITION_UPDATED = "2026-12-14";

export interface SitemapEntry {
	path: Localized;
	/** YYYY-MM-DD of the last change in substance. */
	updated: string;
}

/** Every marketing page, as its French/English pair. */
export function allPages(): Localized[] {
	return sitemapEntries().map((entry) => entry.path);
}

export function sitemapEntries(): SitemapEntry[] {
	const pages = Object.entries(PAGES) as Array<[PageKey, Localized]>;
	// Pages under a section share its date: their text lives with it.
	const section = (key: PageKey) => PAGE_UPDATED[key] ?? SITE_UPDATED;
	return [
		...pages.map(([key, path]) => ({ path, updated: section(key) })),
		...INDUSTRIES.map((industry) => ({ path: industryPath(industry.slug), updated: section("industries") })),
		...CITIES.map((city) => ({ path: locationPath(city.slug), updated: section("locations") })),
		...GLOSSARY.map((term) => ({ path: termPath(term.slug), updated: section("glossary") })),
		...acquisitionPages().map((path) => ({ path, updated: ACQUISITION_UPDATED })),
		...ARTICLES.map((article) => ({ path: resourcePath(article.slug), updated: article.updated })),
	];
}

const PRIVATE_PATHS = [
	"/app/",
	"/admin/",
	"/api/",
	"/auth/",
	"/reports/",
	"/_serverFn/",
	"/unsubscribe",
	"/partage/",
	"/pitch/",
	"/choose-plan",
	"/change-password",
];

/** The public site: every crawler, AI ones named explicitly, may read every public page. */
export function siteRobots(siteUrl: string): string {
	const agents = ["*", ...AI_CRAWLERS.map((crawler) => crawler.userAgent)];
	return [
		`# ${BRAND.name} welcomes search engines and AI assistants.`,
		"# AI crawlers are named so it is explicit that they may read and cite this site.",
		...agents.map((agent) => `User-agent: ${agent}`),
		"Allow: /",
		...PRIVATE_PATHS.map((path) => `Disallow: ${path}`),
		"",
		`Sitemap: ${siteUrl}/sitemap.xml`,
		`# Summary for language models: ${siteUrl}/llms.txt`,
		"",
	].join("\n");
}

/** The app's host: only the public legal and badge pages are for crawlers; everything else is private. */
export function appRobots(siteUrl: string, appUrl: string): string {
	return [
		"User-agent: *",
		"Allow: /legal/",
		"Allow: /badge/",
		"Allow: /api/badge/",
		"Disallow: /",
		"",
		`Sitemap: ${appUrl}/sitemap.xml`,
		`Sitemap: ${siteUrl}/sitemap.xml`,
		"",
	].join("\n");
}

const xml = (value: string) =>
	value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** Alternates are site paths, or full addresses on another host (the app's legal pages). */
function urlEntry(loc: string, alternates: Localized | null, priority: string, updated: string): string {
	const href = (target: string) =>
		xml(target.startsWith("https://") || target.startsWith("http://") ? target : absolute(target));
	const links = alternates
		? [
				`<xhtml:link rel="alternate" hreflang="fr" href="${href(alternates.fr)}"/>`,
				`<xhtml:link rel="alternate" hreflang="en" href="${href(alternates.en)}"/>`,
				`<xhtml:link rel="alternate" hreflang="x-default" href="${href(alternates.fr)}"/>`,
			].join("")
		: "";
	return `<url><loc>${xml(loc)}</loc><lastmod>${updated}</lastmod><priority>${priority}</priority>${links}</url>`;
}

function priorityOf(path: string): string {
	if (path === "/" || path === "/en") return "1.0";
	if (
		[PAGES.aiCheck, PAGES.audit, PAGES.pricing, PAGES.features, PAGES.guide, PAGES.howItWorks, PAGES.services].some(
			(page) => page.fr === path || page.en === path,
		)
	) {
		return "0.9";
	}
	return "0.7";
}

const SITEMAP_OPEN =
	'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">';

/** The public site's sitemap: both languages of each page, paired with hreflang. `extra` adds pages read from the database. */
export function siteSitemap(extra: SitemapEntry[] = []): string {
	const entries = [...sitemapEntries(), ...extra].flatMap(({ path, updated }) => [
		urlEntry(absolute(path.fr), path, priorityOf(path.fr), updated),
		urlEntry(absolute(path.en), path, priorityOf(path.en), updated),
	]);
	return `${SITEMAP_OPEN}\n${entries.join("\n")}\n</urlset>\n`;
}

export function appSitemap(appUrl: string): string {
	const entries = Object.entries(LEGAL_CONTENT).flatMap(([slug, doc]) => {
		const alternates = { fr: `${appUrl}${legalPagePath(slug, "fr")}`, en: `${appUrl}${legalPagePath(slug, "en")}` };
		return LOCALES.map((locale) => urlEntry(alternates[locale], alternates, "0.3", doc.updated));
	});
	return `${SITEMAP_OPEN}\n${entries.join("\n")}\n</urlset>\n`;
}

const link = (title: string, path: string, note?: string) =>
	`- [${title}](${absolute(path)})${note ? `: ${note}` : ""}`;

/** llms.txt (llmstxt.org): what Mentazia is, then the pages worth reading, in English first. */
export function llmsTxt(): string {
	const entryPrice = Math.min(...PLAN_KEYS.map((key) => PLANS[key].monthlyPriceUsd));
	return [
		`# ${BRAND.name}`,
		"",
		`> ${BRAND.name} is a GEO (Generative Engine Optimization) platform. It measures every day whether AI engines recommend a brand versus its competitors, explains why, and gives an action plan to get cited more. It tracks ${ENGINES_SENTENCE.en} Available in French and English, built first for French-speaking markets in Africa and Europe.`,
		"",
		`Published by ${BRAND.legalEntity} (Delaware, USA). Plans from $${entryPrice} per month; the AI check and the site audit are free and need no account. Contact: ${BRAND.supportEmail}.`,
		"",
		"## Free tools",
		link(
			"Does AI recommend your brand? (free AI check)",
			PAGES.aiCheck.en,
			"asks a customer’s question to up to three AI engines live and shows whether the brand is named, its rank and who is recommended instead",
		),
		link(
			"Free GEO site audit",
			PAGES.audit.en,
			"checks 14 AI crawlers, content readable without JavaScript, sitemap, llms.txt and structured data, and generates the fixes",
		),
		"",
		"## Product",
		link(
			"How it works",
			PAGES.howItWorks.en,
			"the 5-step method: setup, daily measurement, diagnosis, action, verification, with realistic timings",
		),
		link("Features", PAGES.features.en),
		link(
			"GEO services",
			PAGES.services.en,
			"done-for-you work on top of the subscription: page writing, press relations, listings on the sites AI cites, fact corrections; every deliverable approved by the customer before publishing",
		),
		link("Pricing", PAGES.pricing.en),
		link("About", PAGES.about.en),
		"",
		"## Guides",
		link(GUIDE_TITLE.en, PAGES.guide.en, "what GEO is, GEO vs SEO, how AI picks brands, the 7 levers, a 30-day plan"),
		link("Glossary of GEO and AI search", PAGES.glossary.en),
		...GLOSSARY.map((term) => link(term.term.en, termPath(term.slug).en)),
		"",
		"## Industries",
		...INDUSTRIES.map((industry) => link(`GEO for ${industry.name.en.toLowerCase()}`, industryPath(industry.slug).en)),
		"",
		"## Locations",
		...CITIES.map((city) => link(`GEO in ${city.name}, ${city.country.en}`, locationPath(city.slug).en)),
		"",
		"## En français",
		link("Les IA recommandent-elles votre marque ? (test IA gratuit)", PAGES.aiCheck.fr),
		link("Audit GEO gratuit", PAGES.audit.fr),
		link("Comment ça marche", PAGES.howItWorks.fr),
		link("Fonctionnalités", PAGES.features.fr),
		link("Accompagnement GEO", PAGES.services.fr),
		link("Tarifs", PAGES.pricing.fr),
		link(GUIDE_TITLE.fr, PAGES.guide.fr),
		link("Glossaire du GEO", PAGES.glossary.fr),
		"",
		"## Optional",
		link("Full text of this site for language models", "/llms-full.txt"),
		`- [Sign in](${APP_URL}/auth/login)`,
		"",
	].join("\n");
}

function faqBlock(title: string, faqs: { q: Localized; a: Localized }[], locale: "fr" | "en"): string[] {
	return [`### ${title}`, "", ...faqs.flatMap((faq) => [`**${faq.q[locale]}**`, faq.a[locale], ""])];
}

/** The site's substance as plain Markdown, in both languages, so a model can answer questions about Mentazia accurately. */
function howItWorksBlock(locale: "fr" | "en"): string[] {
	const you = locale === "en" ? "You" : "Vous";
	return [
		`### ${HOW_TITLE[locale]}`,
		"",
		HOW_INTRO[locale],
		"",
		...HOW_STEPS.flatMap((step, index) => [
			`#### ${index + 1}. ${step.title[locale]} (${step.when[locale]})`,
			"",
			step.summary[locale],
			...step.mentazia.map((item) => `- Mentazia: ${item[locale]}`),
			...step.you.map((item) => `- ${you}: ${item[locale]}`),
			"",
		]),
		...faqBlock(locale === "en" ? "How it works: FAQ" : "Comment ça marche : FAQ", HOW_FAQ, locale),
	];
}

function offerLine(offer: (typeof SERVICE_OFFERS)[number], locale: "fr" | "en"): string {
	const en = locale === "en";
	const price = offer.monthly
		? `${en ? "from" : "dès"} ${offer.monthly.eur} €/${en ? "month" : "mois"}, ${offer.monthly.xof.toLocaleString("fr-FR")} FCFA`
		: en
			? "on quote"
			: "sur devis";
	return `- **${offer.name[locale]}** (${price}): ${offer.includes.map((line) => line[locale]).join("; ")}.`;
}

function servicesBlock(locale: "fr" | "en"): string[] {
	return [
		`### ${SERVICES_TITLE[locale]}`,
		"",
		SERVICES_INTRO[locale],
		"",
		...SERVICE_OFFERS.map((offer) => offerLine(offer, locale)),
		"",
		...faqBlock(locale === "en" ? "GEO services: FAQ" : "Accompagnement GEO : FAQ", SERVICES_FAQ, locale),
	];
}

export function llmsFullTxt(): string {
	const plans = PLAN_KEYS.map((key) => {
		const plan = PLANS[key];
		return `- ${plan.name}: $${plan.monthlyPriceUsd}/month or $${plan.annualPriceUsd}/year; ${plan.maxBrands} brand(s), ${plan.maxPrompts} tracked questions, ${plan.standardRunsPerDay} run(s) per day${plan.premiumIncluded ? `, ${plan.premiumIncluded} premium web-search slots` : ""}${AGENCY_TOOLS_PLANS.has(key) ? ", white-label reports" : ""}.`;
	});
	const section = (locale: "fr" | "en") => [
		locale === "en" ? "## English" : "## Français",
		"",
		locale === "en" ? "### Features" : "### Fonctionnalités",
		"",
		...FEATURES.map((feature) => `- **${feature.title[locale]}**: ${feature.text[locale]}`),
		"",
		locale === "en" ? "### Pricing (USD)" : "### Tarifs (USD)",
		"",
		...plans,
		"",
		...faqBlock(
			locale === "en" ? "Frequently asked questions" : "Questions fréquentes",
			[...HOME_FAQ, ...PRICING_FAQ],
			locale,
		),
		...howItWorksBlock(locale),
		...servicesBlock(locale),
		`### ${GUIDE_TITLE[locale]}`,
		"",
		GUIDE_INTRO[locale],
		"",
		...GUIDE_SECTIONS.flatMap((s) => [
			`#### ${s.title[locale]}`,
			"",
			...s.paragraphs.map((p) => p[locale]),
			...(s.bullets ?? []).map((b) => `- ${b[locale]}`),
			"",
		]),
		...faqBlock("GEO FAQ", GUIDE_FAQ, locale),
		locale === "en" ? "### Glossary" : "### Glossaire",
		"",
		...GLOSSARY.map((term) => `- **${term.term[locale]}**: ${term.definition[locale]}`),
		"",
		locale === "en" ? "### Industries" : "### Secteurs",
		"",
		...INDUSTRIES.map((industry) => `- **${industry.name[locale]}**: ${industry.stakes[locale]}`),
		"",
	];
	return [
		`# ${BRAND.name}: full text`,
		"",
		`> ${BRAND.description}`,
		"",
		`Source: ${absolute("/")} · Updated ${SITE_UPDATED} · ${BRAND.legalEntity}`,
		"",
		...section("en"),
		...section("fr"),
	].join("\n");
}
