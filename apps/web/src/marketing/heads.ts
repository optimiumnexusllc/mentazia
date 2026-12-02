/** Titles, descriptions and structured data for each marketing page. */

import { SERVICE_OFFERS } from "@workspace/config/geo-services";
import { getLocale } from "@workspace/i18n";
import { type City, GLOSSARY, HOME_FAQ, type Industry, type Term } from "./content";
import { GUIDE_FAQ, GUIDE_INTRO, GUIDE_SECTIONS, GUIDE_TITLE, GUIDE_UPDATED } from "./guide";
import { PRICING_FAQ } from "./pages-main";
import { absolute, industryPath, locationPath, PAGES, termPath } from "./paths";
import { breadcrumbLd, faqLd, marketingHead, softwareLd, termLd } from "./seo";
import {
	HOW_FAQ,
	HOW_INTRO,
	HOW_STEPS,
	HOW_TITLE,
	SERVICES_FAQ,
	SERVICES_INTRO,
	SERVICES_TITLE,
} from "./services-content";

const HOME_NAME = { fr: "Accueil", en: "Home" };
const crumb = (name: { fr: string; en: string }, path: { fr: string; en: string }) => {
	const locale = getLocale();
	return { name: name[locale], path: path[locale] };
};

export function homeHead() {
	const locale = getLocale();
	return marketingHead({
		path: PAGES.home,
		title: {
			fr: "Mentazia · Soyez la marque que les IA recommandent (ChatGPT, Gemini, Claude…)",
			en: "Mentazia · Be the brand AI recommends (ChatGPT, Gemini, Claude…)",
		},
		description: {
			fr: "Mesurez chaque jour si ChatGPT, Gemini, Claude, Perplexity et Google AI recommandent votre marque face à vos concurrents, et améliorez votre visibilité IA. Test gratuit.",
			en: "Measure daily whether ChatGPT, Gemini, Claude, Perplexity and Google AI recommend your brand versus competitors, and grow your AI visibility. Free check.",
		},
		jsonLd: [softwareLd(locale), faqLd(HOME_FAQ, locale)],
	});
}

export function featuresHead() {
	const locale = getLocale();
	return marketingHead({
		path: PAGES.features,
		title: { fr: "Fonctionnalités · Mentazia", en: "Features · Mentazia" },
		description: {
			fr: "Suivi quotidien sur 12 IA, part de voix, sentiment, sources citées, audit technique, trafic IA, alertes, rapports en marque blanche, badge GEO, API et MCP.",
			en: "Daily tracking on 12 AIs, share of voice, sentiment, cited sources, site audit, AI traffic, alerts, white-label reports, GEO badge, API and MCP.",
		},
		jsonLd: [
			softwareLd(locale),
			breadcrumbLd([crumb(HOME_NAME, PAGES.home), crumb({ fr: "Fonctionnalités", en: "Features" }, PAGES.features)]),
		],
	});
}

export function pricingHead() {
	const locale = getLocale();
	return marketingHead({
		path: PAGES.pricing,
		title: { fr: "Tarifs · Mentazia", en: "Pricing · Mentazia" },
		description: {
			fr: "Des offres sans engagement à partir de 29 $ par mois pour suivre et améliorer la visibilité de votre marque dans les IA. Deux mois offerts en annuel.",
			en: "Plans with no commitment from $29 a month to track and grow your brand’s visibility in AI. Two months free on annual plans.",
		},
		jsonLd: [
			softwareLd(locale),
			faqLd(PRICING_FAQ, locale),
			breadcrumbLd([crumb(HOME_NAME, PAGES.home), crumb({ fr: "Tarifs", en: "Pricing" }, PAGES.pricing)]),
		],
	});
}

export function guideHead() {
	const locale = getLocale();
	const article = {
		"@type": "Article",
		"@id": `${absolute(PAGES.guide[locale])}#article`,
		headline: GUIDE_TITLE[locale],
		description: GUIDE_INTRO[locale],
		inLanguage: locale,
		datePublished: GUIDE_UPDATED,
		dateModified: GUIDE_UPDATED,
		author: { "@type": "Organization", name: "Mentazia", url: absolute("/") },
		publisher: { "@id": `${absolute("/")}/#organization` },
		mainEntityOfPage: absolute(PAGES.guide[locale]),
		articleSection: GUIDE_SECTIONS.map((section) => section.title[locale]),
	};
	return marketingHead({
		path: PAGES.guide,
		title: {
			fr: "GEO : le guide complet pour être recommandé par l’IA · Mentazia",
			en: "GEO: the complete guide to getting recommended by AI · Mentazia",
		},
		description: {
			fr: "Qu’est-ce que le GEO, en quoi il diffère du SEO, comment ChatGPT et Google AI choisissent les marques qu’ils citent, les 7 leviers et un plan en 30 jours.",
			en: "What GEO is, how it differs from SEO, how ChatGPT and Google AI pick the brands they mention, the 7 levers and a 30-day plan.",
		},
		ogType: "article",
		jsonLd: [
			article,
			faqLd(GUIDE_FAQ, locale),
			breadcrumbLd([crumb(HOME_NAME, PAGES.home), crumb({ fr: "Guide du GEO", en: "GEO guide" }, PAGES.guide)]),
		],
	});
}

export function industriesHead() {
	return marketingHead({
		path: PAGES.industries,
		title: { fr: "Visibilité IA par secteur · Mentazia", en: "AI visibility by industry · Mentazia" },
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
			fr: `Visibilité IA et GEO pour ${industry.name.fr.toLowerCase()} · Mentazia`,
			en: `AI visibility and GEO for ${industry.name.en.toLowerCase()} · Mentazia`,
		},
		description: {
			fr: `${industry.stakes.fr.split(". ")[0]}. Mesurez et améliorez votre place dans ChatGPT, Gemini et Google AI.`,
			en: `${industry.stakes.en.split(". ")[0]}. Measure and grow your place in ChatGPT, Gemini and Google AI.`,
		},
		jsonLd: [
			{
				"@type": "Service",
				name: locale === "fr" ? `GEO pour ${name.toLowerCase()}` : `GEO for ${name.toLowerCase()}`,
				serviceType: "Generative Engine Optimization",
				provider: { "@id": `${absolute("/")}/#organization` },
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
		title: { fr: "Visibilité IA par ville · Mentazia", en: "AI visibility by city · Mentazia" },
		description: {
			fr: "Abidjan, Dakar, Douala, Casablanca, Tunis, Paris, Bruxelles, Montréal : suivez votre visibilité dans les IA sur vos questions locales.",
			en: "Abidjan, Dakar, Douala, Casablanca, Tunis, Paris, Brussels, Montreal: track your AI visibility on local questions.",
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
			fr: `GEO à ${city.name} : visibilité dans ChatGPT et Google AI · Mentazia`,
			en: `GEO in ${city.name}: visibility in ChatGPT and Google AI · Mentazia`,
		},
		description: {
			fr: `Les entreprises de ${city.name} (${city.country.fr}) sont-elles recommandées par l’IA ? Mesurez et améliorez votre visibilité dans ChatGPT, Gemini et Google AI.`,
			en: `Are businesses in ${city.name} (${city.country.en}) recommended by AI? Measure and grow your visibility in ChatGPT, Gemini and Google AI.`,
		},
		jsonLd: [
			{
				"@type": "Service",
				name: locale === "fr" ? `GEO à ${city.name}` : `GEO in ${city.name}`,
				serviceType: "Generative Engine Optimization",
				provider: { "@id": `${absolute("/")}/#organization` },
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
			en: "Glossary of GEO and AI search · Mentazia",
		},
		description: {
			fr: "GEO, AEO, visibilité IA, part de voix, robots IA, llms.txt, données structurées, AI Overviews : les définitions claires.",
			en: "GEO, AEO, AI visibility, share of voice, AI crawlers, llms.txt, structured data, AI Overviews: clear definitions.",
		},
		jsonLd: [
			{
				"@type": "DefinedTermSet",
				"@id": absolute(PAGES.glossary[locale]),
				name: locale === "fr" ? "Glossaire du GEO" : "GEO glossary",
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
		title: { fr: `${term.term.fr} : définition · Mentazia`, en: `${term.term.en}: definition · Mentazia` },
		description: { fr: term.definition.fr.slice(0, 155), en: term.definition.en.slice(0, 155) },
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
		title: { fr: "À propos · Mentazia", en: "About · Mentazia" },
		description: {
			fr: "Mentazia aide les marques à être recommandées par les intelligences artificielles. Édité par Optimium Nexus, LLC.",
			en: "Mentazia helps brands get recommended by artificial intelligence. Published by Optimium Nexus, LLC.",
		},
		jsonLd: [
			{
				"@type": "AboutPage",
				url: absolute(PAGES.about[getLocale()]),
				about: { "@id": `${absolute("/")}/#organization` },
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
			en: "How it works: get recommended by AI · Mentazia",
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

export function servicesHead() {
	const locale = getLocale();
	return marketingHead({
		path: PAGES.services,
		title: {
			fr: "Accompagnement GEO : pages, presse et fiches pour être cité par les IA · Mentazia",
			en: "GEO services: pages, press and listings to get cited by AI · Mentazia",
		},
		description: {
			fr: "Nos experts rédigent vos pages, gèrent vos relations presse et créent vos fiches sur les sites que les IA citent. Vous validez tout avant publication. Diagnostic offert.",
			en: "Our experts write your pages, run your press relations and create your listings on the sites AI cites. You approve everything before publishing. Free diagnosis.",
		},
		jsonLd: [
			{
				"@type": "Service",
				name: SERVICES_TITLE[locale],
				description: SERVICES_INTRO[locale],
				serviceType: "Generative Engine Optimization (GEO)",
				url: absolute(PAGES.services[locale]),
				provider: { "@id": `${absolute("/")}/#organization` },
				areaServed: ["Africa", "Europe"],
				availableLanguage: ["fr", "en"],
				hasOfferCatalog: {
					"@type": "OfferCatalog",
					name: SERVICES_TITLE[locale],
					itemListElement: SERVICE_OFFERS.map((offer) => ({
						"@type": "Offer",
						name: offer.name[locale],
						description: offer.tagline[locale],
						...(offer.monthly
							? {
									priceSpecification: {
										"@type": "UnitPriceSpecification",
										price: offer.monthly.eur,
										priceCurrency: "EUR",
										unitText: locale === "fr" ? "mois" : "month",
									},
								}
							: {}),
					})),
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
