import { describe, expect, it } from "vitest";
import {
	countryFromAcceptLanguage,
	currencyForCountry,
	currencyForTimezone,
	currencyHints,
	formatMoney,
	planPrice,
	premiumAddonPrice,
	resolveCurrency,
	stripeUnitAmount,
} from "./currency";
import { PLAN_KEYS, PLANS } from "./plans";

describe("prices", () => {
	it("keeps dollars from the plan catalog and gives every currency an annual of ten months", () => {
		expect(planPrice("pro", "usd")).toEqual({ monthly: PLANS.pro.monthlyPriceUsd, annual: PLANS.pro.annualPriceUsd });
		expect(planPrice("pro", "eur")).toEqual({ monthly: 299, annual: 2990 });
		for (const currency of ["usd", "eur", "xof", "xaf"] as const) {
			for (const plan of PLAN_KEYS) {
				const point = planPrice(plan, currency);
				expect(point.annual).toBe(point.monthly * 10);
			}
		}
		expect(planPrice("starter", "xof").monthly).toBe(15_000);
		expect(planPrice("starter", "xaf")).toEqual(planPrice("starter", "xof"));
		expect(premiumAddonPrice("xof").monthly).toBe(3_000);
		expect(planPrice("free", "xof")).toEqual({ monthly: 0, annual: 0 });
	});

	it("sends Stripe cents, or whole francs for zero-decimal currencies", () => {
		expect(stripeUnitAmount(29, "eur")).toBe(2900);
		expect(stripeUnitAmount(15_000, "xof")).toBe(15_000);
	});
});

describe("currency detection", () => {
	it("maps countries to their currency", () => {
		expect(currencyForCountry("CI")).toBe("xof");
		expect(currencyForCountry("sn")).toBe("xof");
		expect(currencyForCountry("CM")).toBe("xaf");
		expect(currencyForCountry("GA")).toBe("xaf");
		expect(currencyForCountry("FR")).toBe("eur");
		expect(currencyForCountry("MA")).toBe("eur");
		expect(currencyForCountry("US")).toBe("usd");
		expect(currencyForCountry("CA")).toBe("usd");
		expect(currencyForCountry(null)).toBeNull();
		expect(currencyForCountry("??")).toBeNull();
	});

	it("reads the region from Accept-Language and the zone from the time zone", () => {
		expect(countryFromAcceptLanguage("fr-CI,fr;q=0.9,en;q=0.8")).toBe("CI");
		expect(countryFromAcceptLanguage("fr,en;q=0.8")).toBeNull();
		expect(currencyForTimezone("Africa/Abidjan")).toBe("xof");
		expect(currencyForTimezone("Africa/Douala")).toBe("xaf");
		expect(currencyForTimezone("Europe/Paris")).toBe("eur");
		expect(currencyForTimezone("Europe/London")).toBeNull();
		expect(currencyForTimezone("Asia/Tokyo")).toBeNull();
	});

	it("puts the visitor's choice first, then location, then language", () => {
		expect(resolveCurrency({ chosen: "xaf", ipCountry: "FR" })).toBe("xaf");
		expect(resolveCurrency({ chosen: "bogus", ipCountry: "CI" })).toBe("xof");
		expect(resolveCurrency({ ipCountry: "XX", acceptLanguage: "fr-SN" })).toBe("xof");
		expect(resolveCurrency({ acceptLanguage: "fr-FR" })).toBe("eur");
		expect(resolveCurrency({ locale: "fr" })).toBe("eur");
		expect(resolveCurrency({ locale: "en" })).toBe("usd");
	});
});

describe("formatMoney", () => {
	it("formats per locale and writes CFA francs one way", () => {
		expect(formatMoney(29, "eur", "fr")).toBe("29 €");
		expect(formatMoney(29, "usd", "en")).toBe("$29");
		expect(formatMoney(15000, "xof", "fr")).toMatch(/^15\s000\sFCFA$/);
		expect(formatMoney(15000, "xaf", "fr")).toMatch(/^15\s000\sFCFA$/);
	});
});

describe("currency hints for the browser", () => {
	it("say what the server rules say, zone by zone and country by country", () => {
		const hints = currencyHints();
		for (const [zone, currency] of Object.entries(hints.zones)) {
			expect(currency, zone).toBe(currencyForTimezone(zone));
		}
		expect(currencyForTimezone("Europe/Paris")).toBe(hints.zonePrefixes["Europe/"]);
		for (const [country, currency] of Object.entries(hints.countries)) {
			expect(currency, country).toBe(currencyForCountry(country));
		}
		expect(currencyForCountry("US")).toBe(hints.otherCountry);
	});
});
