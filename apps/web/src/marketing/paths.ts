/**
 * The marketing site's addresses. Every page exists in French (the default,
 * unprefixed) and English (under /en, with English slugs), so search engines
 * index each language on its own URL and hreflang can pair them.
 */

import { BRAND } from "@workspace/config/brand";
import type { Locale } from "@workspace/i18n";

export type Localized = Record<Locale, string>;

export const PAGES = {
	home: { fr: "/", en: "/en" },
	features: { fr: "/fonctionnalites", en: "/en/features" },
	pricing: { fr: "/tarifs", en: "/en/pricing" },
	guide: { fr: "/geo", en: "/en/geo" },
	industries: { fr: "/secteurs", en: "/en/industries" },
	locations: { fr: "/villes", en: "/en/locations" },
	glossary: { fr: "/glossaire", en: "/en/glossary" },
	about: { fr: "/a-propos", en: "/en/about" },
	howItWorks: { fr: "/comment-ca-marche", en: "/en/how-it-works" },
	services: { fr: "/accompagnement-geo", en: "/en/geo-services" },
	audit: { fr: "/audit", en: "/en/audit" },
	aiCheck: { fr: "/test-ia", en: "/en/ai-check" },
	methodology: { fr: "/methodologie", en: "/en/methodology" },
	caseStudies: { fr: "/etudes-de-cas", en: "/en/case-studies" },
	barometer: { fr: "/barometre", en: "/en/ai-barometer" },
	press: { fr: "/presse", en: "/en/press" },
	compare: { fr: "/comparatifs", en: "/en/compare" },
	countries: { fr: "/pays", en: "/en/countries" },
	useCases: { fr: "/cas-usage", en: "/en/use-cases" },
	resources: { fr: "/ressources", en: "/en/resources" },
} as const satisfies Record<string, Localized>;

export type PageKey = keyof typeof PAGES;

export const industryPath = (slug: Localized): Localized => ({
	fr: `/secteurs/${slug.fr}`,
	en: `/en/industries/${slug.en}`,
});

export const locationPath = (slug: string): Localized => ({ fr: `/villes/${slug}`, en: `/en/locations/${slug}` });

export const caseStudyPath = (slug: string): Localized => ({
	fr: `/etudes-de-cas/${slug}`,
	en: `/en/case-studies/${slug}`,
});

export const comparePath = (slug: Localized): Localized => ({
	fr: `/comparatifs/${slug.fr}`,
	en: `/en/compare/${slug.en}`,
});

export const countryPath = (slug: Localized): Localized => ({ fr: `/pays/${slug.fr}`, en: `/en/countries/${slug.en}` });

export const useCasePath = (slug: Localized): Localized => ({
	fr: `/cas-usage/${slug.fr}`,
	en: `/en/use-cases/${slug.en}`,
});

export const resourcePath = (slug: Localized): Localized => ({
	fr: `/ressources/${slug.fr}`,
	en: `/en/resources/${slug.en}`,
});

export const termPath = (slug: Localized): Localized => ({
	fr: `/glossaire/${slug.fr}`,
	en: `/en/glossary/${slug.en}`,
});

/** The public site's origin; canonical URLs and the sitemap use it. */
export const SITE_URL = BRAND.siteUrl.replace(/\/+$/, "");
export const APP_URL = BRAND.appUrl.replace(/\/+$/, "");

export const absolute = (path: string): string => `${SITE_URL}${path === "/" ? "" : path}` || SITE_URL;

/** Language from a marketing path: /en and everything under it is English. */
export function localeOfPath(pathname: string): Locale {
	return pathname === "/en" || pathname.startsWith("/en/") ? "en" : "fr";
}

const MARKETING_PREFIXES = [
	"/secteurs/",
	"/villes/",
	"/glossaire/",
	"/etudes-de-cas/",
	"/comparatifs/",
	"/pays/",
	"/cas-usage/",
	"/ressources/",
	"/en/",
];
const MARKETING_EXACT = new Set<string>(Object.values(PAGES).flatMap((page) => [page.fr, page.en]));

/** Pages of the public site (marketing pages and the free tools), in either language. */
export function isMarketingPath(pathname: string): boolean {
	const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
	return MARKETING_EXACT.has(path) || MARKETING_PREFIXES.some((prefix) => path.startsWith(prefix));
}
