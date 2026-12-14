/** Titles, descriptions and structured data for the comparison, country and use-case pages. */

import { CURRENCY_LABELS, currencyForCountry } from "@workspace/config/currency";
import { getLocale } from "@workspace/i18n";
import { absolute, comparePath, countryPath, type Localized, PAGES, useCasePath } from "../paths";
import { breadcrumbLd, faqLd, marketingHead } from "../seo";
import { BEST_FAQ, type ComparePage } from "./comparisons";
import { COMPETITORS, VERIFIED_ON } from "./competitors";
import type { Country } from "./countries";
import type { UseCase } from "./use-cases";

const HOME = { fr: "Accueil", en: "Home" };
export const SECTION_NAMES = {
	compare: { fr: "Comparatifs", en: "Comparisons" },
	countries: { fr: "Pays", en: "Countries" },
	useCases: { fr: "Cas d’usage", en: "Use cases" },
} satisfies Record<string, Localized>;

const crumbs = (section: keyof typeof SECTION_NAMES, leaf?: { name: Localized; path: Localized }) => {
	const locale = getLocale();
	const items: Array<{ name: string; path: string }> = [
		{ name: HOME[locale], path: PAGES.home[locale] },
		{ name: SECTION_NAMES[section][locale], path: PAGES[section][locale] },
	];
	if (leaf) items.push({ name: leaf.name[locale], path: leaf.path[locale] });
	return breadcrumbLd(items);
};

const VERIFIED_LABEL: Localized = { fr: "vérifiés le 14 décembre 2026", en: "checked on December 14, 2026" };

/** The page's own title, description and H1, so the head and the page can never disagree. */
type Copy = { title: Localized; description: Localized; h1: Localized };
type PageOf<K extends ComparePage["kind"]> = Extract<ComparePage, { kind: K }>;

const COPY_BY_KIND: { [K in ComparePage["kind"]]: (page: PageOf<K>) => Copy } = {
	vs: (page) => {
		const name = page.competitor.name;
		return {
			title: { fr: `Mentazia vs ${name} : comparatif 2026`, en: `Mentazia vs ${name}: 2026 comparison` },
			description: {
				fr: `Prix, IA suivies, pays et fonctions de ${name} et de Mentazia, ${VERIFIED_LABEL.fr} sur leurs pages officielles, et ce que chacun fait mieux.`,
				en: `Prices, AI engines, countries and features of ${name} and Mentazia, ${VERIFIED_LABEL.en} on their official pages, and what each does better.`,
			},
			h1: { fr: `Mentazia vs ${name} : comparatif honnête`, en: `Mentazia vs ${name}: an honest comparison` },
		};
	},
	alternatives: (page) => {
		const name = page.competitor.name;
		const count = page.picks.length;
		return {
			title: {
				fr: `Alternatives à ${name} en 2026 : ${count} options comparées`,
				en: `${name} alternatives in 2026: ${count} options compared`,
			},
			description: {
				fr: `Vous cherchez une alternative à ${name} ? ${count} outils de GEO comparés sur le prix, les IA suivies et les pays, ${VERIFIED_LABEL.fr}.`,
				en: `Looking for a ${name} alternative? ${count} GEO tools compared on price, AI engines and countries, ${VERIFIED_LABEL.en}.`,
			},
			h1: { fr: `Les alternatives à ${name}`, en: `${name} alternatives` },
		};
	},
	best: () => {
		const count = COMPETITORS.length + 1;
		return {
			title: {
				fr: `Meilleurs outils GEO 2026 : ${count} plateformes comparées`,
				en: `Best GEO tools 2026: ${count} platforms compared`,
			},
			description: {
				fr: `Profound, Peec AI, AthenaHQ, Scrunch, Otterly.AI, Ahrefs, Semrush et Mentazia : prix et fonctions ${VERIFIED_LABEL.fr}, et pour qui chacun est le bon choix.`,
				en: `Profound, Peec AI, AthenaHQ, Scrunch, Otterly.AI, Ahrefs, Semrush and Mentazia: prices and features ${VERIFIED_LABEL.en}, and who each one suits.`,
			},
			h1: { fr: "Les meilleurs outils de GEO en 2026", en: "The best GEO tools in 2026" },
		};
	},
};

/** The page's own title, description and H1, so the head and the page can never disagree. */
export function compareCopy(page: ComparePage): Copy {
	return (COPY_BY_KIND[page.kind] as (page: ComparePage) => Copy)(page);
}

function compareFaq(page: ComparePage) {
	if (page.kind === "vs") return page.competitor.faq;
	if (page.kind === "alternatives") return page.faq;
	return BEST_FAQ;
}

export function compareIndexHead() {
	return marketingHead({
		path: PAGES.compare,
		title: { fr: "Comparatifs des outils de GEO · Mentazia", en: "GEO tool comparisons · Mentazia" },
		description: {
			fr: "Mentazia face à Profound, Peec AI, AthenaHQ, Scrunch, Otterly.AI, Ahrefs Brand Radar et Semrush : prix et fonctions vérifiés sur leurs pages officielles.",
			en: "Mentazia versus Profound, Peec AI, AthenaHQ, Scrunch, Otterly.AI, Ahrefs Brand Radar and Semrush: prices and features checked on their official pages.",
		},
		jsonLd: [crumbs("compare")],
	});
}

export function compareHead(page: ComparePage) {
	const locale = getLocale();
	const copy = compareCopy(page);
	const path = comparePath(page.slug);
	const jsonLd: object[] = [
		{
			"@type": "WebPage",
			name: copy.h1[locale],
			url: absolute(path[locale]),
			dateModified: VERIFIED_ON,
			inLanguage: locale,
		},
		faqLd(compareFaq(page), locale),
		crumbs("compare", { name: copy.h1, path }),
	];
	return marketingHead({ path, title: copy.title, description: copy.description, jsonLd });
}

export function countriesHead() {
	return marketingHead({
		path: PAGES.countries,
		title: { fr: "Visibilité IA par pays · Mentazia", en: "AI visibility by country · Mentazia" },
		description: {
			fr: "Côte d’Ivoire, Sénégal, Cameroun, Maroc, France, Québec et 15 autres pays : langues, mobile, usage de l’IA et ce que Mentazia y mesure.",
			en: "Côte d’Ivoire, Senegal, Cameroon, Morocco, France, Quebec and 15 more countries: languages, mobile, AI use and what Mentazia measures there.",
		},
		jsonLd: [crumbs("countries")],
	});
}

export function currencyLabel(code: string, locale: "fr" | "en"): string {
	const currency = currencyForCountry(code) ?? "usd";
	if (currency === "usd") return locale === "fr" ? "dollars" : "US dollars";
	if (currency === "eur") return locale === "fr" ? "euros" : "euros";
	return CURRENCY_LABELS[currency];
}

export function countryCopy(country: Country): { title: Localized; description: Localized; h1: Localized } {
	return {
		title: {
			fr: `GEO ${country.inName.fr} : être recommandé par les IA`,
			en: `GEO ${country.inName.en}: get recommended by AI`,
		},
		description: {
			fr: `Langues, mobile, usage de l’IA, données personnelles et prix en ${currencyLabel(country.code, "fr")} : ce que Mentazia mesure ${country.inName.fr} dans ChatGPT et Google AI.`,
			en: `Languages, mobile, AI use, data protection and prices in ${currencyLabel(country.code, "en")}: what Mentazia measures ${country.inName.en} in ChatGPT and Google AI.`,
		},
		h1: {
			fr: `GEO ${country.inName.fr} : être recommandé par les IA`,
			en: `GEO ${country.inName.en}: getting recommended by AI`,
		},
	};
}

export function countryHead(country: Country) {
	const locale = getLocale();
	const copy = countryCopy(country);
	const path = countryPath(country.slug);
	return marketingHead({
		path,
		title: copy.title,
		description: copy.description,
		jsonLd: [
			{
				"@type": "Service",
				name: copy.h1[locale],
				serviceType: "Generative Engine Optimization",
				areaServed: { "@type": "Country", name: country.name[locale] },
				url: absolute(path[locale]),
			},
			crumbs("countries", { name: country.name, path }),
		],
	});
}

export function useCasesHead() {
	return marketingHead({
		path: PAGES.useCases,
		title: { fr: "Cas d’usage de Mentazia · visibilité IA", en: "Mentazia use cases · AI visibility" },
		description: {
			fr: "Directeurs marketing, agences, e-commerce, banques et assurances, PME : ce que Mentazia fait concrètement pour être recommandé par les IA.",
			en: "Marketing directors, agencies, ecommerce, banks and insurers, small businesses: what Mentazia actually does to get you recommended by AI.",
		},
		jsonLd: [crumbs("useCases")],
	});
}

export function useCaseCopy(useCase: UseCase): { title: Localized; description: Localized } {
	const first = (text: string) => {
		const sentence = text.split(". ")[0];
		return sentence.endsWith(".") ? sentence : `${sentence}.`;
	};
	return {
		title: {
			fr: `${useCase.name.fr} : visibilité IA avec Mentazia`,
			en: `${useCase.name.en}: AI visibility with Mentazia`,
		},
		description: { fr: first(useCase.intro.fr), en: first(useCase.intro.en) },
	};
}

export function useCaseHead(useCase: UseCase) {
	const locale = getLocale();
	const copy = useCaseCopy(useCase);
	const path = useCasePath(useCase.slug);
	return marketingHead({
		path,
		title: copy.title,
		description: copy.description,
		jsonLd: [faqLd(useCase.faq, locale), crumbs("useCases", { name: useCase.name, path })],
	});
}
