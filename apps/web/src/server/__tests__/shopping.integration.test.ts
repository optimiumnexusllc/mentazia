import { db } from "@workspace/lib/db/db";
import { insertRuns } from "@workspace/lib/db/runs";
import { runProducts, runShopping } from "@workspace/lib/db/schema-shopping";
import { deriveShopping } from "@workspace/lib/shopping/derive";
import { shoppingView } from "@workspace/lib/shopping/view";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBrand, createCompetitor, createPrompt, deleteBrand } from "@/test/integration/stats-fixtures";

const NOW = new Date("2026-12-10T12:00:00Z");

// A Cloro ChatGPT task response with shopping cards, as documented by Cloro.
const CHATGPT_WITH_CARDS = {
	text: "Voici deux machines à café recommandées.",
	shoppingCards: [
		{
			tags: ["Machines à café"],
			products: [
				{
					title: "Krups Evidence One",
					position: 1,
					url: "https://www.krups.fr/evidence-one",
					price: "€599,00",
					merchants: "Darty",
					offers: [{ merchant_name: "Darty", price: "€599,00", brand: "Krups" }],
				},
				{
					title: "De'Longhi Magnifica S",
					position: 2,
					url: "https://www.fnac.com/delonghi-magnifica",
					price: "€349,00",
					merchants: "Fnac",
					offers: [{ merchant_name: "Fnac", price: "€349,00", brand: null }],
				},
			],
		},
	],
};

const TEXT_ANSWER = `Trois bons choix :

1. **Krups Evidence One** – 579 € chez Boulanger.
2. **Philips Série 2200** – 299 € chez Darty.
3. **Melitta Purista** – 329 € sur Amazon.`;

let brandId: string;
let coffee: string;
let support: string;

async function run(promptId: string, at: string, provider: string, model: string, rawOutput: unknown, text: string) {
	await insertRuns(db, [
		{
			promptId,
			brandId,
			model,
			provider,
			version: "test",
			webSearchEnabled: true,
			rawOutput,
			webQueries: [],
			textContent: text,
			createdAt: new Date(at),
		},
	]);
}

beforeAll(async () => {
	brandId = await createBrand({ name: "Krups", website: "https://www.krups.fr" });
	await createCompetitor(brandId, "De'Longhi", ["delonghi.com"]);
	coffee = await createPrompt(brandId, { value: "meilleure machine à café à grain" });
	support = await createPrompt(brandId, { value: "service après-vente cafetière" });
	await run(coffee, "2026-12-08T09:00:00Z", "cloro", "chatgpt", CHATGPT_WITH_CARDS, CHATGPT_WITH_CARDS.text);
	await run(coffee, "2026-12-09T09:00:00Z", "openai-api", "chatgpt", { output: [] }, TEXT_ANSWER);
	await run(
		support,
		"2026-12-09T10:00:00Z",
		"cloro",
		"gemini",
		{ text: "Contactez le service client." },
		"Contactez le service client.",
	);
	await run(coffee, "2026-08-01T09:00:00Z", "cloro", "chatgpt", CHATGPT_WITH_CARDS, CHATGPT_WITH_CARDS.text);
});

afterAll(async () => {
	await deleteBrand(brandId);
});

describe("AI shopping", () => {
	it("reads each recent answer once: product cards first, the text otherwise", async () => {
		expect(await deriveShopping(brandId, { now: NOW })).toEqual({ runs: 3, withProducts: 2 });
		expect(await deriveShopping(brandId, { now: NOW })).toEqual({ runs: 0, withProducts: 0 });

		const rows = await db.select().from(runShopping).where(eq(runShopping.brandId, brandId));
		expect(rows.map((row) => row.source).sort()).toEqual(["none", "structured", "text"]);
		const products = await db.select().from(runProducts).where(eq(runProducts.brandId, brandId));
		expect(products).toHaveLength(5);
		expect(products.find((row) => row.name === "De'Longhi Magnifica S")).toMatchObject({
			owner: "competitor",
			competitorName: "De'Longhi",
			price: 349,
			currency: "EUR",
			merchant: "Fnac",
			source: "structured",
			confidence: 1,
		});
		expect(products.find((row) => row.name === "Philips Série 2200")).toMatchObject({ owner: "other", source: "text" });
	});

	it("attributes again when a competitor is added", async () => {
		await createCompetitor(brandId, "Philips", ["philips.fr"]);
		expect(await deriveShopping(brandId, { now: NOW })).toEqual({ runs: 3, withProducts: 2 });
		const [philips] = await db.select().from(runProducts).where(eq(runProducts.name, "Philips Série 2200"));
		expect(philips).toMatchObject({ owner: "competitor", competitorName: "Philips" });
	});

	it("summarizes recommendations, brand share, products, merchants and prompts", async () => {
		const view = await shoppingView(brandId, { days: 30, now: NOW });
		expect(view).toMatchObject({ analysedRuns: 3, runsWithProducts: 2, runsWithBrandProduct: 2, productMentions: 5 });
		expect(view.recommendationRate).toBeCloseTo(2 / 3);
		expect(view.owners[0]).toMatchObject({ owner: "brand", name: "Krups", count: 2 });
		expect(view.owners.find((row) => row.name === "Philips")?.count).toBe(1);

		const [top] = view.topProducts;
		expect(top).toMatchObject({
			name: "Krups Evidence One",
			owner: "brand",
			answers: 2,
			avgPosition: 1,
			minPrice: 579,
			maxPrice: 599,
			currency: "EUR",
			fromText: false,
		});
		expect(top?.merchants.sort()).toEqual(["Boulanger", "Darty"]);
		expect(view.merchants.find((row) => row.name === "Darty")?.count).toBe(2);
		expect(view.prompts).toEqual([
			expect.objectContaining({ label: "meilleure machine à café à grain", withProducts: 2, brandProducts: 2 }),
		]);
		expect(view.models.find((row) => row.key === "gemini")).toMatchObject({ runs: 1, withProducts: 0 });
		expect(view.trend.filter((point) => point.runs > 0)).toHaveLength(2);
	});

	it("shows nothing from another brand and an empty state for a brand without products", async () => {
		const other = await createBrand({ name: "Autre" });
		try {
			const view = await shoppingView(other, { days: 30, now: NOW });
			expect(view).toMatchObject({ analysedRuns: 0, runsWithProducts: 0, recommendationRate: null, topProducts: [] });
		} finally {
			await deleteBrand(other);
		}
	});
});
