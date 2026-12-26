/**
 * Head tags for the marketing site: one canonical URL per language, hreflang
 * pairs, Open Graph and Twitter cards with an image drawn for each page, and
 * schema.org JSON-LD. Search engines and AI assistants read these first, so
 * every page states plainly what it is, and only what the page itself shows.
 */

import { BRAND } from "@workspace/config/brand";
import { planPrice, resolveCurrency } from "@workspace/config/currency";
import { type PaidPlanKey, PLAN_KEYS, PLANS } from "@workspace/config/plans";
import { getLocale, type Locale } from "@workspace/i18n";
import { markdownPath } from "@workspace/lib/edge/paths";
import { brandSettingsFromEnv } from "./brand/facts";
import type { Faq, Term } from "./content";
import { PRIVATE_META, STATIC_META } from "./delivery-meta";
import { absolute, type Localized, SITE_URL } from "./paths";

export const ORG_ID = `${SITE_URL}/#organization`;
export const SITE_ID = `${SITE_URL}/#website`;
const LOGO = `${SITE_URL}/icons/mentazia-icon-512.png`;
const LOGO_SIZE = 512;
/** Google shows at most this many characters of an article headline. */
const HEADLINE_MAX = 110;
// "<" anywhere in the JSON: matches the "<" of "</script>", nothing in "a > b".
const OPENING_ANGLE = /</g;
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;
const BRAND_SUFFIX = ` · ${BRAND.name}`;

/** JSON inside <script> must not be able to close the tag. */
export function jsonLdScript(data: object): { type: string; children: string } {
	return { type: "application/ld+json", children: JSON.stringify(data).replace(OPENING_ANGLE, "\\u003c") };
}

function sameAs(): readonly string[] {
	// Profiles listed in BRAND_SAME_AS; none until the operator sets them.
	if (typeof window === "undefined") return brandSettingsFromEnv().sameAs;
	// The browser has no server environment: reuse what the server rendered, so hydration changes nothing.
	const scripts = [...document.querySelectorAll('script[type="application/ld+json"]')];
	const organization = scripts.flatMap(graphOf).find((node) => node["@id"] === ORG_ID);
	return organization?.sameAs ?? [];
}

function graphOf(script: Element): Array<{ "@id"?: string; sameAs?: string[] }> {
	try {
		return JSON.parse(script.textContent ?? "")["@graph"] ?? [];
	} catch {
		return [];
	}
}

export function organizationLd(): object {
	const profiles = sameAs();
	return {
		"@type": "Organization",
		"@id": ORG_ID,
		name: BRAND.name,
		legalName: BRAND.legalEntity,
		url: SITE_URL,
		logo: { "@type": "ImageObject", url: LOGO, width: LOGO_SIZE, height: LOGO_SIZE },
		email: BRAND.supportEmail,
		description: BRAND.description,
		areaServed: ["CI", "SN", "CM", "FR", "BE", "CH", "CA", "MA", "TN", "Worldwide"],
		knowsAbout: [
			"Generative Engine Optimization",
			"Answer Engine Optimization",
			"AI search visibility",
			"ChatGPT",
			"Google AI Overviews",
			"Perplexity",
		],
		...(profiles.length > 0 ? { sameAs: profiles } : {}),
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

/** The product with the prices of the paid plans, monthly, in the currency the page shows before the site script runs. */
export function softwareLd(locale: Locale): object {
	const pricing = absolute(locale === "fr" ? "/tarifs" : "/en/pricing");
	const currency = resolveCurrency({ locale });
	const priceCurrency = currency.toUpperCase();
	const priceOf = (key: PaidPlanKey) => planPrice(key, currency).monthly;
	const prices = PLAN_KEYS.map(priceOf);
	return {
		"@type": "SoftwareApplication",
		"@id": `${SITE_URL}/#software`,
		name: BRAND.name,
		applicationCategory: "BusinessApplication",
		applicationSubCategory: "Generative Engine Optimization",
		operatingSystem: "Web",
		url: SITE_URL,
		inLanguage: ["fr", "en"],
		publisher: { "@id": ORG_ID },
		description:
			locale === "fr"
				? "Plateforme de GEO : suivi de la visibilité d’une marque dans les IA de votre choix (ChatGPT, Gemini, Claude, Perplexity, Google AI…), part de voix, sentiment, sources citées, audit technique et rapports en marque blanche."
				: "GEO platform: tracking of a brand’s visibility in the AI engines you choose (ChatGPT, Gemini, Claude, Perplexity, Google AI…), share of voice, sentiment, cited sources, site audit and white-label reports.",
		offers: {
			"@type": "AggregateOffer",
			priceCurrency,
			lowPrice: Math.min(...prices),
			highPrice: Math.max(...prices),
			offerCount: PLAN_KEYS.length,
			url: pricing,
			offers: PLAN_KEYS.map((key) => ({
				"@type": "Offer",
				name: PLANS[key].name,
				price: priceOf(key),
				priceCurrency,
				availability: "https://schema.org/InStock",
				priceSpecification: {
					"@type": "UnitPriceSpecification",
					price: priceOf(key),
					priceCurrency,
					unitCode: "MON",
					referenceQuantity: { "@type": "QuantitativeValue", value: 1, unitCode: "MON" },
				},
				url: pricing,
			})),
		},
	};
}

/** Only for a FAQ shown on the page, with the same questions and answers. */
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

/** Only for a page that shows the same trail (see Breadcrumbs in layout.tsx). */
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

export interface ArticleInput {
	path: string;
	headline: string;
	description: string;
	locale: Locale;
	/** ISO dates as shown on the page. */
	datePublished: string;
	dateModified?: string;
	/** A named person when the page credits one; the organization otherwise. */
	author?: { name: string; url?: string; jobTitle?: string };
	image?: string;
	section?: string | string[];
	keywords?: string[];
}

/** An article (guide, resource, case study), credited to its real author or to the organization. */
export function articleLd(input: ArticleInput): object {
	const url = absolute(input.path);
	return {
		"@type": "Article",
		"@id": `${url}#article`,
		headline: input.headline.slice(0, HEADLINE_MAX),
		description: input.description,
		inLanguage: input.locale,
		datePublished: input.datePublished,
		dateModified: input.dateModified ?? input.datePublished,
		author: input.author
			? { "@type": "Person", ...input.author }
			: { "@type": "Organization", "@id": ORG_ID, name: BRAND.name, url: SITE_URL },
		publisher: { "@id": ORG_ID },
		mainEntityOfPage: { "@id": `${url}#webpage` },
		image: input.image ?? ogImageUrl(input.path),
		...(input.section ? { articleSection: input.section } : {}),
		...(input.keywords?.length ? { keywords: input.keywords.join(", ") } : {}),
	};
}

/** The page title without the trailing brand, for cards that already show the brand. */
export function bareTitle(title: string): string {
	return title.endsWith(BRAND_SUFFIX) ? title.slice(0, -BRAND_SUFFIX.length) : title;
}

/** Bump when the share card's design changes, so platforms that cached the old image fetch the new one. */
export const OG_CARD_VERSION = "2";

/** The share image drawn for a page (marketing/og-image.ts), on the public site's host. */
export function ogImageUrl(path: string): string {
	const file = path === "/" ? "/index" : path;
	return `${SITE_URL}/og${file}.png?v=${OG_CARD_VERSION}`;
}

export interface MarketingHeadInput {
	path: Localized;
	title: Localized;
	description: Localized;
	/** schema.org nodes for this page; the Organization, WebSite and WebPage nodes are always added. */
	jsonLd?: object[];
	ogType?: "website" | "article";
	/** Dates for an article, as shown on the page. */
	article?: { publishedTime: string; modifiedTime?: string };
	/** The page needs React (a chart); every other page is served as plain HTML with the site script. */
	interactive?: boolean;
	/** The page shows one visitor's own result: never cached for others, never indexed. */
	personal?: boolean;
}

function webPageLd(url: string, title: string, description: string, image: string, locale: Locale): object {
	return {
		"@type": "WebPage",
		"@id": `${url}#webpage`,
		url,
		name: title,
		description,
		inLanguage: locale,
		isPartOf: { "@id": SITE_ID },
		about: { "@id": ORG_ID },
		primaryImageOfPage: { "@type": "ImageObject", url: image, width: OG_IMAGE_WIDTH, height: OG_IMAGE_HEIGHT },
	};
}

/** The full head for a marketing page, in the request's language. */
export function marketingHead(input: MarketingHeadInput) {
	const locale = getLocale();
	const title = input.title[locale];
	const description = input.description[locale];
	const url = absolute(input.path[locale]);
	const image = ogImageUrl(input.path[locale]);
	const graph = {
		"@context": "https://schema.org",
		"@graph": [
			organizationLd(),
			websiteLd(locale),
			webPageLd(url, title, description, image, locale),
			...(input.jsonLd ?? []),
		],
	};
	const articleMeta = input.article
		? [
				{ property: "article:published_time", content: input.article.publishedTime },
				{ property: "article:modified_time", content: input.article.modifiedTime ?? input.article.publishedTime },
				{ property: "article:publisher", content: SITE_URL },
			]
		: [];
	return {
		meta: [
			{ title },
			{ name: "description", content: description },
			{
				name: "robots",
				content: input.personal
					? "noindex, nofollow"
					: "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1",
			},
			{ property: "og:site_name", content: BRAND.name },
			// Replaces the root's, which names the app's host.
			{ property: "og:logo", content: absolute("/icons/mentazia-icon-512.png") },
			{ property: "og:type", content: input.ogType ?? (input.article ? "article" : "website") },
			{ property: "og:url", content: url },
			{ property: "og:title", content: title },
			{ property: "og:description", content: description },
			{ property: "og:image", content: image },
			{ property: "og:image:type", content: "image/png" },
			{ property: "og:image:width", content: String(OG_IMAGE_WIDTH) },
			{ property: "og:image:height", content: String(OG_IMAGE_HEIGHT) },
			{ property: "og:image:alt", content: bareTitle(title) },
			{ property: "og:locale", content: locale === "fr" ? "fr_FR" : "en_US" },
			{ property: "og:locale:alternate", content: locale === "fr" ? "en_US" : "fr_FR" },
			...articleMeta,
			{ name: "twitter:card", content: "summary_large_image" },
			{ name: "twitter:title", content: title },
			{ name: "twitter:description", content: description },
			{ name: "twitter:image", content: image },
			{ name: "twitter:image:alt", content: bareTitle(title) },
			...(input.interactive ? [] : [{ ...STATIC_META }]),
			...(input.personal ? [{ ...PRIVATE_META }] : []),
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
