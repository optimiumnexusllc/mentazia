import { fakeFetcher } from "@workspace/lib/agentic/fake-fetch";
import {
	ensureAgentSettings,
	recommendedFeedProducts,
	refreshBrandFeed,
	rotateAgentToken,
	updateAgentSettings,
} from "@workspace/lib/agentic/store";
import { db } from "@workspace/lib/db/db";
import { insertRuns } from "@workspace/lib/db/runs";
import { agentFeedItems } from "@workspace/lib/db/schema-agentic";
import { brandFacts } from "@workspace/lib/db/schema-facts";
import { deriveShopping } from "@workspace/lib/shopping/derive";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { forgetBrandKnowledge, handleBrandMcpPost, serveAsk, serveFeedFile, serveServerCard } from "@/server/agentic";
import { createBrand, createPrompt, deleteBrand } from "@/test/integration/stats-fixtures";

const SHOP = "https://shop-a.example";

const shopifyProducts = {
	products: [
		{
			id: 1,
			title: "Krups Evidence One",
			handle: "evidence-one",
			body_html: "<p>Machine à café à grain</p>",
			vendor: "Krups",
			images: [{ src: "https://cdn.shop-a.example/1.jpg" }],
			variants: [{ id: 11, title: "Default Title", price: "599.00", available: true, barcode: "4006381333931" }],
		},
		{
			id: 2,
			title: "Broken",
			handle: "broken",
			body_html: "",
			vendor: "Krups",
			images: [],
			variants: [{ id: 21, title: "Default Title", price: "10.00", available: true }],
		},
	],
};

let brandA: string;
let brandB: string;
let mcpA: string;
let mcpB: string;
let feedA: string;

function mcpRequest(body: unknown, headers: Record<string, string> = {}): Request {
	return new Request("https://app.example/api/brand-mcp/x", {
		method: "POST",
		headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
		body: JSON.stringify(body),
	});
}

async function call(token: string, tool: string, args: Record<string, unknown>, caller = "203.0.113.1") {
	const response = await handleBrandMcpPost(
		token,
		mcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
		caller,
	);
	return {
		status: response.status,
		body: (await response.json()) as { result?: { structuredContent: Record<string, unknown> } },
	};
}

beforeAll(async () => {
	brandA = await createBrand({ name: "Krups", website: SHOP });
	brandB = await createBrand({ name: "Autre Marque", website: "https://shop-b.example" });
	await db.insert(brandFacts).values([
		{ brandId: brandA, category: "founded", label: "Année de création", value: "1846" },
		{ brandId: brandB, category: "founded", label: "Année de création", value: "2020" },
	]);
	const settingsA = await updateAgentSettings(brandA, {
		feedEnabled: true,
		mcpEnabled: true,
		defaultCurrency: "EUR",
		storeCountry: "FR",
		targetCountries: ["FR"],
		profile: {
			summary: "Petit électroménager",
			email: "contact@shop-a.example",
			phone: "",
			faq: [{ question: "Livrez-vous en Belgique ?", answer: "Oui, sous 5 jours." }],
			locations: [],
			links: [],
		},
	});
	const settingsB = await updateAgentSettings(brandB, { mcpEnabled: true });
	mcpA = settingsA.mcpToken;
	feedA = settingsA.feedToken;
	mcpB = settingsB.mcpToken;
});

afterAll(async () => {
	await deleteBrand(brandA);
	await deleteBrand(brandB);
});

describe("hosted product feed", () => {
	it("imports a Shopify catalog, keeps rejected rows unpublished and serves every format", async () => {
		const { fetcher } = fakeFetcher({
			[`${SHOP}/meta.json`]: { body: JSON.stringify({ currency: "EUR" }) },
			[`${SHOP}/products.json?limit=250&page=1`]: { body: JSON.stringify(shopifyProducts) },
		});
		const stats = await refreshBrandFeed(brandA, { fetcher });
		expect(stats).toMatchObject({ total: 2, valid: 1, rejected: 1, source: "shopify" });

		const jsonl = await serveFeedFile(feedA, "products.jsonl");
		expect(jsonl.status).toBe(200);
		const lines = (await jsonl.text())
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line));
		expect(lines).toEqual([
			expect.objectContaining({
				item_id: "shopify-11",
				price: "599.00 EUR",
				gtin: "4006381333931",
				seller_name: "Krups",
			}),
		]);
		const xml = await serveFeedFile(feedA, "products.xml");
		expect(await xml.text()).toContain("<g:id>shopify-11</g:id>");
		expect((await serveFeedFile(feedA, "products.tsv")).headers.get("content-type")).toContain("tab-separated");
		expect((await serveFeedFile(feedA, "products.csv")).status).toBe(404);
	});

	it("keeps the published feed when the shop stops answering", async () => {
		const { fetcher } = fakeFetcher({});
		await expect(refreshBrandFeed(brandA, { fetcher })).rejects.toThrow();
		const rows = await db.select().from(agentFeedItems).where(eq(agentFeedItems.brandId, brandA));
		expect(rows).toHaveLength(2);
	});

	it("answers 404 for an unknown token, a switched-off feed and a rotated token", async () => {
		expect((await serveFeedFile("mzp_0000000000000000000000000000000x", "products.json")).status).toBe(404);
		const settingsB = await ensureAgentSettings(brandB);
		expect((await serveFeedFile(settingsB.feedToken, "products.json")).status).toBe(404);
		const rotated = await rotateAgentToken(brandA, "feed");
		expect((await serveFeedFile(feedA, "products.json")).status).toBe(404);
		expect((await serveFeedFile(rotated.feedToken, "products.json")).status).toBe(200);
		feedA = rotated.feedToken;
	});

	it("shows which feed products tracked AI answers recommended", async () => {
		const promptId = await createPrompt(brandA, { value: "meilleure machine à café" });
		await insertRuns(db, [
			{
				promptId,
				brandId: brandA,
				model: "chatgpt",
				provider: "cloro",
				version: "test",
				webSearchEnabled: true,
				rawOutput: {
					text: "Choix",
					shoppingCards: [
						{
							products: [
								{
									title: "Krups Evidence One Noir",
									position: 2,
									url: `${SHOP}/products/evidence-one`,
									price: "€599,00",
								},
							],
						},
					],
				},
				webQueries: [],
				textContent: "Choix",
				createdAt: new Date(),
			},
		]);
		await deriveShopping(brandA);
		const recommended = await recommendedFeedProducts(brandA, 30);
		expect(recommended).toEqual([
			expect.objectContaining({ itemId: "shopify-11", answers: 1, bestPosition: 1, models: ["chatgpt"] }),
		]);
	});
});

describe("Brand MCP endpoint", () => {
	it("lists read-only tools and answers from the brand's own data only", async () => {
		const list = await handleBrandMcpPost(
			mcpA,
			mcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
			"203.0.113.2",
		);
		const tools = ((await list.json()) as { result: { tools: Array<{ name: string }> } }).result.tools;
		expect(tools.map((tool) => tool.name)).toContain("search_products");

		const products = await call(mcpA, "search_products", { query: "Evidence" });
		expect(products.body.result?.structuredContent.products).toEqual([
			expect.objectContaining({ item_id: "shopify-11" }),
		]);
		const profileA = await call(mcpA, "get_brand_profile", {});
		const profileB = await call(mcpB, "get_brand_profile", {});
		expect(profileA.body.result?.structuredContent).toMatchObject({ name: "Krups", facts: [{ value: "1846" }] });
		expect(profileB.body.result?.structuredContent).toMatchObject({
			name: "Autre Marque",
			facts: [{ value: "2020" }],
			product_count: 0,
		});
		const leak = await call(mcpB, "search_products", { query: "Evidence" });
		expect(leak.body.result?.structuredContent.products).toEqual([]);
	});

	it("refuses a switched-off endpoint as if it did not exist", async () => {
		await updateAgentSettings(brandB, { mcpEnabled: false });
		forgetBrandKnowledge(brandB);
		const refused = await call(mcpB, "get_brand_profile", {});
		expect(refused.status).toBe(404);
		expect((await call("mzm_unknown", "get_brand_profile", {})).status).toBe(404);
		await updateAgentSettings(brandB, { mcpEnabled: true });
	});

	it("stops reading an oversized request body as soon as it passes the limit", async () => {
		let pulled = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled += 1;
				controller.enqueue(new TextEncoder().encode(" ".repeat(16_000)));
			},
		});
		const request = new Request("https://app.example/api/brand-mcp/x", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body,
			duplex: "half",
		} as RequestInit);
		const response = await handleBrandMcpPost(mcpA, request, "198.51.100.9");
		expect(((await response.json()) as { error?: { code: number } }).error?.code).toBe(-32700);
		expect(pulled).toBeLessThan(10);
	});

	it("limits one caller to 30 calls a minute", async () => {
		const statuses = await Array.from({ length: 31 }).reduce<Promise<number[]>>(async (previous) => {
			const done = await previous;
			return [...done, (await call(mcpA, "get_brand_profile", {}, "198.51.100.7")).status];
		}, Promise.resolve([]));
		expect(statuses.slice(0, 30).every((status) => status === 200)).toBe(true);
		expect(statuses[30]).toBe(429);
		expect((await call(mcpA, "get_brand_profile", {}, "198.51.100.8")).status).toBe(200);
	});

	it("serves its Server Card and an NLWeb ask endpoint", async () => {
		const card = await serveServerCard(mcpA, "203.0.113.3", new Request("https://app.example/x"));
		expect(card.headers.get("content-type")).toBe("application/mcp-server-card+json");
		const etag = card.headers.get("etag") ?? "";
		const again = await serveServerCard(
			mcpA,
			"203.0.113.3",
			new Request("https://app.example/x", { headers: { "if-none-match": etag } }),
		);
		expect(again.status).toBe(304);

		const ask = await serveAsk(
			mcpA,
			new Request("https://app.example/api/brand-mcp/x/ask", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ query: { text: "livraison Belgique" } }),
			}),
			"203.0.113.4",
		);
		const answer = (await ask.json()) as { _meta: { response_type: string }; results: Array<{ "@type": string }> };
		expect(answer._meta.response_type).toBe("answer");
		expect(answer.results[0]?.["@type"]).toBe("Question");
	});
});
