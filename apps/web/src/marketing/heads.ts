/** Titles, descriptions and structured data for each marketing page. */

import { SERVICE_OFFERS } from "@workspace/config/geo-services";
import { getLocale, type Locale } from "@workspace/i18n";
import { type City, GLOSSARY, HOME_FAQ, type Industry, type Term } from "./content";
import { GUIDE_FAQ, GUIDE_INTRO, GUIDE_SECTIONS, GUIDE_TITLE, GUIDE_UPDATED } from "./guide";
import { absolute, industryPath, type Localized, locationPath, PAGES, termPath } from "./paths";
import { PRICING_FAQ } from "./pricing-faq";
import { articleLd, breadcrumbLd, faqLd, marketingHead, ORG_ID, softwareLd, termLd } from "./seo";
import {
	HOW_FAQ,
	HOW_INTRO,
	HOW_STEPS,
	HOW_TITLE,
	SERVICES_FAQ,
	SERVICES_INTRO,
	SERVICES_TITLE,
} from "./services-content";
import { AUDIT_FAQ } from "./tools/audit-faq";

/** Search results show about this many characters of a title and of a description. */
export const TITLE_MAX = 65;
export const DESCRIPTION_MAX = 160;
const SUFFIX = " · Mentazia";
const ELLIPSIS = "…";
// Spaces and punctuation left at the end of a cut: matches " ," in "banques ,", nothing in "banques".
const TRAILING_PUNCTUATION = /[\s,;:.–-]+$/;

const HOME_NAME = { fr: "Accueil", en: "Home" };
const crumb = (name: Localized, path: Localized) => {
	const locale = getLocale();
	return { name: name[locale], path: path[locale] };
};

/** The first candidate that fits in a search result, with the brand after it when there is room. */
export function fitTitle(candidates: string[]): string {
	const branded = candidates.map((text) => `${text}${SUFFIX}`).find((text) => text.length <= TITLE_MAX);
	return branded ?? candidates.find((text) => text.length <= TITLE_MAX) ?? candidates[candidates.length - 1];
}

/** Text cut at a word boundary so it fits in a search result. */
export function fitDescription(text: string, max = DESCRIPTION_MAX): string {
	if (text.length <= max) return text;
	const cut = text.slice(0, max - ELLIPSIS.length);
	const lastSpace = cut.lastIndexOf(" ");
	return `${cut.slice(0, lastSpace > 0 ? lastSpace : cut.length).replace(TRAILING_PUNCTUATION, "")}${ELLIPSIS}`;
}

const both = (build: (locale: Locale) => string): Localized => ({ fr: build("fr"), en: build("en") });

export function homeHead() {
	const locale = getLocale();
	return marketingHead({
		path: PAGES.home,
		title: {
			fr: "Mentazia · Soyez la marque que les IA recommandent",
			en: "Mentazia · Be the brand AI recommends",
		},
		description: {
			fr: "Mesurez chaque jour si les IA de votre choix (ChatGPT, Gemini, Claude, Perplexity, Google AI…) recommandent votre marque face à vos concurrents.",
			en: "Measure daily whether the AI engines you choose (ChatGPT, Gemini, Claude, Perplexity, Google AI…) recommend your brand versus your competitors.",
		},
		jsonLd: [softwareLd(locale), faqLd(HOME_FAQ, locale)],
	});
}

export function featuresHead() {
	const locale = getLocale();
	return marketingHead({
		path: PAGES.features,
		title: {
			fr: "Fonctionnalités : suivi de la visibilité IA · Mentazia",
			en: "Features: AI Visibility Tracking · Mentazia",
		},
		description: {
			fr: "Suivi des IA de votre choix (ChatGPT, Gemini, Claude, Perplexity…), part de voix, sentiment, sources citées, audit technique, alertes, rapports, API et MCP.",
			en: "Tracking on the AI engines you choose (ChatGPT, Gemini, Claude, Perplexity…), share of voice, sentiment, cited sources, site audit, alerts, reports, API and MCP.",
		},
		jsonLd: [softwareLd(locale)],
	});
}

export function pricingHead() {
	const locale = getLocale();
	return marketingHead({
		path: PAGES.pricing,
		title: {
			fr: "Tarifs : offres GEO dès 29 $ par mois · Mentazia",
			en: "Pricing: GEO Plans From $29 a Month · Mentazia",
		},
		description: {
			fr: "Des offres sans engagement à partir de 29 $ par mois pour suivre et améliorer la visibilité de votre marque dans les IA. Deux mois offerts en annuel.",
			en: "Plans with no commitment from $29 a month to track and grow your brand’s visibility in AI. Two months free on annual plans.",
		},
		jsonLd: [softwareLd(locale), faqLd(PRICING_FAQ, locale)],
	});
}

export function guideHead() {
	const locale = getLocale();
	const title = {
		fr: "GEO : le guide complet pour être recommandé par l’IA · Mentazia",
		en: "GEO: The Complete Guide to Getting Recommended by AI",
	};
	const description = {
		fr: "Qu’est-ce que le GEO, en quoi il diffère du SEO, comment ChatGPT et Google AI choisissent les marques qu’ils citent, les 7 leviers et un plan en 30 jours.",
		en: "What GEO is, how it differs from SEO, how ChatGPT and Google AI pick the brands they mention, the 7 levers and a 30-day plan.",
	};
	return marketingHead({
		path: PAGES.guide,
		title,
		description,
		article: { publishedTime: GUIDE_UPDATED },
		jsonLd: [
			articleLd({
				path: PAGES.guide[locale],
				headline: GUIDE_TITLE[locale],
				description: GUIDE_INTRO[locale],
				locale,
				datePublished: GUIDE_UPDATED,
				section: GUIDE_SECTIONS.map((section) => section.title[locale]),
			}),
			faqLd(GUIDE_FAQ, locale),
			breadcrumbLd([crumb(HOME_NAME, PAGES.home), crumb({ fr: "Guide du GEO", en: "GEO guide" }, PAGES.guide)]),
		],
	});
}

export function industriesHead() {
	return marketingHead({
		path: PAGES.industries,
		title: { fr: "Visibilité IA par secteur d’activité · Mentazia", en: "AI Visibility by Industry · Mentazia" },
		description: {
			fr: "Banques, assurances, santé, immobilier, hôtellerie, e-commerce, éducation, cabinets, agences, logiciels : ce que vos clients demandent aux IA.",
			en: "Banks, insurance, healthcare, real estate, hospitality, ecommerce, education, professional services, agencies, software: what your customers ask AI.",
		},
		jsonLd: [
			breadcrumbLd([crumb(HOME_NAME, PAGES.home), crumb({ fr: "Secteurs", en: "Industries" }, PAGES.industries)]),
		],
	});
}

export function industryHead(industry: Industry) {
	const locale = getLocale();
	const path = industryPath(industry.slug);
	const name = industry.name[locale];
	return marketingHead({
		path,
		title: {
			fr: fitTitle([
				`Visibilité IA et GEO pour ${industry.name.fr.toLowerCase()}`,
				`GEO pour ${industry.name.fr.toLowerCase()}`,
			]),
			en: fitTitle([
				`AI Visibility and GEO for ${industry.name.en.toLowerCase()}`,
				`GEO for ${industry.name.en.toLowerCase()}`,
			]),
		},
		description: both((l) =>
			fitDescription(
				`${industry.stakes[l].split(". ")[0]}. ${l === "fr" ? "Mesurez et améliorez votre place dans ChatGPT, Gemini et Google AI." : "Measure and grow your place in ChatGPT, Gemini and Google AI."}`,
			),
		),
		jsonLd: [
			{
				"@type": "Service",
				name: locale === "fr" ? `GEO pour ${name.toLowerCase()}` : `GEO for ${name.toLowerCase()}`,
				serviceType: "Generative Engine Optimization",
				provider: { "@id": ORG_ID },
				audience: { "@type": "BusinessAudience", name },
				url: absolute(path[locale]),
			},
			breadcrumbLd([
				crumb(HOME_NAME, PAGES.home),
				crumb({ fr: "Secteurs", en: "Industries" }, PAGES.industries),
				{ name, path: path[locale] },
			]),
		],
	});
}

export function locationsHead() {
	return marketingHead({
		path: PAGES.locations,
		title: { fr: "Visibilité IA par ville et par pays · Mentazia", en: "AI Visibility by City · Mentazia" },
		description: {
			fr: "Abidjan, Dakar, Douala, Casablanca, Tunis, Paris, Bruxelles, Montréal : suivez votre visibilité dans les IA sur les questions locales de vos clients.",
			en: "Abidjan, Dakar, Douala, Casablanca, Tunis, Paris, Brussels, Montreal: track your visibility in AI answers on your customers’ local questions.",
		},
		jsonLd: [breadcrumbLd([crumb(HOME_NAME, PAGES.home), crumb({ fr: "Villes", en: "Locations" }, PAGES.locations)])],
	});
}

export function locationHead(city: City) {
	const locale = getLocale();
	const path = locationPath(city.slug);
	return marketingHead({
		path,
		title: {
			fr: fitTitle([`GEO à ${city.name} : visibilité dans ChatGPT et Google AI`, `GEO à ${city.name}`]),
			en: fitTitle([`GEO in ${city.name}: Visibility in ChatGPT and Google AI`, `GEO in ${city.name}`]),
		},
		description: {
			fr: fitDescription(
				`Les entreprises de ${city.name} (${city.country.fr}) sont-elles recommandées par l’IA ? Mesurez et améliorez votre visibilité dans ChatGPT, Gemini et Google AI.`,
			),
			en: fitDescription(
				`Are businesses in ${city.name} (${city.country.en}) recommended by AI? Measure and grow your visibility in ChatGPT, Gemini and Google AI.`,
			),
		},
		jsonLd: [
			{
				"@type": "Service",
				name: locale === "fr" ? `GEO à ${city.name}` : `GEO in ${city.name}`,
				serviceType: "Generative Engine Optimization",
				provider: { "@id": ORG_ID },
				areaServed: {
					"@type": "City",
					name: city.name,
					containedInPlace: { "@type": "Country", name: city.country[locale] },
				},
				url: absolute(path[locale]),
			},
			breadcrumbLd([
				crumb(HOME_NAME, PAGES.home),
				crumb({ fr: "Villes", en: "Locations" }, PAGES.locations),
				{ name: city.name, path: path[locale] },
			]),
		],
	});
}

export function glossaryHead() {
	const locale = getLocale();
	return marketingHead({
		path: PAGES.glossary,
		title: {
			fr: "Glossaire du GEO et de la recherche par IA · Mentazia",
			en: "Glossary of GEO and AI Search · Mentazia",
		},
		description: {
			fr: "GEO, AEO, visibilité IA, part de voix, robots IA, llms.txt, données structurées, AI Overviews : les définitions claires des termes de la recherche par IA.",
			en: "GEO, AEO, AI visibility, share of voice, AI crawlers, llms.txt, structured data, AI Overviews: clear definitions of the terms of AI search.",
		},
		jsonLd: [
			{
				"@type": "DefinedTermSet",
				"@id": absolute(PAGES.glossary[locale]),
				name: locale === "fr" ? "Glossaire du GEO" : "GEO glossary",
				inLanguage: locale,
				hasDefinedTerm: GLOSSARY.map((term) =>
					termLd(term, locale, termPath(term.slug)[locale], PAGES.glossary[locale]),
				),
			},
			breadcrumbLd([crumb(HOME_NAME, PAGES.home), crumb({ fr: "Glossaire", en: "Glossary" }, PAGES.glossary)]),
		],
	});
}

export function termHead(term: Term) {
	const locale = getLocale();
	const path = termPath(term.slug);
	return marketingHead({
		path,
		title: {
			fr: fitTitle([`${term.term.fr} : définition et exemples`, `${term.term.fr} : définition`]),
			en: fitTitle([`${term.term.en}: Definition and Examples`, `${term.term.en}: Definition`]),
		},
		description: { fr: fitDescription(term.definition.fr), en: fitDescription(term.definition.en) },
		jsonLd: [
			termLd(term, locale, path[locale], PAGES.glossary[locale]),
			breadcrumbLd([
				crumb(HOME_NAME, PAGES.home),
				crumb({ fr: "Glossaire", en: "Glossary" }, PAGES.glossary),
				{ name: term.term[locale], path: path[locale] },
			]),
		],
	});
}

export function aboutHead() {
	return marketingHead({
		path: PAGES.about,
		title: { fr: "À propos de Mentazia, la plateforme GEO", en: "About Mentazia, the GEO Platform" },
		description: {
			fr: "Mentazia aide les marques d’Afrique francophone et d’ailleurs à être recommandées par les intelligences artificielles. Qui nous sommes et comment nous travaillons.",
			en: "Mentazia helps brands in French-speaking Africa and beyond get recommended by artificial intelligence. Who we are and how we work.",
		},
		jsonLd: [
			{
				"@type": "AboutPage",
				url: absolute(PAGES.about[getLocale()]),
				about: { "@id": ORG_ID },
			},
			breadcrumbLd([crumb(HOME_NAME, PAGES.home), crumb({ fr: "À propos", en: "About" }, PAGES.about)]),
		],
	});
}

export function howItWorksHead() {
	const locale = getLocale();
	return marketingHead({
		path: PAGES.howItWorks,
		title: {
			fr: "Comment ça marche : être recommandé par les IA · Mentazia",
			en: "How It Works: Get Recommended by AI · Mentazia",
		},
		description: {
			fr: "Mesure quotidienne, diagnostic, actions et vérification : la méthode Mentazia en 5 étapes pour être recommandé par ChatGPT, Gemini, Claude et Perplexity.",
			en: "Daily measurement, diagnosis, action and verification: Mentazia’s 5-step method to get recommended by ChatGPT, Gemini, Claude and Perplexity.",
		},
		jsonLd: [
			{
				"@type": "HowTo",
				name: HOW_TITLE[locale],
				description: HOW_INTRO[locale],
				url: absolute(PAGES.howItWorks[locale]),
				step: HOW_STEPS.map((step, index) => ({
					"@type": "HowToStep",
					position: index + 1,
					name: step.title[locale],
					text: step.summary[locale],
					url: `${absolute(PAGES.howItWorks[locale])}#${step.id}`,
				})),
			},
			faqLd(HOW_FAQ, locale),
			breadcrumbLd([
				crumb(HOME_NAME, PAGES.home),
				crumb({ fr: "Comment ça marche", en: "How it works" }, PAGES.howItWorks),
			]),
		],
	});
}

export function servicesHead({ personal = false }: { personal?: boolean } = {}) {
	const locale = getLocale();
	return marketingHead({
		path: PAGES.services,
		personal,
		title: {
			fr: "Accompagnement GEO : être cité par les IA · Mentazia",
			en: "GEO Services: Get Cited by AI · Mentazia",
		},
		description: {
			fr: "Nos experts rédigent vos pages, gèrent vos relations presse et créent vos fiches sur les sites que les IA citent. Vous validez tout avant publication.",
			en: "Our experts write your pages, run your press relations and create your listings on the sites AI cites. You approve everything before publishing.",
		},
		jsonLd: [
			{
				"@type": "Service",
				name: SERVICES_TITLE[locale],
				description: SERVICES_INTRO[locale],
				serviceType: "Generative Engine Optimization (GEO)",
				url: absolute(PAGES.services[locale]),
				provider: { "@id": ORG_ID },
				areaServed: ["Africa", "Europe"],
				availableLanguage: ["fr", "en"],
				hasOfferCatalog: {
					"@type": "OfferCatalog",
					name: SERVICES_TITLE[locale],
					itemListElement: SERVICE_OFFERS.map((offer) =>
						offer.monthly
							? {
									"@type": "Offer",
									name: offer.name[locale],
									description: offer.tagline[locale],
									price: offer.monthly.eur,
									priceCurrency: "EUR",
									priceSpecification: {
										"@type": "UnitPriceSpecification",
										minPrice: offer.monthly.eur,
										priceCurrency: "EUR",
										unitCode: "MON",
									},
								}
							: // Priced on quote: listed as the service itself, since an offer needs a price.
								{
									"@type": "Service",
									name: offer.name[locale],
									description: offer.tagline[locale],
									provider: { "@id": ORG_ID },
								},
					),
				},
			},
			faqLd(SERVICES_FAQ, locale),
			breadcrumbLd([
				crumb(HOME_NAME, PAGES.home),
				crumb({ fr: "Accompagnement GEO", en: "GEO services" }, PAGES.services),
			]),
		],
	});
}

/** The free tools: forms, so they keep their JavaScript. */
/** `personal`: the page shows one visitor's result. */
export function auditHead({ personal = false }: { personal?: boolean } = {}) {
	const locale = getLocale();
	return marketingHead({
		path: PAGES.audit,
		personal,
		title: {
			fr: "Audit GEO gratuit : ChatGPT peut-il lire votre site ?",
			en: "Free GEO Audit: Can ChatGPT Read Your Website?",
		},
		description: {
			fr: "Votre site est-il lisible par ChatGPT, Claude, Perplexity et Google AI ? Audit gratuit en 30 secondes, avec les corrections à copier.",
			en: "Can ChatGPT, Claude, Perplexity and Google AI read your site? Free 30-second audit, with fixes ready to paste.",
		},
		jsonLd: [softwareLd(locale), faqLd(AUDIT_FAQ, locale)],
	});
}

export function aiCheckHead({ personal = false }: { personal?: boolean } = {}) {
	return marketingHead({
		path: PAGES.aiCheck,
		personal,
		title: {
			fr: "Les IA recommandent-elles votre marque ? Test gratuit",
			en: "Does AI Recommend Your Brand? Free AI Check",
		},
		description: {
			fr: "Test gratuit en direct : posez la question de vos clients à ChatGPT, Perplexity et Gemini, et voyez s’ils recommandent votre marque ou vos concurrents.",
			en: "Free live check: ask ChatGPT, Perplexity and Gemini your customers’ question and see whether they recommend your brand or your competitors.",
		},
		jsonLd: [softwareLd(getLocale())],
	});
}
