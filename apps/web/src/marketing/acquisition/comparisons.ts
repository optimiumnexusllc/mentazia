/** The comparison section: one page per head-to-head, two "alternatives" pages and the 2026 roundup. */

import type { Faq } from "../content";
import { PICKS_PER_BRAND } from "../engines";
import type { Localized } from "../paths";
import { COMPETITORS, type Competitor, competitorById } from "./competitors";

export interface AlternativePick {
	/** A competitor id, or "mentazia". */
	id: string;
	why: Localized;
}

export type ComparePage =
	| { kind: "vs"; slug: Localized; competitor: Competitor }
	| {
			kind: "alternatives";
			slug: Localized;
			competitor: Competitor;
			keyword: Localized;
			intro: Localized;
			picks: AlternativePick[];
			faq: Faq[];
	  }
	| { kind: "best"; slug: Localized; keyword: Localized };

const vsSlug = (competitor: Competitor): Localized => ({
	fr: `mentazia-vs-${competitor.id}`,
	en: `mentazia-vs-${competitor.id}`,
});

const ALTERNATIVES: ComparePage[] = [
	{
		kind: "alternatives",
		slug: { fr: "alternatives-profound", en: "profound-alternatives" },
		competitor: competitorById("profound"),
		keyword: { fr: "alternative à profound", en: "profound alternatives" },
		intro: {
			fr: "Profound ne propose plus que son offre Enterprise sur devis depuis le retrait de ses offres Starter et Growth en septembre 2026. Si vous cherchez un outil à prix public, un essai ou une offre adaptée à un autre marché, voici les options, avec ce que chacune fait le mieux.",
			en: "Profound now offers only its custom-quoted Enterprise plan since retiring its Starter and Growth plans in September 2026. If you want a publicly priced tool, a trial or a plan suited to another market, here are the options, with what each does best.",
		},
		picks: [
			{
				id: "peec-ai",
				why: {
					fr: "Prix publics dès 95 $ par mois, une grille dédiée aux agences et jusqu’à 26 modèles en Enterprise.",
					en: "Public prices from $95 a month, a dedicated agency price list and up to 26 models on Enterprise.",
				},
			},
			{
				id: "athenahq",
				why: {
					fr: "Une offre gratuite pour commencer, puis 11 moteurs suivis ensemble et un paiement à la réponse.",
					en: "A free plan to start, then 11 engines tracked together and pay-per-answer billing.",
				},
			},
			{
				id: "scrunch",
				why: {
					fr: "Personas, pays et langues au choix dès l’offre Core à 250 $, avec un essai de 7 jours.",
					en: "Any personas, countries and languages from the $250 Core plan, with a 7-day trial.",
				},
			},
			{
				id: "otterly",
				why: {
					fr: "L’une des entrées de gamme les plus basses des outils dédiés (29 €), avec un essai qui démarre sans carte bancaire.",
					en: "One of the lowest entry points among dedicated tools (€29), with a trial that starts with no credit card.",
				},
			},
			{
				id: "semrush-ai-toolkit",
				why: {
					fr: "Pour une équipe déjà sur Semrush qui veut suivre ChatGPT et AI Mode au même endroit que son SEO.",
					en: "For a team already on Semrush that wants ChatGPT and AI Mode tracking next to its SEO.",
				},
			},
			{
				id: "ahrefs-brand-radar",
				why: {
					fr: "Pour une équipe déjà sur Ahrefs qui veut un index de plus de 618 millions de prompts.",
					en: "For a team already on Ahrefs that wants an index of 618 million+ prompts.",
				},
			},
			{
				id: "mentazia",
				why: {
					fr: "Pour une marque ou une agence francophone : offre Free, prix en FCFA et en euros, 230 pays, et corrections appliquées sur le site. Nouvel acteur, sans résultats clients publiés à ce jour.",
					en: "For a French-speaking brand or agency: Free plan, prices in CFA francs and euros, 230 countries, and fixes applied on the site. A new entrant with no published customer results yet.",
				},
			},
		],
		faq: [
			{
				q: { fr: "Pourquoi chercher une alternative à Profound ?", en: "Why look for a Profound alternative?" },
				a: {
					fr: "Le prix, notamment : Profound ne publie plus de tarif pour les nouvelles marques. On peut aussi chercher un essai, une offre agence ou un marché que Profound ne met pas en avant.",
					en: "Price, for one: Profound no longer publishes a price for new brands. You may also want a trial, an agency plan or a market Profound does not focus on.",
				},
			},
			{
				q: { fr: "Profound reste-t-il un bon choix ?", en: "Is Profound still a good choice?" },
				a: {
					fr: "Oui pour une grande entreprise qui veut un spécialiste dédié, du SSO et un moteur comme Exa Search. Les alternatives ci-dessus visent d’autres besoins.",
					en: "Yes for a large company that wants a dedicated specialist, SSO and an engine such as Exa Search. The alternatives above serve other needs.",
				},
			},
		],
	},
	{
		kind: "alternatives",
		slug: { fr: "alternatives-peec-ai", en: "peec-ai-alternatives" },
		competitor: competitorById("peec-ai"),
		keyword: { fr: "alternative à peec ai", en: "peec ai alternatives" },
		intro: {
			fr: "Peec AI limite chaque offre à 3 modèles actifs et à 1 ou 3 pays avant l’Enterprise. Si vous avez besoin de plus de moteurs à la fois, de plus de pays ou de prix en francs CFA, voici les autres options et ce que chacune fait le mieux.",
			en: "Peec AI limits each plan to 3 active models and 1 or 3 countries below Enterprise. If you need more engines at once, more countries or prices in CFA francs, here are the other options and what each does best.",
		},
		picks: [
			{
				id: "otterly",
				why: {
					fr: "Pays, marques et concurrents illimités sur toutes les offres, dès 29 €, avec un essai qui démarre sans carte bancaire.",
					en: "Unlimited countries, brands and competitors on every plan, from €29, with a trial that starts with no credit card.",
				},
			},
			{
				id: "athenahq",
				why: {
					fr: "11 moteurs suivis ensemble en Starter et une offre gratuite pour tester.",
					en: "11 engines tracked together on Starter and a free plan to try.",
				},
			},
			{
				id: "scrunch",
				why: {
					fr: "8 moteurs ensemble et des personas dès l’offre Core.",
					en: "8 engines together and personas from the Core plan.",
				},
			},
			{
				id: "profound",
				why: {
					fr: "Pour une grande entreprise prête à passer par un devis, avec spécialiste dédié et SSO.",
					en: "For a large company ready to go through a quote, with a dedicated specialist and SSO.",
				},
			},
			{
				id: "semrush-ai-toolkit",
				why: {
					fr: "Pour une équipe déjà sur Semrush, à 99 $ par mois.",
					en: "For a team already on Semrush, at $99 a month.",
				},
			},
			{
				id: "ahrefs-brand-radar",
				why: {
					fr: "Pour une équipe déjà sur Ahrefs qui préfère un index de prompts à ses propres questions.",
					en: "For a team already on Ahrefs that prefers a prompt index to its own questions.",
				},
			},
			{
				id: "mentazia",
				why: {
					fr: `Pour une marque ou une agence francophone : ${PICKS_PER_BRAND} plateformes au choix dès 99 $, 230 pays, prix en FCFA et en euros, marque blanche dès Pro. Nouvel acteur, sans résultats clients publiés à ce jour.`,
					en: `For a French-speaking brand or agency: ${PICKS_PER_BRAND} platforms of your choice from $99, 230 countries, prices in CFA francs and euros, white label from Pro. A new entrant with no published customer results yet.`,
				},
			},
		],
		faq: [
			{
				q: { fr: "Pourquoi chercher une alternative à Peec AI ?", en: "Why look for a Peec AI alternative?" },
				a: {
					fr: "Par exemple pour le nombre de modèles actifs (3 par offre) ou de pays (1 à 3 avant l’Enterprise), ou pour payer dans une autre devise que le dollar.",
					en: "For example for the number of active models (3 per plan) or countries (1 to 3 below Enterprise), or to pay in a currency other than US dollars.",
				},
			},
			{
				q: { fr: "Peec AI reste-t-il un bon choix ?", en: "Is Peec AI still a good choice?" },
				a: {
					fr: "Oui, notamment pour suivre Naver ou ERNIE, pour une agence qui veut des projets de prospection, ou pour obtenir un rapport SOC 2.",
					en: "Yes, especially to track Naver or ERNIE, for an agency that wants pitch projects, or to get a SOC 2 report.",
				},
			},
		],
	},
];

export const BEST_TOOLS: ComparePage = {
	kind: "best",
	slug: { fr: "meilleurs-outils-geo", en: "best-geo-tools" },
	keyword: { fr: "meilleurs outils geo 2026", en: "best geo tools 2026" },
};

export const COMPARE_PAGES: ComparePage[] = [
	...COMPETITORS.map((competitor): ComparePage => ({ kind: "vs", slug: vsSlug(competitor), competitor })),
	...ALTERNATIVES,
	BEST_TOOLS,
];

export function comparePageFor(slug: string, locale: "fr" | "en"): ComparePage | undefined {
	return COMPARE_PAGES.find((page) => page.slug[locale] === slug);
}

export function vsPageOf(competitor: Competitor): ComparePage {
	return { kind: "vs", slug: vsSlug(competitor), competitor };
}

export const BEST_FAQ: Faq[] = [
	{
		q: { fr: "Quel est le meilleur outil de GEO en 2026 ?", en: "What is the best GEO tool in 2026?" },
		a: {
			fr: "Il n’y en a pas un seul : le bon choix dépend de votre budget, de vos marchés et de vos outils actuels. Une équipe déjà sur Semrush ou Ahrefs gagne à commencer par leur module IA ; une grande entreprise qui veut un spécialiste dédié regardera Profound ; une marque francophone qui paie en FCFA ou en euros peut regarder Mentazia.",
			en: "There is no single one: the right choice depends on your budget, markets and current tools. A team already on Semrush or Ahrefs benefits from starting with their AI module; a large company that wants a dedicated specialist will look at Profound; a French-speaking brand paying in CFA francs or euros can look at Mentazia.",
		},
	},
	{
		q: {
			fr: "Pourquoi croire un comparatif publié par Mentazia ?",
			en: "Why trust a comparison published by Mentazia?",
		},
		a: {
			fr: "Vous n’avez pas à nous croire sur parole : chaque fait sur un concurrent renvoie à sa page officielle, avec la date de vérification, et nous indiquons ce que chaque outil fait mieux que Mentazia. Mentazia est partie prenante ; vérifiez les sources avant de choisir.",
			en: "You don’t have to take our word for it: every fact about a competitor links to its official page, with the verification date, and we state what each tool does better than Mentazia. Mentazia is an interested party; check the sources before choosing.",
		},
	},
	{
		q: { fr: "Quel outil choisir avec un petit budget ?", en: "Which tool fits a small budget?" },
		a: {
			fr: "Les entrées de gamme les plus basses relevées sont Otterly.AI Lite (29 €), Mentazia Starter (29 $) et les offres gratuites d’AthenaHQ et de Mentazia (Free). Comparez le nombre de prompts et de moteurs inclus, pas seulement le prix.",
			en: "The lowest entry points we found are Otterly.AI Lite (€29), Mentazia Starter ($29) and the free plans of AthenaHQ and Mentazia (Free). Compare the prompts and engines included, not just the price.",
		},
	},
	{
		q: { fr: "Les prix ont-ils pu changer ?", en: "Could prices have changed?" },
		a: {
			fr: "Oui. Ces outils évoluent vite : Profound a par exemple retiré ses offres à prix public en septembre 2026. Les prix ont été vérifiés à la date affichée ; suivez les liens pour la version à jour.",
			en: "Yes. These tools change quickly: Profound, for example, retired its publicly priced plans in September 2026. Prices were checked on the date shown; follow the links for the current version.",
		},
	},
];

export const COMPARE_INDEX_INTRO: Localized = {
	fr: "Comparatifs sourcés entre Mentazia et les autres outils de GEO : prix et fonctions vérifiés sur leurs pages officielles, ce que chacun fait mieux, et pour qui chaque outil est le meilleur choix.",
	en: "Sourced comparisons between Mentazia and other GEO tools: prices and features checked on their official pages, what each does better, and who each tool suits best.",
};
