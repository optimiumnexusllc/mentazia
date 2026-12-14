/**
 * Facts about other GEO tools, each read on the vendor's own page on the
 * verification date below and linked from the page that states it. When a page
 * did not say something, the table says so rather than guessing.
 */

import type { Faq } from "../content";
import type { Localized } from "../paths";
import type { CriterionId } from "./mentazia";

/** The day every competitor fact below was read on the vendor's page. */
export const VERIFIED_ON = "2026-12-14";

export interface Source {
	label: string;
	url: string;
}

export interface Competitor {
	id: string;
	name: string;
	site: string;
	sources: Source[];
	/** The search the page answers, as people type it. */
	keyword: Localized;
	intro: Localized;
	column: Record<CriterionId, Localized>;
	/** Where it is the stronger choice; said plainly. */
	better: Localized[];
	/** Where Mentazia differs, from features that exist in the product. */
	mentaziaEdge: Localized[];
	bestFor: Localized;
	mentaziaBestFor: Localized;
	faq: Faq[];
}

const NOT_STATED: Localized = {
	fr: "Non précisé sur la page consultée.",
	en: "Not stated on the page we read.",
};

const SHARED_EDGE = {
	cfa: {
		fr: "Prix fixes en francs CFA (BCEAO et BEAC), en euros et en dollars, avec virement ou mobile money sur demande.",
		en: "Fixed prices in CFA francs (BCEAO and BEAC), euros and dollars, with bank transfer or mobile money on request.",
	},
	french: {
		fr: "Interface, rapports et e-mails en français d’abord, pensés pour l’Afrique francophone et l’Europe.",
		en: "Interface, reports and emails in French first, built for French-speaking Africa and Europe.",
	},
	apply: {
		fr: "Les corrections du Kit GEO s’appliquent sur WordPress, Shopify, Webflow, Ghost ou GitHub, avec aperçu avant/après et annulation.",
		en: "GEO kit fixes are applied on WordPress, Shopify, Webflow, Ghost or GitHub, with a before/after preview and undo.",
	},
	free: {
		fr: "Une offre Free sans carte bancaire, plus un test IA et un audit GEO gratuits sans compte.",
		en: "A Free plan with no card, plus a free AI check and GEO audit with no account.",
	},
	accuracy: {
		fr: "Chaque réponse qui cite la marque est comparée à sa fiche officielle pour repérer les erreurs (prix, adresse, dirigeants).",
		en: "Every answer that names the brand is checked against its official facts to catch errors (prices, address, executives).",
	},
	agency: {
		fr: "Marque blanche, rapport PDF mensuel automatique et accès client limité à sa marque, dès l’offre Pro.",
		en: "White label, automatic monthly PDF report and client access limited to its own brand, from the Pro plan.",
	},
} satisfies Record<string, Localized>;

const newcomerFaq = (name: string): Faq => ({
	q: {
		fr: `Mentazia est-il aussi établi que ${name} ?`,
		en: `Is Mentazia as established as ${name}?`,
	},
	a: {
		fr: "Non. Mentazia est un nouvel acteur, lancé en 2026, et n’a pas encore de résultats clients publiés. Nous publions notre méthode de mesure et ses limites, et le test IA gratuit permet de juger sur pièces avant de payer.",
		en: "No. Mentazia is a new entrant, launched in 2026, with no published customer results yet. We publish our measurement method and its limits, and the free AI check lets you judge for yourself before paying.",
	},
});

export const COMPETITORS: Competitor[] = [
	{
		id: "profound",
		name: "Profound",
		site: "https://www.tryprofound.com",
		sources: [{ label: "Profound — Pricing", url: "https://www.tryprofound.com/pricing" }],
		keyword: { fr: "mentazia vs profound", en: "mentazia vs profound" },
		intro: {
			fr: "Profound est une plateforme de visibilité dans les IA tournée vers les grandes entreprises. Sa page tarifs ne présente plus qu’une offre Enterprise sur devis : ses offres Starter et Growth pour les marques ont été retirées en septembre 2026.",
			en: "Profound is an AI visibility platform aimed at large companies. Its pricing page now shows only a custom-quoted Enterprise plan: its Starter and Growth plans for brands were retired in September 2026.",
		},
		column: {
			price: {
				fr: "Enterprise sur devis uniquement ; les prix Starter (399 $) et Growth (499 $) ne sont plus proposés aux nouveaux clients.",
				en: "Custom-quoted Enterprise only; the Starter ($399) and Growth ($499) prices are no longer offered to new customers.",
			},
			free: { fr: "Aucune offre gratuite ni essai mentionnés.", en: "No free plan or trial mentioned." },
			engines: {
				fr: "Jusqu’à 11 : ChatGPT, Perplexity, Google AI Mode, Gemini, Grok, DeepSeek, Claude, Google AI Overviews, Exa Search, Muse Spark et Qwen.",
				en: "Up to 11: ChatGPT, Perplexity, Google AI Mode, Gemini, Grok, DeepSeek, Claude, Google AI Overviews, Exa Search, Muse Spark and Qwen.",
			},
			geo: { fr: "Langues et régions sur mesure.", en: "Custom languages and regions." },
			prompts: { fr: "Sur mesure, relevés quotidiens.", en: "Custom, read daily." },
			agency: { fr: "Sièges illimités, projets.", en: "Unlimited seats, projects." },
			action: {
				fr: "Agents réutilisables pour les tâches marketing, suggestions illimitées, ChatGPT Shopping, Agent Analytics (trafic et attribution venus des IA), volumes de prompts avec export et API.",
				en: "Reusable agents for marketing work, unlimited suggestions, ChatGPT Shopping, Agent Analytics (AI-sourced traffic and attribution), prompt volumes with export and API.",
			},
			enterprise: {
				fr: "SSO ; support par Slack dédié ou spécialiste dédié avec un délai de réponse de 24 h.",
				en: "SSO; support through a dedicated Slack or a dedicated specialist with a 24-hour SLA.",
			},
			currency: { fr: "Prix non affiché (sur devis).", en: "Price not listed (custom quote)." },
		},
		better: [
			{
				fr: "Un accompagnement d’entreprise affiché : spécialiste dédié, Slack partagé, délai de réponse de 24 h et SSO.",
				en: "Enterprise support on the page: dedicated specialist, shared Slack, 24-hour SLA and SSO.",
			},
			{
				fr: "Des moteurs que Mentazia ne suit pas, comme Exa Search et Muse Spark.",
				en: "Engines Mentazia does not track, such as Exa Search and Muse Spark.",
			},
			{
				fr: "Des volumes de prompts exportables et accessibles par API, et des agents réutilisables pour les équipes marketing.",
				en: "Prompt volumes you can export and reach through an API, and reusable agents for marketing teams.",
			},
			{
				fr: "Une présence plus ancienne sur le marché : Mentazia, lui, démarre.",
				en: "A longer track record: Mentazia is just starting.",
			},
		],
		mentaziaEdge: [
			{
				fr: "Des prix publics, dès l’offre Free, au lieu d’un devis.",
				en: "Public prices, from a Free plan, instead of a quote.",
			},
			SHARED_EDGE.cfa,
			SHARED_EDGE.french,
			SHARED_EDGE.apply,
			SHARED_EDGE.accuracy,
		],
		bestFor: {
			fr: "Une grande entreprise qui veut un interlocuteur dédié, du SSO et un contrat sur mesure.",
			en: "A large company that wants a dedicated contact, SSO and a custom contract.",
		},
		mentaziaBestFor: {
			fr: "Une marque ou une agence qui veut commencer sans devis, payer en FCFA ou en euros et agir sur son site dès la première semaine.",
			en: "A brand or agency that wants to start without a quote, pay in CFA francs or euros and act on its site from week one.",
		},
		faq: [
			{
				q: {
					fr: "Profound propose-t-il encore une offre à prix public ?",
					en: "Does Profound still have a publicly priced plan?",
				},
				a: {
					fr: "Pas pour les nouvelles marques à la date de vérification : sa page tarifs indique que les offres Starter et Growth ont été retirées en septembre 2026 et ne montre que l’offre Enterprise sur devis.",
					en: "Not for new brands at the verification date: its pricing page says the Starter and Growth plans were retired in September 2026 and shows only the custom-quoted Enterprise plan.",
				},
			},
			{
				q: { fr: "Lequel suit le plus de moteurs d’IA ?", en: "Which one tracks more AI engines?" },
				a: {
					fr: "Profound annonce jusqu’à 11 moteurs, dont Exa Search et Muse Spark. Mentazia propose 13 plateformes, dont Copilot, Mistral, Kimi et Meta, mais une marque en suit 4 au choix à la fois, plus des réponses avec recherche web dès l’offre Pro.",
					en: "Profound lists up to 11 engines, including Exa Search and Muse Spark. Mentazia offers 13 platforms, including Copilot, Mistral, Kimi and Meta, but a brand tracks 4 of its choice at a time, plus web-grounded answers from the Pro plan.",
				},
			},
			newcomerFaq("Profound"),
		],
	},
	{
		id: "peec-ai",
		name: "Peec AI",
		site: "https://peec.ai",
		sources: [
			{ label: "Peec AI — Pricing", url: "https://peec.ai/pricing" },
			{ label: "Peec AI — Pricing for agencies", url: "https://peec.ai/pricing-agencies" },
		],
		keyword: { fr: "mentazia vs peec ai", en: "mentazia vs peec ai" },
		intro: {
			fr: "Peec AI est un outil de suivi de la visibilité dans les IA avec une grille publique pour les marques et une grille séparée pour les agences. Chaque offre choisit 3 modèles actifs parmi un catalogue, avec des modèles supplémentaires en option.",
			en: "Peec AI is an AI visibility tracker with a public price list for brands and a separate one for agencies. Each plan picks 3 active models from a catalog, with extra models as add-ons.",
		},
		column: {
			price: {
				fr: "Starter 95 $/mois, Pro 245 $, Advanced 495 $, Enterprise sur devis ; grille agences de 245 à 795 $/mois.",
				en: "Starter $95/month, Pro $245, Advanced $495, Enterprise on quote; agency plans from $245 to $795/month.",
			},
			free: NOT_STATED,
			engines: {
				fr: "3 modèles actifs au choix parmi 10 (ChatGPT, Qwen, Perplexity, AI Overview, AI Mode, Gemini, Naver AI Briefing, ERNIE, Bing AI Mode, Meta AI), modèle supplémentaire dès 30 $/mois ; jusqu’à 26 en Enterprise.",
				en: "3 active models chosen from 10 (ChatGPT, Qwen, Perplexity, AI Overview, AI Mode, Gemini, Naver AI Briefing, ERNIE, Bing AI Mode, Meta AI), extra model from $30/month; up to 26 on Enterprise.",
			},
			geo: {
				fr: "1 pays (Starter), 3 (Pro et Advanced), illimité (Enterprise) ; langues illimitées.",
				en: "1 country (Starter), 3 (Pro and Advanced), unlimited (Enterprise); unlimited languages.",
			},
			prompts: {
				fr: "50 prompts et 4 500 réponses par mois (Starter), 150 (Pro), 350 (Advanced).",
				en: "50 prompts and 4,500 answers a month (Starter), 150 (Pro), 350 (Advanced).",
			},
			agency: {
				fr: "Grille agences : 3 à 25 projets clients, projets de prospection convertibles, tableau de bord client en lecture seule ; sièges illimités.",
				en: "Agency plans: 3 to 25 client projects, pitch projects you can convert, read-only client dashboard; unlimited seats.",
			},
			action: {
				fr: "Vérification des faits, crédits d’agent, visites des robots d’IA, MCP ; API dès Pro ; connecteur Looker Studio dès Advanced.",
				en: "Fact-checking, agent credits, AI crawler visits, MCP; API from Pro; Looker Studio connector from Advanced.",
			},
			enterprise: {
				fr: "SSO et rapport SOC 2 Type II sur demande (Enterprise).",
				en: "SSO and a SOC 2 Type II report on request (Enterprise).",
			},
			currency: { fr: "Prix affichés en dollars.", en: "Prices shown in US dollars." },
		},
		better: [
			{
				fr: "Des moteurs asiatiques que Mentazia ne suit pas : Naver AI Briefing et ERNIE, et jusqu’à 26 modèles en Enterprise.",
				en: "Asian engines Mentazia does not track: Naver AI Briefing and ERNIE, and up to 26 models on Enterprise.",
			},
			{
				fr: "Un rapport SOC 2 Type II disponible sur demande, utile pour les achats d’entreprise.",
				en: "A SOC 2 Type II report on request, useful for enterprise procurement.",
			},
			{
				fr: "Des projets de prospection pour les agences inclus dès la plus petite offre agences.",
				en: "Pitch projects for agencies included from the smallest agency plan.",
			},
		],
		mentaziaEdge: [
			{
				fr: "Une entrée de gamme plus basse (offre Free, puis Starter à 29 $) et 4 plateformes au choix par marque dès l’offre Basic.",
				en: "A lower entry point (Free plan, then Starter at $29) and 4 platforms of your choice per brand from the Basic plan.",
			},
			{
				fr: "Le pays de relevé se choisit parmi 230 sur toutes les offres, sans supplément par pays.",
				en: "The reading country is chosen from 230 on every plan, with no per-country surcharge.",
			},
			SHARED_EDGE.cfa,
			SHARED_EDGE.agency,
			SHARED_EDGE.apply,
		],
		bestFor: {
			fr: "Une équipe qui doit suivre des moteurs asiatiques (Naver, ERNIE) ou qui a besoin d’un rapport SOC 2.",
			en: "A team that must track Asian engines (Naver, ERNIE) or needs a SOC 2 report.",
		},
		mentaziaBestFor: {
			fr: "Une marque ou une agence francophone qui veut suivre plusieurs pays d’Afrique et d’Europe, payer en FCFA et appliquer les corrections sur son site.",
			en: "A French-speaking brand or agency that wants to track several African and European countries, pay in CFA francs and apply fixes on its site.",
		},
		faq: [
			{
				q: { fr: "Combien de pays peut-on suivre ?", en: "How many countries can you track?" },
				a: {
					fr: "Chez Peec AI, selon sa page tarifs : 1 pays en Starter, 3 en Pro et Advanced, illimité en Enterprise. Chez Mentazia, chaque marque choisit son pays parmi 230 ; pour suivre un deuxième pays, on crée une deuxième marque dans la limite de l’offre.",
					en: "At Peec AI, per its pricing page: 1 country on Starter, 3 on Pro and Advanced, unlimited on Enterprise. At Mentazia, each brand picks its country from 230; to track a second country you add a second brand within your plan’s limit.",
				},
			},
			{
				q: { fr: "Lequel convient le mieux à une agence ?", en: "Which suits an agency better?" },
				a: {
					fr: "Les deux ont une grille agences. Peec AI inclut des projets de prospection dès 245 $/mois. Mentazia propose la marque blanche, le rapport automatique et l’accès client dès l’offre Pro, et l’offre Agency couvre 25 marques.",
					en: "Both have agency plans. Peec AI includes pitch projects from $245/month. Mentazia offers white label, automatic reports and client access from the Pro plan, and its Agency plan covers 25 brands.",
				},
			},
			newcomerFaq("Peec AI"),
		],
	},
	{
		id: "athenahq",
		name: "AthenaHQ",
		site: "https://www.athenahq.ai",
		sources: [{ label: "AthenaHQ — Pricing", url: "https://www.athenahq.ai/pricing" }],
		keyword: { fr: "mentazia vs athenahq", en: "mentazia vs athenahq" },
		intro: {
			fr: "AthenaHQ est une plateforme de GEO facturée au crédit (un crédit pour une réponse d’IA), avec une offre gratuite, une offre Starter et une offre Enterprise.",
			en: "AthenaHQ is a GEO platform billed in credits (one credit per AI answer), with a free plan, a Starter plan and an Enterprise plan.",
		},
		column: {
			price: {
				fr: "Essential gratuit (300 crédits) ; Starter 295 $/mois (3 600 crédits, −17 % en annuel) ; Enterprise sur devis.",
				en: "Essential free (300 credits); Starter $295/month (3,600 credits, 17% off annually); Enterprise on quote.",
			},
			free: { fr: "Offre Essential gratuite avec 300 crédits.", en: "Free Essential plan with 300 credits." },
			engines: {
				fr: "11 en Starter : ChatGPT, Perplexity, AI Overviews, AI Mode, Gemini, Claude, Copilot, Grok, DeepSeek, Meta AI et Mistral ; d’autres sur demande.",
				en: "11 on Starter: ChatGPT, Perplexity, AI Overviews, AI Mode, Gemini, Claude, Copilot, Grok, DeepSeek, Meta AI and Mistral; more on request.",
			},
			geo: {
				fr: "Niveau pays en Starter ; multirégion et multilingue en Enterprise.",
				en: "Country level on Starter; multi-region and multi-language on Enterprise.",
			},
			prompts: {
				fr: "Thèmes, prompts et concurrents illimités ; la consommation se fait en crédits.",
				en: "Unlimited topics, prompts and competitors; usage is drawn from credits.",
			},
			agency: { fr: "Utilisateurs illimités.", en: "Unlimited users." },
			action: {
				fr: "Actions on-page et off-page, agent d’optimisation de contenus, intégration Shopify et Webflow.",
				en: "On-page and off-page actions, content optimization agent, Shopify and Webflow integration.",
			},
			enterprise: {
				fr: "SSO SAML et OIDC, journal d’audit, revue des affirmations (Enterprise) ; API en option sur Starter.",
				en: "SAML and OIDC SSO, audit log, claim review (Enterprise); API as an add-on on Starter.",
			},
			currency: { fr: "Prix affichés en dollars.", en: "Prices shown in US dollars." },
		},
		better: [
			{
				fr: "Tous les moteurs de l’offre Starter suivis en même temps (11), là où Mentazia en suit 4 au choix par marque.",
				en: "All 11 Starter engines tracked at once, where Mentazia tracks 4 of your choice per brand.",
			},
			{
				fr: "Prompts et concurrents illimités : on paie à la réponse, pas au prompt.",
				en: "Unlimited prompts and competitors: you pay per answer, not per prompt.",
			},
			{
				fr: "SSO SAML/OIDC et journal d’audit en Enterprise.",
				en: "SAML/OIDC SSO and audit log on Enterprise.",
			},
		],
		mentaziaEdge: [
			{
				fr: "Des offres payantes à partir de 29 $ par mois, sous l’offre Starter d’AthenaHQ à 295 $.",
				en: "Paid plans from $29 a month, below AthenaHQ’s $295 Starter.",
			},
			SHARED_EDGE.cfa,
			SHARED_EDGE.french,
			{
				fr: "Des connexions au-delà de Shopify et Webflow : WordPress, Ghost, GitHub et webhook signé.",
				en: "Site connections beyond Shopify and Webflow: WordPress, Ghost, GitHub and a signed webhook.",
			},
			SHARED_EDGE.agency,
		],
		bestFor: {
			fr: "Une équipe qui veut couvrir 11 moteurs en même temps et payer à la réponse.",
			en: "A team that wants 11 engines at once and to pay per answer.",
		},
		mentaziaBestFor: {
			fr: "Une marque au budget serré ou une agence francophone qui veut des prix fixes, en FCFA ou en euros.",
			en: "A budget-conscious brand or a French-speaking agency that wants fixed prices, in CFA francs or euros.",
		},
		faq: [
			{
				q: { fr: "Lequel a une offre gratuite ?", en: "Which one has a free plan?" },
				a: {
					fr: "Les deux. AthenaHQ Essential donne 300 crédits ; Mentazia Free suit une marque sur 10 prompts dans ChatGPT chaque semaine, sans carte.",
					en: "Both. AthenaHQ Essential gives 300 credits; Mentazia Free tracks one brand on 10 prompts in ChatGPT weekly, with no card.",
				},
			},
			{
				q: { fr: "Comment comparer crédits et prompts ?", en: "How do credits compare with prompts?" },
				a: {
					fr: "Chez AthenaHQ, un crédit correspond à une réponse d’IA. Chez Mentazia, l’offre fixe un nombre de prompts, de plateformes et de relevés par jour : le volume de réponses découle de ces trois chiffres.",
					en: "At AthenaHQ, one credit is one AI answer. At Mentazia, the plan sets a number of prompts, platforms and daily readings: answer volume follows from those three figures.",
				},
			},
			newcomerFaq("AthenaHQ"),
		],
	},
	{
		id: "scrunch",
		name: "Scrunch",
		site: "https://scrunch.com",
		sources: [{ label: "Scrunch — Pricing", url: "https://scrunch.com/pricing" }],
		keyword: { fr: "mentazia vs scrunch", en: "mentazia vs scrunch" },
		intro: {
			fr: "Scrunch est une plateforme de visibilité dans les IA avec une offre Core à prix public et une offre Enterprise, qui met en avant les personas, la vérification des pages et une expérience dédiée aux agents IA (Agent Pages).",
			en: "Scrunch is an AI visibility platform with a publicly priced Core plan and an Enterprise plan, highlighting personas, page fact-checking and a dedicated experience for AI agents (Agent Pages).",
		},
		column: {
			price: {
				fr: "Core 250 $/mois ; Enterprise sur devis, facturé à l’année.",
				en: "Core $250/month; Enterprise on quote, billed yearly.",
			},
			free: { fr: "Essai gratuit de 7 jours.", en: "7-day free trial." },
			engines: {
				fr: "8 en Core : ChatGPT, Perplexity, Gemini, Google AIO, Google AI Mode, Copilot, Grok, Meta AI ; Claude en option en Enterprise.",
				en: "8 on Core: ChatGPT, Perplexity, Gemini, Google AIO, Google AI Mode, Copilot, Grok, Meta AI; Claude as an Enterprise add-on.",
			},
			geo: { fr: "Personas, pays et langues au choix.", en: "Any personas, countries and languages." },
			prompts: {
				fr: "15 000 réponses par mois, 1 marque, 5 concurrents (Core).",
				en: "15,000 answers a month, 1 brand, 5 competitors (Core).",
			},
			agency: { fr: "5 sièges en Core, illimités en Enterprise.", en: "5 seats on Core, unlimited on Enterprise." },
			action: {
				fr: "10 pages optimisées et 10 pages générées par mois, 100 pages vérifiées (Core) ; Agent Pages pour les agents IA (Enterprise) ; MCP.",
				en: "10 pages optimized and 10 generated a month, 100 fact-checked pages (Core); Agent Pages for AI agents (Enterprise); MCP.",
			},
			enterprise: {
				fr: "SSO SAML/OIDC, API et Data Studio en Enterprise ; SSO Google en Core.",
				en: "SAML/OIDC SSO, API and Data Studio on Enterprise; Google SSO on Core.",
			},
			currency: { fr: "Prix affichés en dollars.", en: "Prices shown in US dollars." },
		},
		better: [
			{
				fr: "Personas au choix dès l’offre Core, pour mesurer selon le profil de l’acheteur.",
				en: "Personas on the Core plan, to measure by buyer profile.",
			},
			{
				fr: "8 moteurs suivis ensemble dès Core, contre 4 au choix par marque chez Mentazia.",
				en: "8 engines tracked together on Core, versus 4 of your choice per brand at Mentazia.",
			},
			{
				fr: "Un accompagnement Enterprise affiché : responsable de compte dédié, revues de stratégie, reporting pour la direction.",
				en: "Enterprise support on the page: dedicated customer success manager, strategy reviews, executive reporting.",
			},
		],
		mentaziaEdge: [
			{
				fr: "Claude suivi dès l’offre Basic, sans option Enterprise.",
				en: "Claude tracked from the Basic plan, with no Enterprise add-on.",
			},
			{
				fr: "Une version IA des pages servie aux agents depuis votre CDN (Mentazia Edge), incluse dès les offres payantes.",
				en: "An AI version of your pages served to agents from your CDN (Mentazia Edge), included from the paid plans.",
			},
			SHARED_EDGE.free,
			SHARED_EDGE.cfa,
			SHARED_EDGE.agency,
		],
		bestFor: {
			fr: "Une marque qui veut des personas et une équipe dédiée, et qui peut s’engager sur l’année en Enterprise.",
			en: "A brand that wants personas and a dedicated team, and can commit yearly on Enterprise.",
		},
		mentaziaBestFor: {
			fr: "Une marque francophone qui veut suivre Claude sans option, servir les agents IA depuis son CDN et payer au mois.",
			en: "A French-speaking brand that wants Claude without an add-on, to serve AI agents from its CDN and pay monthly.",
		},
		faq: [
			{
				q: { fr: "Scrunch suit-il Claude ?", en: "Does Scrunch track Claude?" },
				a: {
					fr: "Selon sa page tarifs, Claude n’est pas disponible en Core et s’ajoute en option en Enterprise. Mentazia propose Claude parmi les plateformes au choix dès l’offre Basic.",
					en: "Per its pricing page, Claude is not available on Core and is an Enterprise add-on. Mentazia offers Claude among the platforms you can pick from the Basic plan.",
				},
			},
			{
				q: {
					fr: "Qu’est-ce qu’Agent Pages et y a-t-il un équivalent ?",
					en: "What is Agent Pages, and is there an equivalent?",
				},
				a: {
					fr: "Scrunch décrit Agent Pages comme une expérience optimisée servie aux agents IA, en Enterprise. Mentazia Edge sert aux robots des IA une version claire de vos pages, validée par vous, depuis Cloudflare, Vercel, Netlify, Fastly ou votre serveur.",
					en: "Scrunch describes Agent Pages as an optimized experience served to AI agents, on Enterprise. Mentazia Edge serves AI crawlers a clean version of your pages, approved by you, from Cloudflare, Vercel, Netlify, Fastly or your server.",
				},
			},
			newcomerFaq("Scrunch"),
		],
	},
	{
		id: "otterly",
		name: "Otterly.AI",
		site: "https://otterly.ai",
		sources: [
			{ label: "Otterly.AI — Pricing", url: "https://otterly.ai/pricing" },
			{ label: "Otterly.AI — Home", url: "https://otterly.ai/" },
		],
		keyword: { fr: "mentazia vs otterly", en: "mentazia vs otterly" },
		intro: {
			fr: "Otterly.AI est un outil de suivi de la visibilité dans les IA, accessible dès 29 € par mois, avec audit GEO, recommandations, API et MCP selon les offres.",
			en: "Otterly.AI is an AI visibility tracker starting at €29 a month, with a GEO audit, recommendations, API and MCP depending on the plan.",
		},
		column: {
			price: {
				fr: "Lite 29 €/mois, Standard 189 €, Premium 489 €, Enterprise sur devis (−15 % en annuel).",
				en: "Lite €29/month, Standard €189, Premium €489, Enterprise on quote (15% off annually).",
			},
			free: {
				fr: "Essai gratuit de 7 jours sans carte bancaire.",
				en: "7-day free trial with no credit card.",
			},
			engines: {
				fr: "4 moteurs sur 11 selon les fiches d’offres (dont ChatGPT, AI Overviews, Perplexity, AI Mode, Gemini, Bing AI Mode, Claude, Grok, Meta AI, Naver, DeepSeek) ; illimité en Enterprise.",
				en: "4 of 11 engines per the plan cards (including ChatGPT, AI Overviews, Perplexity, AI Mode, Gemini, Bing AI Mode, Claude, Grok, Meta AI, Naver, DeepSeek); unlimited on Enterprise.",
			},
			geo: {
				fr: "Marques, concurrents, pays et membres illimités sur toutes les offres.",
				en: "Unlimited brands, competitors, countries and team members on every plan.",
			},
			prompts: {
				fr: "16 prompts (2 000 crédits) en Lite, 120 en Standard, 403 en Premium.",
				en: "16 prompts (2,000 credits) on Lite, 120 on Standard, 403 on Premium.",
			},
			agency: { fr: "Espaces de travail illimités dès Standard.", en: "Unlimited workspaces from Standard." },
			action: {
				fr: "Audit GEO (explorabilité et contenu), recommandations, analyse des agents, API et MCP et connecteur Data Studio dès Standard.",
				en: "GEO audit (crawlability and content), recommendations, agent analytics, API, MCP and Data Studio connector from Standard.",
			},
			enterprise: {
				fr: "SSO et conformité d’entreprise (Enterprise).",
				en: "SSO and enterprise compliance (Enterprise).",
			},
			currency: { fr: "Dollars ou euros, hors taxes.", en: "US dollars or euros, excluding tax." },
		},
		better: [
			{
				fr: "Un essai gratuit de 7 jours sans carte bancaire.",
				en: "A 7-day free trial with no credit card.",
			},
			{
				fr: "Marques, concurrents et pays illimités sur toutes les offres : pratique pour comparer beaucoup de marchés.",
				en: "Unlimited brands, competitors and countries on every plan: handy to compare many markets.",
			},
			{
				fr: "Une base d’utilisateurs revendiquée de plus de 40 000 professionnels et des distinctions affichées sur son site (dont Gartner Cool Vendor 2025).",
				en: "A claimed base of 40,000+ marketing professionals and recognitions shown on its site (including Gartner Cool Vendor 2025).",
			},
			{
				fr: "Naver parmi les moteurs proposés.",
				en: "Naver among the available engines.",
			},
		],
		mentaziaEdge: [
			{
				fr: "Une offre Starter au même niveau de prix (29 $) avec 50 prompts suivis chaque jour, et une offre Free permanente.",
				en: "A Starter plan at the same price point ($29) with 50 prompts tracked daily, and a permanent Free plan.",
			},
			SHARED_EDGE.apply,
			SHARED_EDGE.accuracy,
			SHARED_EDGE.cfa,
			SHARED_EDGE.agency,
		],
		bestFor: {
			fr: "Une équipe qui veut comparer de nombreux pays et marques à petit prix, et tester d’abord sans carte.",
			en: "A team that wants to compare many countries and brands at a low price, and try first with no card.",
		},
		mentaziaBestFor: {
			fr: "Une marque qui veut plus de prompts quotidiens à l’entrée de gamme et appliquer les corrections directement sur son site.",
			en: "A brand that wants more daily prompts at the entry level and to apply fixes directly on its site.",
		},
		faq: [
			{
				q: { fr: "Lequel est le moins cher ?", en: "Which is cheaper?" },
				a: {
					fr: "Les entrées de gamme se valent (29 € chez Otterly.AI, 29 $ chez Mentazia). Otterly.AI Lite inclut 16 prompts sur 4 moteurs ; Mentazia Starter suit 50 prompts chaque jour sur ChatGPT, et l’offre Basic à 99 $ passe à 4 plateformes au choix.",
					en: "Entry prices are similar (€29 at Otterly.AI, $29 at Mentazia). Otterly.AI Lite includes 16 prompts on 4 engines; Mentazia Starter tracks 50 prompts daily on ChatGPT, and the $99 Basic plan moves to 4 platforms of your choice.",
				},
			},
			{
				q: { fr: "Les deux ont-ils un audit GEO ?", en: "Do both have a GEO audit?" },
				a: {
					fr: "Oui. Otterly.AI propose un audit d’explorabilité et de contenu. L’audit de Mentazia vérifie 14 robots IA, le contenu lisible sans JavaScript, le sitemap, llms.txt et les données structurées, et fournit les fichiers corrigés ; il est aussi gratuit sans compte.",
					en: "Yes. Otterly.AI offers a crawlability and content audit. Mentazia’s audit checks 14 AI crawlers, content readable without JavaScript, the sitemap, llms.txt and structured data, and provides fixed files; it is also free with no account.",
				},
			},
			newcomerFaq("Otterly.AI"),
		],
	},
	{
		id: "ahrefs-brand-radar",
		name: "Ahrefs Brand Radar",
		site: "https://ahrefs.com/brand-radar",
		sources: [{ label: "Ahrefs — Brand Radar", url: "https://ahrefs.com/brand-radar" }],
		keyword: { fr: "mentazia vs ahrefs brand radar", en: "mentazia vs ahrefs brand radar" },
		intro: {
			fr: "Brand Radar est l’outil d’Ahrefs pour suivre la présence d’une marque dans les réponses des IA. Il combine un index de prompts issus de recherches réelles et des prompts personnalisés, dans l’écosystème SEO d’Ahrefs.",
			en: "Brand Radar is Ahrefs’ tool to track a brand’s presence in AI answers. It combines an index of search-backed prompts with custom prompts, inside the Ahrefs SEO ecosystem.",
		},
		column: {
			price: {
				fr: "Custom Prompts dès 50 $/mois ; AI Visibility Index dès 199 $/mois (2 500 vérifications, puis 0,02 $ l’unité), hors taxes.",
				en: "Custom Prompts from $50/month; AI Visibility Index from $199/month (2,500 checks, then $0.02 each), excluding tax.",
			},
			free: {
				fr: "Custom Prompts inclus avec un quota quotidien dans les offres Ahrefs payantes à partir de Lite.",
				en: "Custom Prompts included with a daily quota in paid Ahrefs plans from Lite.",
			},
			engines: {
				fr: "AI Overviews, AI Mode, ChatGPT, Gemini et Perplexity ; Claude avec Custom Prompts.",
				en: "AI Overviews, AI Mode, ChatGPT, Gemini and Perplexity; Claude with Custom Prompts.",
			},
			geo: NOT_STATED,
			prompts: {
				fr: "Index de plus de 618 millions de prompts ; Custom Prompts de 5 à 20 prompts selon le palier.",
				en: "Index of 618 million+ prompts; Custom Prompts from 5 to 20 prompts by tier.",
			},
			agency: NOT_STATED,
			action: {
				fr: "Lié aux données SEO d’Ahrefs ; YouTube, TikTok, Reddit et demande de recherche pour les clients Ahrefs.",
				en: "Tied to Ahrefs SEO data; YouTube, TikTok, Reddit and search demand for Ahrefs customers.",
			},
			enterprise: { fr: "Palier Enterprise dès 2 500 vérifications.", en: "Enterprise tier from 2,500 checks." },
			currency: { fr: "Dollars, hors taxes.", en: "US dollars, excluding tax." },
		},
		better: [
			{
				fr: "Un index de plus de 618 millions de prompts : on voit sa visibilité sans écrire ses propres questions.",
				en: "An index of 618 million+ prompts: you see your visibility without writing your own questions.",
			},
			{
				fr: "L’intégration avec les données SEO, backlinks et réseaux sociaux d’Ahrefs pour une équipe déjà cliente.",
				en: "Integration with Ahrefs’ SEO, backlink and social data for a team that is already a customer.",
			},
			{
				fr: "Une marque établie dans le référencement, quand Mentazia débute.",
				en: "An established SEO brand, while Mentazia is just starting.",
			},
		],
		mentaziaEdge: [
			{
				fr: "Des relevés localisés dans 230 pays, avec le pays et la langue gardés pour chaque réponse.",
				en: "Readings localized in 230 countries, with the country and language kept for every answer.",
			},
			{
				fr: "Copilot, Mistral, DeepSeek, Qwen, Kimi, Grok et Meta parmi les plateformes proposées.",
				en: "Copilot, Mistral, DeepSeek, Qwen, Kimi, Grok and Meta among the available platforms.",
			},
			SHARED_EDGE.apply,
			SHARED_EDGE.cfa,
			SHARED_EDGE.french,
		],
		bestFor: {
			fr: "Une équipe déjà sur Ahrefs qui veut une vue d’ensemble de la visibilité IA sans rédiger ses prompts.",
			en: "A team already on Ahrefs that wants an overview of AI visibility without writing prompts.",
		},
		mentaziaBestFor: {
			fr: "Une marque qui veut suivre ses propres questions, dans son pays et sa langue, et passer aux corrections.",
			en: "A brand that wants to track its own questions, in its country and language, and move on to fixes.",
		},
		faq: [
			{
				q: {
					fr: "Faut-il un abonnement Ahrefs pour Brand Radar ?",
					en: "Do you need an Ahrefs subscription for Brand Radar?",
				},
				a: {
					fr: "La page ne le dit pas clairement : les Custom Prompts sont inclus dans les offres Ahrefs payantes dès Lite, et les liens d’inscription passent par une offre Ahrefs avec l’option Brand Radar. Vérifiez auprès d’Ahrefs avant d’acheter.",
					en: "The page does not say clearly: Custom Prompts are included in paid Ahrefs plans from Lite, and sign-up links go through an Ahrefs plan with the Brand Radar add-on. Check with Ahrefs before buying.",
				},
			},
			{
				q: { fr: "Peut-on utiliser les deux ?", en: "Can you use both?" },
				a: {
					fr: "Oui. Brand Radar donne une vue large à partir de son index ; Mentazia suit vos questions précises chaque jour dans votre pays et vous aide à corriger votre site.",
					en: "Yes. Brand Radar gives a broad view from its index; Mentazia tracks your exact questions daily in your country and helps you fix your site.",
				},
			},
			newcomerFaq("Ahrefs"),
		],
	},
	{
		id: "semrush-ai-toolkit",
		name: "Semrush AI Visibility Toolkit",
		site: "https://www.semrush.com",
		sources: [
			{
				label: "Semrush Knowledge Base — AI Visibility Toolkit",
				url: "https://www.semrush.com/kb/1493-ai-visibility-toolkit",
			},
		],
		keyword: { fr: "mentazia vs semrush ai toolkit", en: "mentazia vs semrush ai toolkit" },
		intro: {
			fr: "La boîte à outils IA de Semrush, appelée AI Visibility Toolkit dans sa documentation, montre comment une marque et ses concurrents apparaissent dans les réponses des IA. Elle s’ajoute à l’abonnement SEO ou s’achète dans le forfait Semrush One.",
			en: "Semrush’s AI toolkit, called the AI Visibility Toolkit in its documentation, shows how a brand and its competitors appear in AI answers. It is added to the SEO subscription or bought in the Semrush One bundle.",
		},
		column: {
			price: {
				fr: "99 $/mois ; 50 prompts supplémentaires pour 60 $/mois.",
				en: "$99/month; 50 extra prompts for $60/month.",
			},
			free: { fr: "Pas d’essai gratuit.", en: "No free trial." },
			engines: {
				fr: "Suivi de prompts : Google AI Mode et ChatGPT.",
				en: "Prompt tracking: Google AI Mode and ChatGPT.",
			},
			geo: {
				fr: "Suivi de prompts dans plus de 220 pays et territoires ; 42 pays pour les rapports de visibilité et de concurrence.",
				en: "Prompt tracking in 220+ countries and territories; 42 countries for visibility and competitor reports.",
			},
			prompts: {
				fr: "25 prompts suivis (50 à 200 avec Semrush One).",
				en: "25 tracked prompts (50 to 200 with Semrush One).",
			},
			agency: NOT_STATED,
			action: {
				fr: "Intégré à l’écosystème SEO de Semrush (recherche de prompts, analyse des concurrents).",
				en: "Part of the Semrush SEO ecosystem (prompt research, competitor analysis).",
			},
			enterprise: NOT_STATED,
			currency: { fr: "Dollars.", en: "US dollars." },
		},
		better: [
			{
				fr: "Tout dans le même outil que votre SEO si votre équipe utilise déjà Semrush.",
				en: "Everything in the same tool as your SEO if your team already uses Semrush.",
			},
			{
				fr: "Des rapports de recherche de prompts et de concurrence sur 42 pays, sans écrire ses prompts.",
				en: "Prompt research and competitor reports across 42 countries, without writing prompts.",
			},
			{
				fr: "Un éditeur établi, quand Mentazia débute.",
				en: "An established vendor, while Mentazia is just starting.",
			},
		],
		mentaziaEdge: [
			{
				fr: "Au même prix (99 $, offre Basic) : 50 prompts sur 4 plateformes au choix, relevés 4 fois par jour.",
				en: "At the same price ($99, Basic plan): 50 prompts on 4 platforms of your choice, read 4 times a day.",
			},
			{
				fr: "Gemini, Claude, Copilot, AI Overviews et d’autres moteurs en plus de ChatGPT et AI Mode.",
				en: "Gemini, Claude, Copilot, AI Overviews and more engines beyond ChatGPT and AI Mode.",
			},
			SHARED_EDGE.free,
			SHARED_EDGE.apply,
			SHARED_EDGE.cfa,
		],
		bestFor: {
			fr: "Une équipe déjà abonnée à Semrush qui veut un premier suivi de ChatGPT et AI Mode dans le même outil.",
			en: "A team already on Semrush that wants first tracking of ChatGPT and AI Mode in the same tool.",
		},
		mentaziaBestFor: {
			fr: "Une marque qui veut suivre plus de moteurs et plus de prompts pour le même budget, avec un plan d’action.",
			en: "A brand that wants more engines and more prompts for the same budget, with an action plan.",
		},
		faq: [
			{
				q: {
					fr: "Quels moteurs le suivi de prompts de Semrush couvre-t-il ?",
					en: "Which engines does Semrush’s prompt tracking cover?",
				},
				a: {
					fr: "Selon sa documentation : Google AI Mode et ChatGPT. Mentazia propose aussi Gemini, Claude, Copilot, AI Overviews, Perplexity, Mistral, DeepSeek, Qwen, Kimi, Grok et Meta.",
					en: "Per its documentation: Google AI Mode and ChatGPT. Mentazia also offers Gemini, Claude, Copilot, AI Overviews, Perplexity, Mistral, DeepSeek, Qwen, Kimi, Grok and Meta.",
				},
			},
			{
				q: { fr: "Faut-il un abonnement Semrush ?", en: "Do you need a Semrush subscription?" },
				a: {
					fr: "La documentation ne dit pas qu’il est obligatoire : la boîte à outils s’ajoute à un abonnement SEO annuel ou se prend dans Semrush One.",
					en: "The documentation does not say it is required: the toolkit is added to an annual SEO subscription or taken within Semrush One.",
				},
			},
			newcomerFaq("Semrush"),
		],
	},
];

export function competitorById(id: string): Competitor {
	const found = COMPETITORS.find((competitor) => competitor.id === id);
	if (!found) throw new Error(`Unknown competitor ${id}`);
	return found;
}
