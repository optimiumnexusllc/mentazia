/**
 * The AI engines the public site says Mentazia tracks, read from the plan
 * catalog so a page can never name an engine the product does not sell or
 * announce a count that differs from it.
 */

import { getModelMeta, KNOWN_MODELS } from "@workspace/config/models";
import { CLOUD_PLATFORMS, PLAN_KEYS, PLANS, STANDARD_PLATFORM_MENU, sellsPremium } from "@workspace/config/plans";
import type { Localized } from "./paths";

type Locale = "fr" | "en";

/** Names readers know better than the catalog's labels. */
const PUBLIC_LABELS: Record<string, string> = { "google-ai-overview": "Google AI Overviews", meta: "Meta AI" };

export function engineLabel(model: string): string {
	return PUBLIC_LABELS[model] ?? getModelMeta(model).label;
}

/** Every engine Mentazia Cloud sells, picked or grounded, in catalog order. */
export const TRACKED_ENGINE_IDS: readonly string[] = Object.keys(CLOUD_PLATFORMS);

export const ENGINE_COUNT = TRACKED_ENGINE_IDS.length;

/** Read on their public interface, as a user sees them. */
export const INTERFACE_ENGINE_IDS: readonly string[] = TRACKED_ENGINE_IDS.filter(
	(model) => CLOUD_PLATFORMS[model].access === "scraped",
);

/** Called through the model's API, so the answer may differ from the consumer app's. */
export const API_ENGINE_IDS: readonly string[] = TRACKED_ENGINE_IDS.filter(
	(model) => !INTERFACE_ENGINE_IDS.includes(model),
);

/** Engines a brand picks from on the multi-engine plans. */
export const PICKABLE_ENGINE_IDS: readonly string[] = STANDARD_PLATFORM_MENU;

/** Engines sold only in their web-search version, from the premium tier. */
export const GROUNDED_ONLY_ENGINE_IDS: readonly string[] = TRACKED_ENGINE_IDS.filter(
	(model) => !PICKABLE_ENGINE_IDS.includes(model),
);

/** Engines the product knows but no longer sells, such as one whose interface went behind a login. */
export const UNTRACKED_ENGINE_IDS: readonly string[] = Object.keys(KNOWN_MODELS).filter(
	(model) => !TRACKED_ENGINE_IDS.includes(model),
);

const MULTI_ENGINE_PLAN = PLANS[PLAN_KEYS.find((key) => PLANS[key].platformMenu.length > 1) ?? "basic"];
const FIRST_GROUNDED_PLAN = PLANS[PLAN_KEYS.find((key) => sellsPremium(PLANS[key])) ?? "pro"];

export const PICKS_PER_BRAND = MULTI_ENGINE_PLAN.platformPicks;

export function listEngines(models: readonly string[], locale: Locale): string {
	return new Intl.ListFormat(locale, { type: "conjunction" }).format(models.map(engineLabel));
}

/** « dont 10 au choix, 4 par marque dès l’offre Basic ; Grok, Meta et Perplexity en version avec recherche web à partir de l’offre Pro » */
export function enginesNuance(locale: Locale): string {
	const grounded = listEngines(GROUNDED_ONLY_ENGINE_IDS, locale);
	return locale === "fr"
		? `dont ${PICKABLE_ENGINE_IDS.length} au choix, ${PICKS_PER_BRAND} par marque dès l’offre ${MULTI_ENGINE_PLAN.name} ; ${grounded} en version avec recherche web à partir de l’offre ${FIRST_GROUNDED_PLAN.name}`
		: `${PICKABLE_ENGINE_IDS.length} of them to choose from, ${PICKS_PER_BRAND} per brand from the ${MULTI_ENGINE_PLAN.name} plan; ${grounded} in their web-search version from the ${FIRST_GROUNDED_PLAN.name} plan`;
}

/** The full sentence: count, every engine, and what the plan decides. */
export function enginesSentence(locale: Locale): string {
	const all = listEngines(TRACKED_ENGINE_IDS, locale);
	return locale === "fr"
		? `${ENGINE_COUNT} IA : ${all}, ${enginesNuance("fr")}.`
		: `${ENGINE_COUNT} AI engines: ${all}, ${enginesNuance("en")}.`;
}

export const ENGINES_SENTENCE: Localized = { fr: enginesSentence("fr"), en: enginesSentence("en") };

const capitalized = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** The nuance as a sentence of its own, under a list of the engines. */
export const ENGINES_NOTE: Localized = {
	fr: `${capitalized(enginesNuance("fr"))}.`,
	en: `${capitalized(enginesNuance("en"))}.`,
};

/** « 13 IA suivies, selon l’offre » */
export const ENGINE_COUNT_LABEL: Localized = {
	fr: `${ENGINE_COUNT} IA suivies, selon l’offre`,
	en: `${ENGINE_COUNT} AI engines tracked, by plan`,
};

/** A short list for running text: the best-known engines, then "and more". */
const HEADLINE_ENGINE_IDS = ["chatgpt", "gemini", "claude", "perplexity", "google-ai-mode", "bing-ai-mode"].filter(
	(model) => TRACKED_ENGINE_IDS.includes(model),
);

export const ENGINES_SHORT: Localized = {
	fr: `${HEADLINE_ENGINE_IDS.map(engineLabel).join(", ")} et d’autres`,
	en: `${HEADLINE_ENGINE_IDS.map(engineLabel).join(", ")} and more`,
};

/** Engines Mentazia sells that a competitor's list lacks, split by how a brand gets them. */
export function enginesBeyond(theirs: readonly string[], locale: Locale): string {
	const missing = (models: readonly string[]) => models.filter((model) => !theirs.includes(model));
	const picked = missing(PICKABLE_ENGINE_IDS);
	const grounded = missing(GROUNDED_ONLY_ENGINE_IDS);
	const parts: string[] = [];
	if (picked.length > 0) {
		parts.push(
			locale === "fr"
				? `${listEngines(picked, "fr")} au choix dès l’offre ${MULTI_ENGINE_PLAN.name}`
				: `${listEngines(picked, "en")} to choose from on the ${MULTI_ENGINE_PLAN.name} plan`,
		);
	}
	if (grounded.length > 0) {
		parts.push(
			locale === "fr"
				? `${listEngines(grounded, "fr")} en version avec recherche web à partir de l’offre ${FIRST_GROUNDED_PLAN.name}`
				: `${listEngines(grounded, "en")} in their web-search version from the ${FIRST_GROUNDED_PLAN.name} plan`,
		);
	}
	return parts.join(locale === "fr" ? " ; " : "; ");
}

/** Placeholders the Markdown articles may use, so their figures follow the catalog. */
export function engineTokens(locale: Locale): Record<string, string> {
	return {
		"{{ENGINE_COUNT}}": String(ENGINE_COUNT),
		"{{PICKABLE_ENGINE_COUNT}}": String(PICKABLE_ENGINE_IDS.length),
		"{{ENGINES_NUANCE}}": enginesNuance(locale),
		"{{ENGINES_LIST}}": listEngines(TRACKED_ENGINE_IDS, locale),
	};
}

export function fillEngineTokens(text: string, locale: Locale): string {
	return Object.entries(engineTokens(locale)).reduce((out, [token, value]) => out.replaceAll(token, value), text);
}
