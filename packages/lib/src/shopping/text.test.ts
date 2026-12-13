import { describe, expect, it } from "vitest";
import type { MentionConfig } from "../mentions";
import { attributeProduct, extractShopping, merchantOwner, parseAmount, parsePrice, shoppingStamp } from ".";
import { textProducts } from "./text";

describe("prices", () => {
	it.each([
		["$348.00", 348, "USD"],
		["129,99 €", 129.99, "EUR"],
		["15 000 FCFA", 15000, "FCFA"],
		["15 000 F CFA", 15000, "FCFA"],
		["US$ 1,299", 1299, "USD"],
		["1.299,00 EUR", 1299, "EUR"],
		["£79", 79, "GBP"],
		["2 500 DH", 2500, "MAD"],
		["environ 45 000 XOF", 45000, "XOF"],
	])("reads %s", (text, amount, currency) => {
		expect(parsePrice(text)).toMatchObject({ amount, currency });
	});

	it("ignores numbers without a currency", () => {
		expect(parsePrice("Sorti en 2026, 12 coloris")).toBeNull();
		expect(parsePrice("Top 10 des cafetières")).toBeNull();
	});

	it("tells thousands from decimals", () => {
		expect(parseAmount("1 299,99")).toBe(1299.99);
		expect(parseAmount("1,299.99")).toBe(1299.99);
		expect(parseAmount("1.234.567")).toBe(1234567);
		expect(parseAmount("12.5")).toBe(12.5);
	});
});

const LIST_ANSWER = `Voici trois bonnes machines à café pour débuter :

1. **De'Longhi Magnifica S** – 349 € chez Darty : simple et robuste.
2. **Philips Série 2200** (299 €) : la moins chère avec mousseur.
3. [Krups Evidence](https://www.krups.fr/evidence) : 599 € sur Amazon.

- **Prix** : comptez 300 à 600 €.
- Budget serré ? Visez 250 €.

En 2026, ces trois modèles restent les plus vendus.`;

describe("products read from the answer's text", () => {
	it("reads list items with a price, their merchant and link, and how sure the reading is", () => {
		const products = textProducts(LIST_ANSWER);
		expect(products.map((product) => product.name)).toEqual([
			"De'Longhi Magnifica S",
			"Philips Série 2200",
			"Krups Evidence",
		]);
		expect(products[0]).toMatchObject({
			position: 1,
			price: 349,
			currency: "EUR",
			merchant: "Darty",
			source: "text",
			confidence: 0.75,
		});
		expect(products[2]).toMatchObject({ url: "https://www.krups.fr/evidence", merchant: "Amazon", confidence: 0.7 });
	});

	it("reads markdown tables with product and price columns", () => {
		const table = [
			"| Modèle | Prix | Où acheter |",
			"| --- | --- | --- |",
			"| Tecno Spark 20 | 95 000 FCFA | Jumia |",
			"| Infinix Hot 40 | 110 000 FCFA | Jumia |",
			"| Total | — | |",
		].join("\n");
		expect(textProducts(table)).toEqual([
			expect.objectContaining({ name: "Tecno Spark 20", price: 95000, currency: "FCFA", merchant: "Jumia" }),
			expect.objectContaining({ name: "Infinix Hot 40", price: 110000, confidence: 0.7 }),
		]);
	});

	it("reads short headings followed by a price", () => {
		const answer = "### Samsung Galaxy A55\nÀ partir de 399 €.\n\n### Google Pixel 8a\nPrix : 549 €\n";
		expect(textProducts(answer).map((product) => [product.name, product.price, product.confidence])).toEqual([
			["Samsung Galaxy A55", 399, 0.5],
			["Google Pixel 8a", 549, 0.5],
		]);
	});

	it("finds nothing in answers that are not product lists", () => {
		expect(textProducts("Le forfait coûte 15 000 FCFA par mois.")).toEqual([]);
		expect(textProducts("- **Prix** : 300 €\n- **Budget** : 500 €")).toEqual([]);
		expect(textProducts("1. Comparez les offres\n2. Lisez les avis\n3. Demandez un devis")).toEqual([]);
		expect(textProducts(null)).toEqual([]);
	});
});

const CONFIG: MentionConfig = {
	brand: { name: "Krups", aliases: [], domains: ["https://www.krups.fr"] },
	competitors: [
		{ name: "De'Longhi", aliases: ["DeLonghi"], domains: ["delonghi.com"] },
		{ name: "Philips", aliases: [], domains: ["philips.fr"] },
		{ name: "Darty", aliases: [], domains: ["darty.com"] },
	],
};

describe("attribution", () => {
	const base = {
		productBrand: null,
		price: null,
		currency: null,
		priceText: null,
		merchant: null,
		url: null,
		rating: null,
		position: 1,
		source: "structured" as const,
		confidence: 1,
	};

	it("uses the maker the provider names first", () => {
		expect(attributeProduct({ ...base, name: "Magnifica S", productBrand: "DeLonghi" }, CONFIG)).toMatchObject({
			owner: "competitor",
			competitorName: "De'Longhi",
		});
	});

	it("then the name, the company named first winning", () => {
		expect(attributeProduct({ ...base, name: "Détartrant Krups pour Philips" }, CONFIG).owner).toBe("brand");
		expect(attributeProduct({ ...base, name: "Machine Philips 2200" }, CONFIG).competitorName).toBe("Philips");
		expect(attributeProduct({ ...base, name: "Krupsonic 3000" }, CONFIG).owner).toBe("other");
	});

	it("then the address, and never the merchant", () => {
		expect(attributeProduct({ ...base, name: "Evidence One", url: "https://shop.krups.fr/evidence" }, CONFIG).owner).toBe(
			"brand",
		);
		expect(attributeProduct({ ...base, name: "Nespresso Vertuo", merchant: "Darty" }, CONFIG).owner).toBe("other");
		expect(merchantOwner("Darty", CONFIG)).toEqual({ owner: "competitor", name: "Darty" });
	});

	it("changes its stamp when the competitors change", () => {
		const fewer = { ...CONFIG, competitors: CONFIG.competitors.slice(1) };
		expect(shoppingStamp(CONFIG)).not.toBe(shoppingStamp(fewer));
		expect(shoppingStamp(CONFIG)).toBe(
			shoppingStamp({ ...CONFIG, competitors: [...CONFIG.competitors].reverse() }),
		);
	});
});

describe("one answer", () => {
	it("prefers the provider's cards, then the text, and attributes each product", () => {
		const raw = {
			text: LIST_ANSWER,
			shoppingCards: [
				{ title: "Krups Evidence", position: 1, price: { value: 599, currency: "€" }, store: "Amazon" },
				{ title: "Krups Evidence", position: 2, price: { value: 589, currency: "€" }, store: "Fnac" },
			],
		};
		const fromCards = extractShopping(raw, "cloro", LIST_ANSWER, CONFIG);
		expect(fromCards.source).toBe("structured");
		expect(fromCards.products).toHaveLength(1);
		expect(fromCards.products[0]).toMatchObject({ owner: "brand", price: 599, currency: "EUR" });

		const fromText = extractShopping({ text: LIST_ANSWER }, "cloro", LIST_ANSWER, CONFIG);
		expect(fromText.source).toBe("text");
		expect(fromText.products.map((product) => product.owner)).toEqual(["competitor", "competitor", "brand"]);

		expect(extractShopping({}, "openai-api", "Pas de produit ici.", CONFIG)).toEqual({ source: "none", products: [] });
	});
});
