/** Countries a brand can target, for keyword positions and for the AI answers read on its behalf. */

export interface Market {
	code: string;
	fr: string;
	en: string;
	/** DataForSEO location code (Google Ads geotarget id). */
	location: number;
	language: string;
	/** ISO 4217. */
	currency: string;
	/** The city most buyers there would name, for suggested prompts. */
	city: string;
}

/** French-speaking Africa first. Location codes are Google Ads geotargets. */
export const MARKETS: Market[] = [
	{
		code: "CI",
		fr: "Côte d’Ivoire",
		en: "Côte d’Ivoire",
		location: 2384,
		language: "fr",
		currency: "XOF",
		city: "Abidjan",
	},
	{ code: "SN", fr: "Sénégal", en: "Senegal", location: 2686, language: "fr", currency: "XOF", city: "Dakar" },
	{ code: "CM", fr: "Cameroun", en: "Cameroon", location: 2120, language: "fr", currency: "XAF", city: "Douala" },
	{ code: "BJ", fr: "Bénin", en: "Benin", location: 2204, language: "fr", currency: "XOF", city: "Cotonou" },
	{ code: "TG", fr: "Togo", en: "Togo", location: 2768, language: "fr", currency: "XOF", city: "Lomé" },
	{
		code: "BF",
		fr: "Burkina Faso",
		en: "Burkina Faso",
		location: 2854,
		language: "fr",
		currency: "XOF",
		city: "Ouagadougou",
	},
	{ code: "ML", fr: "Mali", en: "Mali", location: 2466, language: "fr", currency: "XOF", city: "Bamako" },
	{ code: "NE", fr: "Niger", en: "Niger", location: 2562, language: "fr", currency: "XOF", city: "Niamey" },
	{ code: "GN", fr: "Guinée", en: "Guinea", location: 2324, language: "fr", currency: "GNF", city: "Conakry" },
	{ code: "GA", fr: "Gabon", en: "Gabon", location: 2266, language: "fr", currency: "XAF", city: "Libreville" },
	{
		code: "CG",
		fr: "Congo",
		en: "Republic of the Congo",
		location: 2178,
		language: "fr",
		currency: "XAF",
		city: "Brazzaville",
	},
	{ code: "CD", fr: "RD Congo", en: "DR Congo", location: 2180, language: "fr", currency: "CDF", city: "Kinshasa" },
	{
		code: "MG",
		fr: "Madagascar",
		en: "Madagascar",
		location: 2450,
		language: "fr",
		currency: "MGA",
		city: "Antananarivo",
	},
	{ code: "MA", fr: "Maroc", en: "Morocco", location: 2504, language: "fr", currency: "MAD", city: "Casablanca" },
	{ code: "TN", fr: "Tunisie", en: "Tunisia", location: 2788, language: "fr", currency: "TND", city: "Tunis" },
	{ code: "DZ", fr: "Algérie", en: "Algeria", location: 2012, language: "fr", currency: "DZD", city: "Alger" },
	{ code: "FR", fr: "France", en: "France", location: 2250, language: "fr", currency: "EUR", city: "Paris" },
	{ code: "BE", fr: "Belgique", en: "Belgium", location: 2056, language: "fr", currency: "EUR", city: "Bruxelles" },
	{ code: "CH", fr: "Suisse", en: "Switzerland", location: 2756, language: "fr", currency: "CHF", city: "Genève" },
	{
		code: "LU",
		fr: "Luxembourg",
		en: "Luxembourg",
		location: 2442,
		language: "fr",
		currency: "EUR",
		city: "Luxembourg",
	},
	{ code: "CA", fr: "Canada", en: "Canada", location: 2124, language: "fr", currency: "CAD", city: "Montréal" },
	{ code: "NG", fr: "Nigeria", en: "Nigeria", location: 2566, language: "en", currency: "NGN", city: "Lagos" },
	{ code: "GH", fr: "Ghana", en: "Ghana", location: 2288, language: "en", currency: "GHS", city: "Accra" },
	{ code: "KE", fr: "Kenya", en: "Kenya", location: 2404, language: "en", currency: "KES", city: "Nairobi" },
	{
		code: "ZA",
		fr: "Afrique du Sud",
		en: "South Africa",
		location: 2710,
		language: "en",
		currency: "ZAR",
		city: "Johannesburg",
	},
	{
		code: "GB",
		fr: "Royaume-Uni",
		en: "United Kingdom",
		location: 2826,
		language: "en",
		currency: "GBP",
		city: "London",
	},
	{
		code: "US",
		fr: "États-Unis",
		en: "United States",
		location: 2840,
		language: "en",
		currency: "USD",
		city: "New York",
	},
];

export const MARKET_LANGUAGES = ["fr", "en"] as const;
export type MarketLanguage = (typeof MARKET_LANGUAGES)[number];

export function marketFor(code: string | null | undefined): Market | undefined {
	return MARKETS.find((market) => market.code === code?.toUpperCase());
}

export function isMarketLanguage(value: string | null | undefined): value is MarketLanguage {
	return MARKET_LANGUAGES.includes(value as MarketLanguage);
}

/** The market a country domain (.ci, .sn, .co.uk…) names, if any. */
export function marketFromDomain(website: string): Market | undefined {
	let tld = "";
	try {
		tld =
			new URL(website.includes("://") ? website : `https://${website}`).hostname.split(".").pop()?.toUpperCase() ?? "";
	} catch {}
	return marketFor(tld === "UK" ? "GB" : tld);
}

/** The market a brand most likely targets: its country domain (.ci, .sn…), else France or the US by language. */
export function defaultMarket(website: string, locale: "fr" | "en" = "fr"): Market {
	return marketFromDomain(website) ?? (marketFor(locale === "fr" ? "FR" : "US") as Market);
}

/** Where and in which language a brand's AI answers are read. */
export interface AiLocale {
	country: string;
	language: MarketLanguage;
}

export interface ResolvedAiLocale extends AiLocale {
	market: Market;
	/** True when the brand never chose: the market was deduced from its website. */
	deduced: boolean;
}

/**
 * A stored choice wins; otherwise the deduction `defaultMarket` makes. Brands that
 * never chose are French-first, like the product.
 */
export function resolveAiLocale(
	brand: { website: string; aiCountry?: string | null; aiLanguage?: string | null },
	locale: "fr" | "en" = "fr",
): ResolvedAiLocale {
	const chosen = marketFor(brand.aiCountry);
	const market = chosen ?? defaultMarket(brand.website, locale);
	const language = isMarketLanguage(brand.aiLanguage) ? brand.aiLanguage : (market.language as MarketLanguage);
	return { market, country: market.code, language, deduced: !chosen };
}
