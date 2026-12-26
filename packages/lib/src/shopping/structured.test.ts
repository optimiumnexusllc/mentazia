import { afterEach, describe, expect, it, vi } from "vitest";
import { cloro } from "../providers/registry/cloro";
import { structuredProducts } from "./structured";

// Shapes from Cloro's documentation (ChatGPT shopping cards and inline products,
// AI Mode shopping cards, Gemini shopping cards, AI Overview inline products) and
// DataForSEO's ChatGPT LLM Scraper `chat_gpt_products` item. Values are made up.
const CHATGPT = {
	text: "Here are three well-reviewed headphones.",
	model: "gpt-5-3-mini",
	shoppingCards: [
		{
			tags: ["Noise cancelling"],
			products: [
				{
					title: "Sony WH-1000XM5",
					position: 2,
					url: "https://www.bestbuy.com/site/sony-wh1000xm5",
					price: "$329.99",
					merchants: "Best Buy + others",
					rating: 4.7,
					num_reviews: 12034,
					offers: [
						{
							merchant_name: "Best Buy",
							price: "$329.99",
							url: "https://www.bestbuy.com/site/sony-wh1000xm5",
							brand: "Sony",
							available: true,
						},
					],
				},
				{
					title: "Bose QuietComfort Ultra",
					position: 1,
					url: "https://www.bose.com/p/qc-ultra",
					price: "$379.00",
					merchants: "Bose",
					rating: 4.6,
					offers: [{ merchant_name: "Bose", price: "$379.00", brand: null, available: true }],
				},
			],
		},
	],
	inlineProducts: [
		{
			product: {
				title: "Apple AirPods Max",
				position: 1,
				kind: "product",
				entityCategory: null,
				url: "https://www.apple.com/airpods-max/",
				price: "€579,00",
				merchants: "Apple",
				offers: [],
			},
			render_as: "inline",
		},
		{ product: { title: "Sony", position: 2, kind: "entity", entityCategory: "brand" } },
	],
};

const AI_MODE = {
	text: "Popular running shoes include…",
	shoppingCards: [
		{
			title: "ASICS Women's Gel-Nimbus 27",
			position: 1,
			price: { value: 149.99, currency: "$", raw: "$149.99" },
			oldPrice: { value: 199.99, currency: "$", raw: "$199.99" },
			store: "Zappos",
			rating: 4.6,
			reviews: "2.3k",
			thumbnail: "https://encrypted-tbn0.gstatic.com/x.jpg",
			productLink: "https://www.zappos.com/p/asics-gel-nimbus-27",
		},
		{ title: "Installment Only Shoe", position: 2, price: { raw: "4 x $37.50" }, rating: 4.1, reviews: "384" },
	],
};

const GEMINI = {
	text: "Good options…",
	shoppingCards: [
		{
			position: 1,
			title: "ASICS Men's Novablast 5",
			productLink: "https://google.com/search?q=ASICS+Men%27s+Novablast+5&prds=x",
			productId: "11413473167792520357",
			price: { value: 129.95, currency: "$", raw: "$129.95" },
			store: "Marathon Sports",
			storeLink: "https://www.marathonsports.com/products/asics-mens-novablast-5",
			storeCount: 2,
			rating: 4.8,
			reviews: 11558,
			brand: "ASICS",
		},
	],
};

const AI_OVERVIEW = {
	shoppingCards: [
		{ title: "Search Result Card", position: 1, price: { value: 1, currency: "$", raw: "$1" }, store: "X" },
	],
	aioverview: {
		text: "Protein shakes…",
		inlineProducts: [
			{
				title: "GNC Total Lean Shake 25",
				position: 1,
				productLink: "https://www.google.com/search?ibp=oshop&prds=pvt:hg&q=product",
				price: { value: 34.99, currency: "USD" },
				store: "GNC",
				rating: 4.58,
				productDocid: "5177836097609749793",
			},
		],
	},
};

const DATAFORSEO = {
	tasks: [
		{
			result: [
				{
					markdown: "Here are some options…",
					items: [
						{ type: "chat_gpt_text", markdown: "Here are some options…" },
						{
							type: "chat_gpt_products",
							rank_group: 1,
							rank_absolute: 2,
							items: [
								{
									type: "chat_gpt_products_element",
									title: "Nespresso Vertuo Next",
									price: 129.0,
									currency: "EUR",
									merchants: "Darty",
									url: "https://www.darty.com/nespresso-vertuo-next",
									domain: "www.darty.com",
									rating: { rating_type: "Max5", value: 4.3, votes_count: 812, rating_max: 5 },
								},
							],
						},
					],
				},
			],
		},
	],
};

describe("structured products", () => {
	it("reads ChatGPT shopping cards and inline products in the order shown, skipping non-products", () => {
		const products = structuredProducts(CHATGPT, "cloro");
		expect(products.map((product) => product.name)).toEqual([
			"Bose QuietComfort Ultra",
			"Apple AirPods Max",
			"Sony WH-1000XM5",
		]);
		expect(products[2]).toMatchObject({
			position: 3,
			productBrand: "Sony",
			price: 329.99,
			currency: "USD",
			priceText: "$329.99",
			merchant: "Best Buy + others",
			url: "https://www.bestbuy.com/site/sony-wh1000xm5",
			rating: 4.7,
			source: "structured",
			confidence: 1,
		});
		expect(products[1]).toMatchObject({ price: 579, currency: "EUR", merchant: "Apple" });
	});

	it("reads AI Mode cards, keeping a price it cannot read as text", () => {
		const [first, second] = structuredProducts(AI_MODE, "cloro");
		expect(first).toMatchObject({
			name: "ASICS Women's Gel-Nimbus 27",
			price: 149.99,
			currency: "USD",
			priceText: "$149.99",
			merchant: "Zappos",
			url: "https://www.zappos.com/p/asics-gel-nimbus-27",
		});
		expect(second).toMatchObject({ name: "Installment Only Shoe", merchant: null, url: null, priceText: "4 x $37.50" });
	});

	it("reads Gemini's maker and store link", () => {
		expect(structuredProducts(GEMINI, "cloro")[0]).toMatchObject({
			productBrand: "ASICS",
			merchant: "Marathon Sports",
			url: "https://www.marathonsports.com/products/asics-mens-novablast-5",
		});
	});

	it("reads the AI Overview's products, not the search page's shopping cards", () => {
		const products = structuredProducts(AI_OVERVIEW, "cloro");
		expect(products).toHaveLength(1);
		expect(products[0]).toMatchObject({ name: "GNC Total Lean Shake 25", price: 34.99, currency: "USD" });
	});

	it("reads nothing from an AI Overview run whose payload has no overview", () => {
		const { aioverview: _, ...searchPageOnly } = AI_OVERVIEW;
		expect(structuredProducts(searchPageOnly, "cloro", "google-ai-overview")).toEqual([]);
		expect(structuredProducts(AI_OVERVIEW, "cloro", "google-ai-overview")).toHaveLength(1);
	});

	it("reads DataForSEO's ChatGPT products", () => {
		expect(structuredProducts(DATAFORSEO, "dataforseo")).toEqual([
			expect.objectContaining({
				name: "Nespresso Vertuo Next",
				price: 129,
				currency: "EUR",
				merchant: "Darty",
				url: "https://www.darty.com/nespresso-vertuo-next",
				rating: 4.3,
				position: 1,
			}),
		]);
	});

	it("gives nothing for other providers or malformed payloads", () => {
		expect(structuredProducts(CHATGPT, "openai-api")).toEqual([]);
		expect(structuredProducts({ shoppingCards: "oops" }, "cloro")).toEqual([]);
		expect(structuredProducts(null, "dataforseo")).toEqual([]);
	});
});

describe("Cloro ChatGPT shopping cards", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	async function submittedInclude(): Promise<unknown> {
		vi.stubEnv("CLORO_API_KEY", "test-key");
		const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
			const body = init?.body ? JSON.parse(String(init.body)) : null;
			return new Response(
				JSON.stringify(
					body
						? { task: { id: "t1", status: "COMPLETED" } }
						: { task: { id: "t1", status: "COMPLETED" }, response: CHATGPT },
				),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});
		vi.stubGlobal("fetch", fetchMock);
		// Only the request matters here; the task settles on submission, with no answer to keep.
		await cloro.run("chatgpt", "best headphones").catch(() => undefined);
		return JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).payload.include;
	}

	it("are a paid add-on, asked for only when the operator opts in", async () => {
		expect(await submittedInclude()).not.toHaveProperty("shopping");
		vi.stubEnv("CLORO_CHATGPT_SHOPPING", "1");
		expect(await submittedInclude()).toMatchObject({ markdown: true, shopping: true });
	});
});
