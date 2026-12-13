import { createHmac } from "node:crypto";
import { rotateCollectKey } from "@workspace/lib/ai-bots";
import { db } from "@workspace/lib/db/db";
import { revenueOrders } from "@workspace/lib/db/schema-roi";
import {
	orderHash,
	replaceGa4Orders,
	revenueSettingsFor,
	revenueView,
	saveCost,
	setShopifySecret,
	UNMATCHABLE_PREFIX,
} from "@workspace/lib/revenue";
import { buildRevenueReport } from "@workspace/lib/revenue/report";
import { revenueSectionFor } from "@workspace/lib/revenue/report-section";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fx from "./__fixtures__/revenue-integration.json";

Object.assign(process.env, { BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? fx.serverSecret });

const { createBrand, deleteBrand } = await import("@/test/integration/stats-fixtures");
const { handleShopifyWebhook, handleOrders } = await import("@/server/revenue-webhooks");
const { publicRevenue } = await import("@/server/revenue-api");
const { brandRevenueSchema } = await import("@/lib/api/schemas/revenue");

const NOW = new Date(fx.now);
let brandId: string;
let token: string;

function shopifyRequest(topic: string, body: unknown, options: { secret?: string; shop?: string } = {}) {
	const raw = JSON.stringify(body);
	return new Request(`https://app.example/api/revenue/shopify/${token}`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			"x-forwarded-for": "198.51.100.9",
			"x-shopify-topic": topic,
			"x-shopify-shop-domain": options.shop ?? fx.shop,
			"x-shopify-hmac-sha256": createHmac("sha256", options.secret ?? fx.secret)
				.update(raw)
				.digest("base64"),
		},
		body: raw,
	});
}

async function storedOrders(source: string) {
	return db
		.select()
		.from(revenueOrders)
		.where(and(eq(revenueOrders.brandId, brandId), eq(revenueOrders.source, source)));
}

beforeAll(async () => {
	brandId = await createBrand({ name: "Boutique Lumière", website: "https://boutique.example" });
	await setShopifySecret(brandId, fx.secret);
	token = (await revenueSettingsFor(brandId)).webhookToken;
});

afterAll(async () => {
	await deleteBrand(brandId);
});

describe("Shopify webhook", () => {
	it("refuses a delivery whose signature does not match the raw body", async () => {
		const response = await handleShopifyWebhook(
			shopifyRequest("orders/create", fx.order, { secret: "wrong-secret-0000000000" }),
			token,
		);
		expect(response.status).toBe(fx.status.unauthorized);
		expect(await storedOrders("shopify")).toHaveLength(0);
	});

	it("stores a signed order with its AI assistant and no customer data", async () => {
		const response = await handleShopifyWebhook(shopifyRequest("orders/create", fx.order), token);
		expect(response.status).toBe(fx.status.ok);
		const [row] = await storedOrders("shopify");
		expect(row).toMatchObject({
			lastAssistant: "chatgpt",
			landingPath: "/produits/sac",
			status: "paid",
			amount: fx.orderAmount,
		});
		expect(JSON.stringify(row)).not.toContain(String(fx.order.id));
		expect(JSON.stringify(row)).not.toContain("awa@example.com");
	});

	it("records refunds once and ignores a late, older update", async () => {
		await handleShopifyWebhook(shopifyRequest("refunds/create", fx.refund), token);
		await handleShopifyWebhook(shopifyRequest("refunds/create", fx.refund), token);
		const stale = { ...fx.order, updated_at: "2026-12-01T00:00:00Z", cancelled_at: "2026-12-01T00:00:00Z" };
		await handleShopifyWebhook(shopifyRequest("orders/updated", stale), token);
		const [row] = await storedOrders("shopify");
		expect(row.status).toBe("paid");
	});

	it("refuses another store once the first one is pinned, and an unknown address", async () => {
		const other = await handleShopifyWebhook(
			shopifyRequest("orders/create", fx.order, { shop: "other-shop.myshopify.com" }),
			token,
		);
		expect(other.status).toBe(fx.status.conflict);
		const unknown = await handleShopifyWebhook(shopifyRequest("orders/create", fx.order), "mzr_unknown");
		expect(unknown.status).toBe(fx.status.notFound);
	});
});

describe("WooCommerce orders through the collection API", () => {
	it("accepts the plugin's batch with the secret key only", async () => {
		const { key } = await rotateCollectKey(brandId);
		const post = (headers: Record<string, string>, body: unknown) =>
			handleOrders(
				new Request("https://app.example/api/collect/v1/orders", {
					method: "POST",
					headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.10", ...headers },
					body: JSON.stringify(body),
				}),
			);
		const accepted = await post({ authorization: `Bearer ${key}` }, { orders: [fx.woo, { id: "x" }] });
		expect(accepted.status).toBe(fx.status.accepted);
		expect(await accepted.json()).toEqual({ accepted: 1, rejected: 1 });
		const anonymous = await post({}, { orders: [fx.woo] });
		expect(anonymous.status).toBe(fx.status.unauthorized);
		const [row] = await storedOrders("woocommerce");
		expect(row).toMatchObject({ lastAssistant: "perplexity", firstAssistant: "chatgpt", currency: "XOF" });
	});
});

describe("revenue view", () => {
	beforeAll(async () => {
		const day = new Date(fx.ga4Day);
		const ga4 = (id: string, aggregate: boolean) => {
			const key = aggregate ? `${UNMATCHABLE_PREFIX}${orderHash(brandId, id)}` : orderHash(brandId, id);
			return {
				source: "ga4" as const,
				orderKey: key,
				matchKeys: [key],
				occurredAt: day,
				currency: "EUR",
				amount: fx.ga4Amount,
				status: "paid" as const,
				last: { assistant: "chatgpt", evidence: "ga4-session" as const, landingPath: "/" },
				first: null,
				sourceUpdatedAt: null,
				refunds: [],
			};
		};
		await replaceGa4Orders(brandId, new Date(fx.ga4Since), [ga4(fx.order.name, false), ga4("row", true)]);
		await saveCost(brandId, { month: "2026-11", currency: "EUR", subscription: fx.cost, services: 0, content: 0 });
		await saveCost(brandId, { month: "2026-12", currency: "XOF", subscription: fx.costXof, services: 0, content: 0 });
	});

	it("deduplicates GA4 against the store, converts CFA francs at the fixed parity and computes the ROI", async () => {
		const view = await revenueView(brandId, { days: fx.days, now: NOW });
		expect(view.dedupe.duplicates).toBe(1);
		expect(view.dedupe.unmatched.orders).toBe(1);
		expect(view.current.lastClick.orders).toBe(fx.expected.orders);
		expect(view.current.lastClick.revenue.amount).toBeCloseTo(fx.expected.revenue, fx.digits);
		expect(view.current.lastClick.revenue.unconverted).toEqual({});
		expect(view.current.firstTouch.orders).toBe(1);
		expect(view.roi.cost).toBeCloseTo(fx.expected.cost, fx.digits);
		expect(view.roi.current?.roi).toBeCloseTo(
			(fx.expected.revenue - fx.expected.cost) / fx.expected.cost,
			fx.roiDigits,
		);
		expect(view.rates.map((rate) => rate.source)).toContain("fixed:BCEAO");
		expect(brandRevenueSchema.safeParse(publicRevenue(brandId, view)).success).toBe(true);
	});

	it("renders the monthly one-page PDF", async () => {
		const pdf = await buildRevenueReport(brandId, { locale: "fr", now: new Date(fx.reportNow) });
		expect(Buffer.from(pdf.bytes.slice(0, fx.pdfMagic.length)).toString()).toBe(fx.pdfMagic);
		expect(pdf.month).toBe("2026-12");
		expect(pdf.view.current.lastClick.orders).toBe(fx.expected.orders);
	});

	it("gives the client report a revenue section once there is data", async () => {
		expect(await revenueSectionFor(brandId, fx.days, NOW)).toBeTypeOf("function");
		const empty = await createBrand();
		expect(await revenueSectionFor(empty, fx.days, NOW)).toBeNull();
		await deleteBrand(empty);
	});
});
