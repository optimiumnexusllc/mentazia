/**
 * Head tags for the marketing site: one canonical URL per language, hreflang
 * pairs, Open Graph and Twitter cards, and schema.org JSON-LD. Search engines
 * and AI assistants read these first, so every page states plainly what it is.
 */

import { BRAND } from "@workspace/config/brand";
import { PLAN_KEYS, PLANS } from "@workspace/config/plans";
import { getLocale, type Locale } from "@workspace/i18n";
import { markdownPath } from "@workspace/lib/edge/paths";
import type { Faq, Term } from "./content";
import { absolute, type Localized, SITE_URL } from "./paths";

const ORG_ID = `${SITE_URL}/#organization`;
const SITE_ID = `${SITE_URL}/#website`;
const LOGO = `${BRAND.appUrl}/icons/mentazia-icon-512.png`;

/** JSON inside <script> must not be able to close the tag. */
export function jsonLdScript(data: object): { type: string; children: string } {
	return { type: "application/ld+json", children: JSON.stringify(data).replace(/</g, "\\u003c") };
}

export function organizationLd(): object {
	return {
		"@type": "Organization",
		"@id": ORG_ID,
		name: BRAND.name,
		legalName: BRAND.legalEntity,
		url: SITE_URL,
		logo: { "@type": "ImageObject", url: LOGO, width: 512, height: 512 },
		email: BRAND.supportEmail,
		description: BRAND.description,
		foundingDate: "2026",
		address: {
			"@type": "PostalAddress",
			streetAddress: "251 Little Falls Drive",
			addressLocality: "Wilmington",
			addressRegion: "DE",
			postalCode: "19808",
			addressCountry: "US",
		},
		areaServed: ["FR", "CI", "SN", "CM", "MA", "TN", "BE", "CA", "Worldwide"],
		knowsAbout: [
			"Generative Engine Optimization",
			"Answer Engine Optimization",
			"AI search visibility",
			"ChatGPT",
			"Google AI Overviews",
			"Perplexity",
		],
	};
}

export function websiteLd(locale: Locale): object {
	return {
		"@type": "WebSite",
		"@id": SITE_ID,
		url: SITE_URL,
		name: BRAND.name,
		inLanguage: ["fr", "en"],
		publisher: { "@id": ORG_ID },
		description:
			locale === "fr"
				? "Mesurez et améliorez la visibilité de votre marque dans ChatGPT, Gemini, Claude, Perplexity et Google AI."
				: "Measure and improve your brand’s visibility in ChatGPT, Gemini, Claude, Perplexity and Google AI.",
	};
}

export function softwareLd(locale: Locale): object {
	return {
		"@type": "SoftwareApplication",
		"@id": `${SITE_URL}/#software`,
		name: BRAND.name,
		applicationCategory: "BusinessApplication",
		applicationSubCategory: "Generative Engine Optimization",
		operatingSystem: "Web",
		url: BRAND.appUrl,
		inLanguage: ["fr", "en"],
		publisher: { "@id": ORG_ID },
		description:
			locale === "fr"
				? "Plateforme de GEO : suivi quotidien de la visibilité d’une marque dans 12 IA, part de voix, sentiment, sources citées, audit technique et rapports en marque blanche."
				: "GEO platform: daily tracking of a brand’s visibility in 12 AIs, share of voice, sentiment, cited sources, site audit and white-label reports.",
		offers: {
			"@type": "AggregateOffer",
			priceCurrency: "USD",
			lowPrice: Math.min(...PLAN_KEYS.map((key) => PLANS[key].monthlyPriceUsd)),
			highPrice: Math.max(...PLAN_KEYS.map((key) => PLANS[key].monthlyPriceUsd)),
			offerCount: PLAN_KEYS.length,
			offers: PLAN_KEYS.map((key) => ({
				"@type": "Offer",
				name: PLANS[key].name,
				price: PLANS[key].monthlyPriceUsd,
				priceCurrency: "USD",
				priceSpecification: {
					"@type": "UnitPriceSpecification",
					price: PLANS[key].monthlyPriceUsd,
					priceCurrency: "USD",
					unitText: "MONTH",
				},
				url: absolute(locale === "fr" ? "/tarifs" : "/en/pricing"),
			})),
		},
	};
}

export function faqLd(faqs: Faq[], locale: Locale): object {
	return {
		"@type": "FAQPage",
		mainEntity: faqs.map((faq) => ({
			"@type": "Question",
			name: faq.q[locale],
			acceptedAnswer: { "@type": "Answer", text: faq.a[locale] },
		})),
	};
}

export function breadcrumbLd(items: Array<{ name: string; path: string }>): object {
	return {
		"@type": "BreadcrumbList",
		itemListElement: items.map((item, index) => ({
			"@type": "ListItem",
			position: index + 1,
			name: item.name,
			item: absolute(item.path),
		})),
	};
}

export function termLd(term: Term, locale: Locale, path: string, setPath: string): object {
	return {
		"@type": "DefinedTerm",
		"@id": `${absolute(path)}#term`,
		name: term.term[locale],
		description: term.definition[locale],
		url: absolute(path),
		inDefinedTermSet: absolute(setPath),
	};
}

export interface MarketingHeadInput {
	path: Localized;
	title: Localized;
	description: Localized;
	/** schema.org nodes for this page; the Organization and WebSite nodes are always added. */
	jsonLd?: object[];
	ogType?: "website" | "article";
}

/** The full head for a marketing page, in the request's language. */
export function marketingHead(input: MarketingHeadInput) {
	const locale = getLocale();
	const title = input.title[locale];
	const description = input.description[locale];
	const url = absolute(input.path[locale]);
	const ogImage = `${BRAND.appUrl}/api/og?${new URLSearchParams({ title, description }).toString()}`;
	const graph = {
		"@context": "https://schema.org",
		"@graph": [organizationLd(), websiteLd(locale), ...(input.jsonLd ?? [])],
	};
	return {
		meta: [
			{ title },
			{ name: "description", content: description },
			{ name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
			{ property: "og:type", content: input.ogType ?? "website" },
			{ property: "og:url", content: url },
			{ property: "og:title", content: title },
			{ property: "og:description", content: description },
			{ property: "og:image", content: ogImage },
			{ property: "og:locale", content: locale === "fr" ? "fr_FR" : "en_US" },
			{ property: "og:locale:alternate", content: locale === "fr" ? "en_US" : "fr_FR" },
			{ name: "twitter:card", content: "summary_large_image" },
			{ name: "twitter:title", content: title },
			{ name: "twitter:description", content: description },
			{ name: "twitter:image", content: ogImage },
		],
		links: [
			{ rel: "canonical", href: url },
			{ rel: "alternate", hrefLang: "fr", href: absolute(input.path.fr) },
			{ rel: "alternate", hrefLang: "en", href: absolute(input.path.en) },
			{ rel: "alternate", hrefLang: "x-default", href: absolute(input.path.fr) },
			{ rel: "alternate", type: "text/markdown", href: absolute(markdownPath(input.path[locale])) },
		],
		scripts: [jsonLdScript(graph)],
	};
}
