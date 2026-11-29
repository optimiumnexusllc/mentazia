/** The pillar guide "What is GEO?", in both languages. Plain data so the page, llms-full.txt and the FAQ schema share it. */

import type { Faq } from "./content";
import type { Localized } from "./paths";

export interface GuideSection {
	id: string;
	title: Localized;
	paragraphs: Localized[];
	bullets?: Localized[];
}

export const GUIDE_UPDATED = "2026-11-29";

export const GUIDE_TITLE: Localized = {
	fr: "Le GEO expliqué : comment être recommandé par ChatGPT, Gemini et Google AI",
	en: "GEO explained: how to get recommended by ChatGPT, Gemini and Google AI",
};

export const GUIDE_INTRO: Localized = {
	fr: "Le GEO (Generative Engine Optimization) est l’ensemble des actions qui rendent une marque visible et recommandée dans les réponses des intelligences artificielles. Ce guide explique comment les IA choisissent les marques qu’elles citent, et le plan concret pour y figurer.",
	en: "GEO (Generative Engine Optimization) is the set of actions that make a brand visible and recommended in AI answers. This guide explains how AI picks the brands it mentions, and the concrete plan to be one of them.",
};

export const GUIDE_SECTIONS: GuideSection[] = [
	{
		id: "definition",
		title: { fr: "Qu’est-ce que le GEO ?", en: "What is GEO?" },
		paragraphs: [
			{
				fr: "Quand quelqu’un demande à ChatGPT « quelle est la meilleure banque en ligne à Abidjan ? », l’IA ne renvoie pas dix liens : elle rédige une réponse et recommande quelques noms. Le GEO consiste à faire partie de ces noms, avec des informations exactes et un ton favorable.",
				en: "When someone asks ChatGPT “what is the best online bank in Abidjan?”, the AI doesn’t return ten links: it writes an answer and recommends a few names. GEO is about being one of those names, with accurate details and a favorable tone.",
			},
			{
				fr: "Le GEO s’applique à ChatGPT, Gemini, Claude, Perplexity, Microsoft Copilot, Google AI Overviews et Google AI Mode. On parle aussi d’AEO (Answer Engine Optimization) ou de LLMO.",
				en: "GEO applies to ChatGPT, Gemini, Claude, Perplexity, Microsoft Copilot, Google AI Overviews and Google AI Mode. It is also called AEO (Answer Engine Optimization) or LLMO.",
			},
		],
	},
	{
		id: "seo-vs-geo",
		title: { fr: "GEO et SEO : quelles différences ?", en: "GEO vs SEO: what’s different?" },
		paragraphs: [
			{
				fr: "Le SEO vise un bon classement dans une liste de liens ; le GEO vise une citation dans une réponse rédigée. Les deux se complètent : beaucoup d’assistants IA s’appuient sur des recherches web pour répondre, donc un bon référencement aide. Mais le GEO ajoute trois exigences.",
				en: "SEO aims for a good rank in a list of links; GEO aims for a mention in a written answer. They complement each other: many AI assistants run web searches to answer, so good SEO helps. But GEO adds three requirements.",
			},
		],
		bullets: [
			{
				fr: "Être lisible par les robots des IA, qui n’exécutent souvent pas JavaScript et respectent robots.txt.",
				en: "Be readable by AI crawlers, which often don’t run JavaScript and follow robots.txt.",
			},
			{
				fr: "Être cité par les sources tierces que les IA consultent : médias, comparateurs, annuaires, forums.",
				en: "Be cited by the third-party sources AI reads: media, comparison sites, directories, forums.",
			},
			{
				fr: "Présenter des faits clairs et vérifiables : ce que vous faites, pour qui, où, à quel prix.",
				en: "Present clear, checkable facts: what you do, for whom, where, at what price.",
			},
		],
	},
	{
		id: "how-ai-chooses",
		title: { fr: "Comment les IA choisissent les marques qu’elles citent", en: "How AI picks the brands it mentions" },
		paragraphs: [
			{
				fr: "Une IA combine ce qu’elle a appris pendant son entraînement et, de plus en plus, des recherches web faites au moment de la question. Pour répondre, elle lance souvent plusieurs recherches (le « query fan-out »), lit les pages trouvées et en retient les marques qui reviennent le plus souvent, dans les sources qu’elle juge fiables.",
				en: "An AI combines what it learned in training and, more and more, web searches run at question time. To answer, it often runs several searches (the “query fan-out”), reads the pages it finds and keeps the brands that come up most often in sources it trusts.",
			},
			{
				fr: "Conséquence pratique : votre visibilité dépend autant de ce que les autres disent de vous que de votre propre site.",
				en: "In practice, your visibility depends as much on what others say about you as on your own site.",
			},
		],
	},
	{
		id: "levers",
		title: { fr: "Les 7 leviers du GEO", en: "The 7 levers of GEO" },
		paragraphs: [
			{
				fr: "Par ordre d’impact habituel, du plus rapide au plus durable :",
				en: "In their usual order of impact, from quickest to most lasting:",
			},
		],
		bullets: [
			{
				fr: "Accès technique : ouvrir robots.txt aux robots IA de réponse, servir le contenu sans JavaScript, publier un sitemap et un llms.txt.",
				en: "Technical access: open robots.txt to answer crawlers, serve content without JavaScript, publish a sitemap and an llms.txt.",
			},
			{
				fr: "Données structurées : décrire l’organisation, les produits et les FAQ en schema.org (JSON-LD).",
				en: "Structured data: describe the organization, products and FAQs in schema.org (JSON-LD).",
			},
			{
				fr: "Pages qui répondent aux questions : une page claire par besoin, avec des faits, des chiffres et des comparaisons honnêtes.",
				en: "Pages that answer questions: one clear page per need, with facts, figures and honest comparisons.",
			},
			{
				fr: "Sources tierces : être présent dans les médias, comparateurs et annuaires que les IA citent dans votre secteur.",
				en: "Third-party sources: be present in the media, comparison sites and directories AI cites in your industry.",
			},
			{
				fr: "Cohérence de l’entité : le même nom, la même description et les mêmes informations partout (site, réseaux, annuaires).",
				en: "Entity consistency: the same name, description and details everywhere (site, social, directories).",
			},
			{
				fr: "Avis et réputation : les IA reprennent le ton des avis ; un sentiment négatif se propage dans leurs réponses.",
				en: "Reviews and reputation: AI echoes the tone of reviews; negative sentiment spreads into its answers.",
			},
			{
				fr: "Fraîcheur : dater et mettre à jour les contenus, car les IA qui cherchent sur le web privilégient les informations récentes.",
				en: "Freshness: date and update content, because AI that searches the web favors recent information.",
			},
		],
	},
	{
		id: "measure",
		title: { fr: "Comment mesurer sa visibilité dans les IA", en: "How to measure your visibility in AI" },
		paragraphs: [
			{
				fr: "Une seule question posée une fois ne prouve rien : les réponses des IA varient. Une mesure fiable pose les mêmes questions plusieurs fois par jour, à plusieurs moteurs, et suit quatre indicateurs : la visibilité (part des réponses qui vous citent), la part de voix face aux concurrents, le rang dans les listes et le sentiment.",
				en: "One question asked once proves nothing: AI answers vary. A reliable measure asks the same questions several times a day, to several engines, and tracks four indicators: visibility (share of answers mentioning you), share of voice versus competitors, rank in lists and sentiment.",
			},
			{
				fr: "Il faut aussi exclure les questions qui contiennent déjà votre nom : l’IA vous citera forcément, ce qui gonflerait les chiffres.",
				en: "You should also leave out questions that already contain your name: the AI will mention you anyway, which would inflate the numbers.",
			},
		],
	},
	{
		id: "plan",
		title: { fr: "Un plan GEO en 30 jours", en: "A 30-day GEO plan" },
		paragraphs: [
			{
				fr: "Semaine 1 : mesurez votre point de départ sur 20 à 50 questions et corrigez les blocages techniques. Semaine 2 : créez ou réécrivez les pages qui répondent aux questions où vous êtes absent. Semaine 3 : obtenez des citations dans les sources que les IA consultent. Semaine 4 : mesurez l’évolution, puis recommencez sur les questions suivantes.",
				en: "Week 1: measure your starting point on 20 to 50 questions and fix technical blockers. Week 2: create or rewrite the pages that answer the questions you’re missing from. Week 3: get cited in the sources AI reads. Week 4: measure the change, then repeat with the next questions.",
			},
			{
				fr: "Les effets d’une correction technique peuvent apparaître en quelques jours ; ceux du contenu et des sources tierces se construisent sur plusieurs semaines à plusieurs mois.",
				en: "A technical fix can show results within days; content and third-party sources build up over weeks to months.",
			},
		],
	},
];

export const GUIDE_FAQ: Faq[] = [
	{
		q: { fr: "Le GEO remplace-t-il le SEO ?", en: "Does GEO replace SEO?" },
		a: {
			fr: "Non. Le GEO s’appuie sur les bases du SEO (site rapide, contenu utile, liens de qualité) et ajoute ce qui compte pour les IA : accès des robots IA, faits vérifiables et présence dans les sources tierces.",
			en: "No. GEO builds on SEO basics (fast site, useful content, quality links) and adds what matters to AI: AI crawler access, checkable facts and presence in third-party sources.",
		},
	},
	{
		q: {
			fr: "Combien de temps faut-il pour apparaître dans ChatGPT ?",
			en: "How long does it take to show up in ChatGPT?",
		},
		a: {
			fr: "Cela dépend de votre point de départ et de la concurrence. Les corrections techniques agissent vite ; la réputation et les citations tierces prennent généralement plusieurs semaines à plusieurs mois.",
			en: "It depends on your starting point and the competition. Technical fixes work quickly; reputation and third-party citations usually take weeks to months.",
		},
	},
	{
		q: { fr: "Peut-on payer pour être cité par une IA ?", en: "Can you pay to be cited by an AI?" },
		a: {
			fr: "Les recommandations organiques des assistants IA ne s’achètent pas. Certains moteurs testent des emplacements publicitaires, distincts des réponses elles-mêmes.",
			en: "Organic recommendations from AI assistants can’t be bought. Some engines are testing ad placements, separate from the answers themselves.",
		},
	},
	{
		q: { fr: "Faut-il bloquer GPTBot dans robots.txt ?", en: "Should I block GPTBot in robots.txt?" },
		a: {
			fr: "C’est un choix. GPTBot sert à l’entraînement ; les robots qui répondent en direct (OAI-SearchBot, ChatGPT-User) sont distincts. Bloquer ces derniers empêche ChatGPT de vous citer dans ses réponses avec recherche.",
			en: "It’s a choice. GPTBot is for training; the crawlers that answer live (OAI-SearchBot, ChatGPT-User) are separate. Blocking those stops ChatGPT from citing you in its search-backed answers.",
		},
	},
];
