import { describe, expect, it } from "vitest";
import { defaultMarket, marketFromDomain, resolveAiLocale } from "./markets";

describe("defaultMarket", () => {
	it("reads the country from a national domain", () => {
		expect(defaultMarket("https://www.example.ci").code).toBe("CI");
		expect(defaultMarket("https://example.cm/fr/").code).toBe("CM");
		expect(defaultMarket("https://shop.example.co.uk").code).toBe("GB");
	});

	it("falls back to France for a French-speaking brand and the US otherwise", () => {
		expect(defaultMarket("https://example.com", "fr").code).toBe("FR");
		expect(defaultMarket("https://example.com", "en").code).toBe("US");
		expect(defaultMarket("not a url").code).toBe("FR");
	});
});

describe("marketFromDomain", () => {
	it("names a market only for a country domain the app offers", () => {
		expect(marketFromDomain("example.sn")?.code).toBe("SN");
		expect(marketFromDomain("https://example.com")).toBeUndefined();
		expect(marketFromDomain("https://example.io")).toBeUndefined();
	});
});

describe("resolveAiLocale", () => {
	it("uses the brand's choice of country and language", () => {
		expect(resolveAiLocale({ website: "https://example.fr", aiCountry: "sn", aiLanguage: "en" })).toMatchObject({
			country: "SN",
			language: "en",
			deduced: false,
		});
	});

	it("deduces the market and its language when the brand never chose", () => {
		expect(resolveAiLocale({ website: "https://example.ci", aiCountry: null, aiLanguage: null })).toMatchObject({
			country: "CI",
			language: "fr",
			deduced: true,
		});
		expect(resolveAiLocale({ website: "https://example.com" }, "en")).toMatchObject({ country: "US", language: "en" });
	});

	it("ignores a stored country or language the app no longer offers", () => {
		expect(resolveAiLocale({ website: "https://example.ng", aiCountry: "XX", aiLanguage: "de" })).toMatchObject({
			country: "NG",
			language: "en",
			deduced: true,
		});
	});
});
