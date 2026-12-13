import { type AiLocale, isMarketLanguage, LANGUAGES, marketFor } from "../markets";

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

/**
 * What a consumer app already knows about its user and passes to the model, worded
 * so it neither names a brand nor asks for anything: the question stays the user's.
 */
export function localeInstruction(locale: AiLocale): string {
	const market = marketFor(locale.country);
	const place = market ? `${market.en} (${market.code})` : locale.country;
	const language = isMarketLanguage(locale.language) ? LANGUAGES[locale.language].en : locale.language;
	return `Context about the person asking, as their device reports it (not part of the question): approximate location ${place}; interface language ${language}.`;
}

const TRADITIONAL_CHINESE = new Set(["TW", "HK", "MO"]);

/**
 * Google's own `hl` for a market's language (searchapi.io/docs/parameters/google/hl):
 * Hebrew is still `iw`, and Chinese and Portuguese take a variant.
 */
export function googleLanguage(locale: AiLocale): string {
	if (locale.language === "he") return "iw";
	if (locale.language === "zh") return TRADITIONAL_CHINESE.has(locale.country) ? "zh-tw" : "zh-cn";
	if (locale.language === "pt") return locale.country === "BR" ? "pt-br" : "pt-pt";
	return locale.language;
}

/**
 * The language codes DataForSEO's Google SERP and AI Mode endpoints document
 * (docs.dataforseo.com/v3/serp/google/ai_mode/languages, read December 2026). A
 * language they don't list is read in English: a code they don't know fails the task.
 */
const DATAFORSEO_LANGUAGES = new Set(
	"ar bn bg ca hr cs da nl en fa fi fr de el he hi hu id it ja kn ko lt ms ml mr no pl ro ru sr sk sq es sv ta te th tr uk ur vi".split(
		" ",
	),
);

/**
 * Keyword volumes come from Google Ads, whose own languages are these
 * (developers.google.com/google-ads/api/data/codes-formats#languages, Hebrew as `he`).
 */
const GOOGLE_ADS_LANGUAGES = new Set(
	"ar bn bg ca zh hr cs da nl en et tl fi fr de el gu he hi hu is id it ja kn ko lv lt ms ml mr no fa pl pt pa ro ru sr sk sl es sv ta te th tr uk ur vi".split(
		" ",
	),
);

/** `serp` for positions, AI Mode and AI Overviews; `keywords` for Google Ads volumes. */
export function dataForSeoLanguage(locale: AiLocale, surface: "serp" | "keywords" = "serp"): string {
	if (locale.language === "zh") return TRADITIONAL_CHINESE.has(locale.country) ? "zh-TW" : "zh-CN";
	if (surface === "keywords") return GOOGLE_ADS_LANGUAGES.has(locale.language) ? locale.language : "en";
	if (locale.language === "pt") return "pt-BR";
	return DATAFORSEO_LANGUAGES.has(locale.language) ? locale.language : "en";
}

/**
 * Bing's markets (learn.microsoft.com/bing/search-apis/bing-web-search/reference/market-codes):
 * a language-country pair Bing serves, or null.
 */
const BING_MARKETS = new Set([
	"es-AR",
	"en-AU",
	"de-AT",
	"nl-BE",
	"fr-BE",
	"pt-BR",
	"en-CA",
	"fr-CA",
	"es-CL",
	"da-DK",
	"fi-FI",
	"fr-FR",
	"de-DE",
	"zh-HK",
	"en-IN",
	"en-ID",
	"it-IT",
	"ja-JP",
	"ko-KR",
	"en-MY",
	"es-MX",
	"nl-NL",
	"en-NZ",
	"no-NO",
	"zh-CN",
	"pl-PL",
	"en-PH",
	"ru-RU",
	"en-ZA",
	"es-ES",
	"sv-SE",
	"fr-CH",
	"de-CH",
	"zh-TW",
	"tr-TR",
	"en-GB",
	"en-US",
	"es-US",
]);

export function bingMarket(locale: AiLocale): string | null {
	const market = `${locale.language}-${locale.country}`;
	return BING_MARKETS.has(market) ? market : null;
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
