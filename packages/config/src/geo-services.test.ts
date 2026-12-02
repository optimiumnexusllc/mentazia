import { describe, expect, it } from "vitest";
import { CURRENCIES } from "./currency";
import { DELIVERABLE_KINDS, isDeliverableKind, isServiceOfferId, SERVICE_OFFERS, serviceOffer } from "./geo-services";

describe("GEO services catalog", () => {
	it("prices every priced offer in every currency, CFA in whole francs", () => {
		for (const offer of SERVICE_OFFERS) {
			if (!offer.monthly) continue;
			for (const currency of CURRENCIES) {
				expect(offer.monthly[currency], `${offer.id} ${currency}`).toBeGreaterThan(0);
			}
			expect(Number.isInteger(offer.monthly.xof)).toBe(true);
			expect(offer.monthly.xof).toBe(offer.monthly.xaf);
		}
	});

	it("goes up in price from one offer to the next, with enterprise on quote", () => {
		const [essential, growth, enterprise] = SERVICE_OFFERS;
		expect(essential?.monthly?.eur).toBeLessThan(growth?.monthly?.eur ?? 0);
		expect(enterprise?.monthly).toBeNull();
		expect(SERVICE_OFFERS.filter((offer) => offer.highlighted)).toHaveLength(1);
	});

	it("has every text in both languages", () => {
		const texts = [
			...SERVICE_OFFERS.flatMap((offer) => [offer.name, offer.tagline, ...offer.includes]),
			...DELIVERABLE_KINDS.flatMap((kind) => [kind.label, kind.description]),
		];
		for (const text of texts) {
			expect(text.fr.trim().length).toBeGreaterThan(1);
			expect(text.en.trim().length).toBeGreaterThan(1);
		}
	});

	it("recognizes its own ids only", () => {
		expect(isServiceOfferId("growth")).toBe(true);
		expect(isServiceOfferId("gold")).toBe(false);
		expect(serviceOffer("enterprise")?.commitmentMonths).toBe(12);
		expect(isDeliverableKind("press")).toBe(true);
		expect(isDeliverableKind("seo")).toBe(false);
	});
});
