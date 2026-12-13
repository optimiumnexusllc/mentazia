import { describe, expect, it } from "vitest";
import {
	defaultMarket,
	isLanguageFor,
	LANGUAGES,
	languageLabel,
	MARKET_CODES,
	MARKET_REGIONS,
	MARKETS,
	marketFlag,
	marketFor,
	marketFromDomain,
	marketMatches,
	marketsByRegion,
	resolveAiLocale,
} from "./markets";

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
const currencies = new Set(Intl.supportedValuesOf("currency"));
// Two capital letters: matches "CI", rejects "ci" or "CIV" (https://regex101.com/?regex=%5E%5BA-Z%5D%7B2%7D%24).
const ISO_REGION = /^[A-Z]{2}$/;
// Google Ads country geotargets are 2000 + the ISO numeric code: matches "2384", rejects "1006094" (a city).
const GOOGLE_COUNTRY_TARGET = /^2\d{3}$/;
// ISO 639-1: matches "pt", rejects "pt-BR" or "fil" (https://regex101.com/?regex=%5E%5Ba-z%5D%7B2%7D%24).
const ISO_LANGUAGE = /^[a-z]{2}$/;
const WORLDWIDE = 190;
const GEOTARGETS = { CI: 2384, FR: 2250, US: 2840, GB: 2826 };

describe("market catalog", () => {
	it("covers the world, the US included", () => {
		expect(MARKETS.length).toBeGreaterThanOrEqual(WORLDWIDE);
		const wanted = ["US", "BR", "JP", "AE", "CI", "CA", "IN", "DE", "CN", "AU", "MX", "NG"];
		expect(wanted.filter((code) => !marketFor(code))).toEqual([]);
	});

	it("gives every country a unique ISO code and a unique Google Ads country geotarget", () => {
		const codes = MARKETS.map((market) => market.code);
		expect(new Set(codes).size).toBe(codes.length);
		expect(codes.filter((code) => !ISO_REGION.test(code) || regionNames.of(code) === code)).toEqual([]);
		const locations = MARKETS.map((market) => market.location);
		expect(new Set(locations).size).toBe(locations.length);
		expect(locations.filter((location) => !GOOGLE_COUNTRY_TARGET.test(String(location)))).toEqual([]);
		expect(MARKET_CODES).toEqual([...codes].sort());
	});

	it("keeps the geotargets the app has always used", () => {
		const used = Object.fromEntries(Object.keys(GEOTARGETS).map((code) => [code, marketFor(code)?.location]));
		expect(used).toEqual(GEOTARGETS);
	});

	it("gives every country names, a city, an ISO 4217 currency, a region and valid languages", () => {
		const regions = new Set(MARKET_REGIONS.map((region) => region.id));
		const broken = MARKETS.filter(
			(market) =>
				!market.fr.trim() ||
				!market.en.trim() ||
				!market.city.trim() ||
				!currencies.has(market.currency) ||
				!regions.has(market.region) ||
				market.languages.length === 0 ||
				new Set(market.languages).size !== market.languages.length ||
				market.language !== market.languages[0] ||
				market.languages.some((language) => !Object.hasOwn(LANGUAGES, language)),
		);
		expect(broken.map((market) => market.code)).toEqual([]);
	});

	it("names every language with an ISO 639-1 code", () => {
		const invalid = Object.keys(LANGUAGES).filter(
			(code) => !ISO_LANGUAGE.test(code) || languageNames.of(code) === code,
		);
		expect(invalid).toEqual([]);
	});

	it("offers the languages each country is read in", () => {
		expect(marketFor("CA")?.languages).toEqual(["fr", "en"]);
		expect(marketFor("US")?.languages).toEqual(["en", "es"]);
		expect(marketFor("CH")?.languages).toEqual(["fr", "de", "it", "en"]);
		expect(marketFor("BE")?.languages).toEqual(expect.arrayContaining(["fr", "nl"]));
		expect(marketFor("BR")?.language).toBe("pt");
		expect(marketFor("JP")?.language).toBe("ja");
		expect(marketFor("AE")?.languages).toEqual(["ar", "en"]);
		expect(marketFor("IN")?.languages).toEqual(expect.arrayContaining(["en", "hi"]));
	});

	it("accepts a country's own languages, English and French, and nothing else", () => {
		const japan = marketFor("JP");
		if (!japan) throw new Error("no JP");
		expect(isLanguageFor(japan, "ja")).toBe(true);
		expect(isLanguageFor(japan, "en")).toBe(true);
		expect(isLanguageFor(japan, "fr")).toBe(true);
		expect(isLanguageFor(japan, "de")).toBe(false);
		expect(isLanguageFor(japan, "xx")).toBe(false);
	});
});

describe("picker helpers", () => {
	it("groups every market once, by region", () => {
		const grouped = marketsByRegion("fr").flatMap((group) => group.markets.map((market) => market.code));
		expect(grouped.sort()).toEqual([...MARKET_CODES]);
	});

	it("finds a country by name without accents, code, city or currency", () => {
		const ci = marketFor("CI");
		if (!ci) throw new Error("no CI");
		expect(marketMatches(ci, "cote")).toBe(true);
		expect(marketMatches(ci, "ci")).toBe(true);
		expect(marketMatches(ci, "abidjan")).toBe(true);
		expect(marketMatches(ci, "XOF")).toBe(true);
		expect(marketMatches(ci, "japon")).toBe(false);
	});

	it("draws the flag and names languages as their speakers write them", () => {
		expect(marketFlag("FR")).toBe("🇫🇷");
		expect(languageLabel("es", "fr")).toBe("Español (espagnol)");
		expect(languageLabel("fr", "fr")).toBe("Français");
	});
});

describe("defaultMarket", () => {
	it("reads the country from a national domain", () => {
		expect(defaultMarket("https://www.example.ci").code).toBe("CI");
		expect(defaultMarket("https://example.cm/fr/").code).toBe("CM");
		expect(defaultMarket("https://shop.example.co.uk").code).toBe("GB");
		expect(defaultMarket("https://example.de").code).toBe("DE");
		expect(defaultMarket("https://example.com.br").code).toBe("BR");
		expect(defaultMarket("https://example.co.jp").code).toBe("JP");
		expect(defaultMarket("https://example.ae").code).toBe("AE");
		expect(defaultMarket("https://example.us").code).toBe("US");
	});

	it("falls back to France without a national domain", () => {
		expect(defaultMarket("https://example.com").code).toBe("FR");
		expect(defaultMarket("not a url").code).toBe("FR");
	});
});

describe("marketFromDomain", () => {
	it("names a market only for a country domain the app offers", () => {
		expect(marketFromDomain("example.sn")?.code).toBe("SN");
		expect(marketFromDomain("https://example.com")).toBeUndefined();
		expect(marketFromDomain("https://example.africa")).toBeUndefined();
	});

	it("deduces nothing from country domains used as generic ones", () => {
		const generic = ["example.io", "example.ai", "example.co", "example.tv", "example.me", "example.ly"];
		expect(generic.filter((domain) => marketFromDomain(domain))).toEqual([]);
	});

	it("still reads francophone Africa's domains", () => {
		expect(marketFromDomain("example.cd")?.code).toBe("CD");
		expect(marketFromDomain("example.dj")?.code).toBe("DJ");
		expect(marketFromDomain("example.mu")?.code).toBe("MU");
	});
});

describe("resolveAiLocale", () => {
	it("uses the brand's choice of country and language", () => {
		expect(resolveAiLocale({ website: "https://example.fr", aiCountry: "sn", aiLanguage: "en" })).toMatchObject({
			country: "SN",
			language: "en",
			deduced: false,
		});
		expect(resolveAiLocale({ website: "https://example.com", aiCountry: "US", aiLanguage: "es" })).toMatchObject({
			country: "US",
			language: "es",
		});
	});

	it("deduces the market and its language when the brand never chose", () => {
		expect(resolveAiLocale({ website: "https://example.ci", aiCountry: null, aiLanguage: null })).toMatchObject({
			country: "CI",
			language: "fr",
			deduced: true,
		});
		expect(resolveAiLocale({ website: "https://example.com" })).toMatchObject({ country: "FR", language: "fr" });
		expect(resolveAiLocale({ website: "https://example.jp" })).toMatchObject({ country: "JP", language: "ja" });
	});

	it("ignores a stored country or language the app no longer offers", () => {
		expect(resolveAiLocale({ website: "https://example.ng", aiCountry: "XX", aiLanguage: "zz" })).toMatchObject({
			country: "NG",
			language: "en",
			deduced: true,
		});
		expect(resolveAiLocale({ website: "https://example.com", aiCountry: "JP", aiLanguage: "de" })).toMatchObject({
			country: "JP",
			language: "ja",
		});
	});
});
