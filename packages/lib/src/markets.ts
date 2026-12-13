/** Countries a brand can target, for keyword positions, demand and the AI answers read on its behalf. */

import {
	LANGUAGES,
	MARKET_DATA,
	MARKET_REGIONS,
	type MarketData,
	type MarketLanguage,
	type MarketRegion,
} from "./markets-data";

export { LANGUAGES, MARKET_REGIONS, type MarketLanguage, type MarketRegion };

export interface Market extends MarketData {
	/** The language answers are read in until the brand picks another. */
	language: MarketLanguage;
}

export const MARKETS: readonly Market[] = MARKET_DATA.map((market) => ({ ...market, language: market.languages[0] }));

const BY_CODE = new Map(MARKETS.map((market) => [market.code, market]));

/** Every language some market offers, as ISO 639-1 codes. */
export const MARKET_LANGUAGES = Object.keys(LANGUAGES) as [MarketLanguage, ...MarketLanguage[]];

/** Alphabetical, as the API documents them. */
export const MARKET_CODES = MARKETS.map((market) => market.code).sort() as [string, ...string[]];

export function marketFor(code: string | null | undefined): Market | undefined {
	return code ? BY_CODE.get(code.toUpperCase()) : undefined;
}

export function isMarketLanguage(value: string | null | undefined): value is MarketLanguage {
	return typeof value === "string" && Object.hasOwn(LANGUAGES, value);
}

/**
 * The languages offered for a market: its own first, then English and French, which
 * every market keeps so a brand can read any country in the product's two languages.
 */
export function languagesFor(market: Market): MarketLanguage[] {
	return [...new Set<MarketLanguage>([...market.languages, "en", "fr"])];
}

export function isLanguageFor(market: Market, language: string | null | undefined): language is MarketLanguage {
	return isMarketLanguage(language) && languagesFor(market).includes(language);
}

export function languageName(code: string, locale: "fr" | "en"): string {
	return isMarketLanguage(code) ? LANGUAGES[code][locale] : code;
}

/** The product's own language for fixed wording in a market's language: French there, English everywhere else. */
export function productLocale(code: string | null | undefined): "fr" | "en" {
	return code === "fr" ? "fr" : "en";
}

/** The English name of a market language, as language models are told to write in it. */
export function modelLanguageName(code: string | null | undefined): string {
	return isMarketLanguage(code) ? LANGUAGES[code].en : "English";
}

/** The language as its speakers write it ("Español"), with the reader's name for it when they differ. */
export function languageLabel(code: string, locale: "fr" | "en"): string {
	if (!isMarketLanguage(code)) return code;
	const { native } = LANGUAGES[code];
	const own = LANGUAGES[code][locale];
	return native.toLocaleLowerCase() === own.toLocaleLowerCase() ? native : `${native} (${own})`;
}

export function marketName(market: Market, locale: "fr" | "en"): string {
	return locale === "fr" ? market.fr : market.en;
}

const REGIONAL_INDICATOR_A = 0x1f1e6;
const LETTER_A = "A".charCodeAt(0);

/** The flag emoji: two regional indicator letters. */
export function marketFlag(code: string): string {
	return [...code.toUpperCase()]
		.map((letter) => String.fromCodePoint(REGIONAL_INDICATOR_A + letter.charCodeAt(0) - LETTER_A))
		.join("");
}

export function regionName(region: MarketRegion, locale: "fr" | "en"): string {
	return MARKET_REGIONS.find((entry) => entry.id === region)?.[locale] ?? region;
}

/** Markets by region, regions in their usual order and countries alphabetical in the reader's language. */
export function marketsByRegion(locale: "fr" | "en"): { region: MarketRegion; name: string; markets: Market[] }[] {
	const collator = new Intl.Collator(locale);
	return MARKET_REGIONS.map((region) => ({
		region: region.id,
		name: region[locale],
		markets: MARKETS.filter((market) => market.region === region.id).sort((a, b) =>
			collator.compare(marketName(a, locale), marketName(b, locale)),
		),
	})).filter((group) => group.markets.length > 0);
}

// Accent marks left once letters are decomposed (NFD): matches the U+0301 in "e" + U+0301, rejects a plain "e"
// (https://regex101.com/?regex=%5Cp%7BDiacritic%7D&flags=gu).
const DIACRITICS = /\p{Diacritic}/gu;

const fold = (text: string) => text.normalize("NFD").replace(DIACRITICS, "").toLowerCase();

const ISO_CODE_LENGTH = 2;

/** Whether a picker search ("cote", "ci", "abidjan", "xof") names this market. */
export function marketMatches(market: Market, query: string): boolean {
	const wanted = fold(query.trim());
	if (!wanted) return true;
	if (wanted.length === ISO_CODE_LENGTH && market.code.toLowerCase() === wanted) return true;
	return [market.fr, market.en, market.city, market.currency].some((field) => fold(field).includes(wanted));
}

/**
 * Country domains used worldwide as generic ones (.io, .ai, .co, .tv, .me…): a site
 * on them says nothing about where its customers are.
 */
const GENERIC_CCTLDS = new Set([
	"ac",
	"ag",
	"ai",
	"am",
	"as",
	"bz",
	"cc",
	"co",
	"cx",
	"fm",
	"gg",
	"gs",
	"im",
	"io",
	"la",
	"ly",
	"me",
	"ms",
	"nu",
	"sh",
	"so",
	"st",
	"tk",
	"tm",
	"to",
	"tv",
	"vc",
	"vg",
	"ws",
]);

/** Domains whose letters aren't the country's ISO code. */
const CCTLD_COUNTRY: Record<string, string> = { uk: "GB" };

function topLevelDomain(website: string): string {
	try {
		const host = new URL(website.includes("://") ? website : `https://${website}`).hostname;
		return host.split(".").pop()?.toLowerCase() ?? "";
	} catch {
		return "";
	}
}

/** The market a country domain (.ci, .sn, .co.uk…) names, if any; never a ccTLD used as a generic one. */
export function marketFromDomain(website: string): Market | undefined {
	const tld = topLevelDomain(website);
	if (tld.length !== ISO_CODE_LENGTH || GENERIC_CCTLDS.has(tld)) return undefined;
	return marketFor(CCTLD_COUNTRY[tld] ?? tld);
}

/**
 * The market a brand most likely targets: its country domain (.ci, .sn…), else France.
 * Never the viewer's interface language: what a page shows must be what the worker reads.
 */
export function defaultMarket(website: string): Market {
	return marketFromDomain(website) ?? (marketFor("FR") as Market);
}

/** Where and in which language a brand's AI answers are read. */
export interface AiLocale {
	country: string;
	language: string;
}

export interface ResolvedAiLocale extends AiLocale {
	market: Market;
	language: MarketLanguage;
	/** True when the brand never chose: the market was deduced from its website. */
	deduced: boolean;
}

/**
 * A stored choice wins; otherwise the deduction `defaultMarket` makes. Brands that
 * never chose are French-first, like the product. A stored language the market no
 * longer offers gives way to the market's own.
 */
export function resolveAiLocale(brand: {
	website: string;
	aiCountry?: string | null;
	aiLanguage?: string | null;
}): ResolvedAiLocale {
	const chosen = marketFor(brand.aiCountry);
	const market = chosen ?? defaultMarket(brand.website);
	const language = isLanguageFor(market, brand.aiLanguage) ? brand.aiLanguage : market.language;
	return { market, country: market.code, language, deduced: !chosen };
}
