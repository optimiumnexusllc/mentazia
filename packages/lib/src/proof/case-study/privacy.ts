/**
 * What keeps a published case study from naming more than the brand agreed to. Action titles come only from
 * fixed wording (the Kit catalog or a label per kind of change), never from text stored with the change, and a
 * study is checked against the brand's name, sites and competitors before it goes public.
 */

import { KIT_CATALOG, recommendation } from "../../kit/catalog";
import { bareHost } from "../../search-engines/ranks";
import type { CaseStudyData, Localized } from "./build";

const KIND_TITLES: Readonly<Record<string, Localized>> = {
	jsonld: { fr: "Données structurées ajoutées au site", en: "Structured data added to the site" },
	faq: { fr: "FAQ publiée sur le site", en: "FAQ published on the site" },
	page: { fr: "Nouvelle page publiée", en: "New page published" },
	"page-update": { fr: "Page existante enrichie", en: "Existing page improved" },
	meta: { fr: "Titre et description d’une page revus", en: "Page title and description revised" },
	"llms-txt": { fr: "Fichier llms.txt publié", en: "llms.txt file published" },
	"robots-rules": { fr: "Règles robots.txt pour les robots IA", en: "robots.txt rules for AI crawlers" },
	redirect: { fr: "Redirection mise en place", en: "Redirect set up" },
	"local-business": { fr: "Fiche établissement structurée", en: "Structured local business listing" },
	"product-feed": { fr: "Flux produits publié", en: "Product feed published" },
	file: { fr: "Fichier publié sur le site", en: "File published on the site" },
};

export const GENERIC_ACTION_TITLE: Localized = {
	fr: "Changement appliqué sur le site",
	en: "Change applied to the site",
};
export const GENERIC_KIT_TITLE: Localized = { fr: "Action du Kit GEO", en: "GEO Kit action" };

const CHANNELS: Readonly<Record<string, string>> = {
	kit: "kit",
	wordpress: "WordPress",
	hosted: "Mentazia",
	manual: "manuel",
	edge: "Mentazia Edge",
	shopify: "Shopify",
	webflow: "Webflow",
	ghost: "Ghost",
	github: "GitHub",
	webhook: "webhook",
};

export function kitActionTitle(recommendationKey: string): Localized {
	return recommendation(recommendationKey)?.title ?? GENERIC_KIT_TITLE;
}

/** The public title of an applied change: its recommendation's catalog title, else a label for its kind. */
export function appliedActionTitle(kind: string, recommendationKey: string | null): Localized {
	const fromCatalog = recommendationKey ? recommendation(recommendationKey)?.title : undefined;
	return fromCatalog ?? KIND_TITLES[kind] ?? GENERIC_ACTION_TITLE;
}

export function actionChannel(channel: string): string {
	return CHANNELS[channel] ?? "autre";
}

const ALLOWED_TITLES = new Set(
	[
		...KIT_CATALOG.map((entry) => entry.title),
		...Object.values(KIND_TITLES),
		GENERIC_ACTION_TITLE,
		GENERIC_KIT_TITLE,
	].map((title) => `${title.fr}\u0000${title.en}`),
);

/** A stored study with every action title that is not fixed wording replaced, for studies built before titles were. */
export function sanitizeCaseStudy(data: CaseStudyData): CaseStudyData {
	return {
		...data,
		actions: data.actions.map((action) => ({
			date: action.date,
			title: ALLOWED_TITLES.has(`${action.title.fr}\u0000${action.title.en}`) ? action.title : GENERIC_ACTION_TITLE,
			channel: Object.values(CHANNELS).includes(action.channel) ? action.channel : "autre",
		})),
	};
}

export interface IdentifyingTerms {
	brandName: string;
	/** The brand's website and additional domains. */
	domains: readonly string[];
	competitors: ReadonlyArray<{ name: string; aliases: readonly string[]; domains: readonly string[] }>;
}

const MIN_TERM_LENGTH = 3;

/** Combining accents left by NFD: matches the accent of a decomposed "é", not the "e" before it. */
const ACCENTS = /[\u0300-\u036f]/g;
/** Runs of characters other than a-z and 0-9: matches ", " in "acme, banque", not "acme". */
const SEPARATORS = /[^a-z0-9]+/g;

/** Lowercase words without accents, padded with spaces so that a term matches whole words only. */
function normalize(text: string): string {
	return ` ${text.normalize("NFD").replace(ACCENTS, "").toLowerCase().replace(SEPARATORS, " ").trim()} `;
}

const MIN_SITE_LABEL_LENGTH = 4;

/** A site's host and, when distinctive enough, its name without the extension ("acme" for acme.example). */
function siteTerms(domain: string): string[] {
	const host = bareHost(domain);
	const labels = host.split(".");
	const name = labels.length >= 2 ? (labels[labels.length - 2] as string) : "";
	return name.length >= MIN_SITE_LABEL_LENGTH ? [host, name] : [host];
}

function termsFor(terms: IdentifyingTerms, naming: CaseStudyData["naming"]): string[] {
	const competitorTerms = terms.competitors.flatMap((competitor) => [
		competitor.name,
		...competitor.aliases,
		...competitor.domains.flatMap(siteTerms),
	]);
	const brandTerms = naming === "anonymized" ? [terms.brandName, ...terms.domains.flatMap(siteTerms)] : [];
	return [...new Set([...brandTerms, ...competitorTerms].map(normalize))].filter(
		(term) => term.trim().length >= MIN_TERM_LENGTH,
	);
}

function publishedTexts(data: CaseStudyData): string[] {
	const localized = (text: Localized) => [text.fr, text.en];
	return [
		data.displayName,
		...(data.naming === "anonymized" && data.website ? [data.website] : []),
		...localized(data.headline),
		...data.summary.flatMap(localized),
		...data.insufficientReasons.flatMap(localized),
		...data.actions.flatMap((action) => [...localized(action.title), action.channel]),
	];
}

/** True when the study's own wording names a competitor, or the brand or its sites while anonymized. */
export function namesWhatItMustNot(data: CaseStudyData, terms: IdentifyingTerms): boolean {
	const banned = termsFor(terms, data.naming);
	if (banned.length === 0) return false;
	return publishedTexts(data)
		.map(normalize)
		.some((text) => banned.some((term) => text.includes(term)));
}
