import { type AiLocale, marketFor } from "../markets";

export type { AiLocale };

/**
 * How a run honored the brand's market: the provider's own country setting, a
 * neutral note on where the user is (direct APIs with no such setting), or not
 * at all — the provider's default audience, usually the US.
 */
export type LocalizationMethod = "native" | "instruction" | "none";

export interface Localization {
	method: LocalizationMethod;
	/** Why a run fell back to "none". */
	note?: string;
}

/** What a target will most likely do for a market, for the settings page; "varies" when only the provider's live list can say. */
export type ExpectedLocalization = LocalizationMethod | "varies";

export const NATIVE: Localization = { method: "native" };
export const INSTRUCTED: Localization = { method: "instruction" };

export function unlocalized(note: string): Localization {
	return { method: "none", note };
}

const LANGUAGE_NAMES: Record<string, string> = { fr: "French", en: "English" };

/**
 * What a consumer app already knows about its user and passes to the model, worded
 * so it neither names a brand nor asks for anything: the question stays the user's.
 */
export function localeInstruction(locale: AiLocale): string {
	const market = marketFor(locale.country);
	const place = market ? `${market.en} (${market.code})` : locale.country;
	const language = LANGUAGE_NAMES[locale.language] ?? locale.language;
	return `Context about the person asking, as their device reports it (not part of the question): approximate location ${place}; interface language ${language}.`;
}

const LIST_TTL_MS = 24 * 60 * 60 * 1000;
const lists = new Map<string, { loadedAt: number; countries: Set<string> }>();

/**
 * A provider's live list of supported countries, kept a day. Null when the list
 * can't be read: the caller then tries the country and lets the provider refuse
 * it loudly rather than guessing.
 */
export async function supportedCountries(
	key: string,
	load: () => Promise<Iterable<string>>,
	now = Date.now(),
): Promise<Set<string> | null> {
	const cached = lists.get(key);
	if (cached && now - cached.loadedAt < LIST_TTL_MS) return cached.countries;
	try {
		const countries = new Set([...(await load())].map((code) => code.toUpperCase()));
		if (countries.size === 0) return null;
		lists.set(key, { loadedAt: now, countries });
		return countries;
	} catch (error) {
		console.warn(`[localization] couldn't read ${key} countries:`, error instanceof Error ? error.message : error);
		return null;
	}
}

export function clearCountryLists(): void {
	lists.clear();
}

/** What a run row records about its market, so answers read for different markets are never compared blind. */
export function runLocaleColumns(
	locale: AiLocale | undefined,
	localization: Localization | undefined,
): { aiCountry: string | null; aiLanguage: string | null; aiLocalization: LocalizationMethod | null } {
	if (!locale) return { aiCountry: null, aiLanguage: null, aiLocalization: null };
	return { aiCountry: locale.country, aiLanguage: locale.language, aiLocalization: localization?.method ?? "none" };
}
