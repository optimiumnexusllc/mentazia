/**
 * Shopify order webhooks (orders/create, orders/updated, orders/paid, orders/cancelled, refunds/create). Each
 * delivery is signed: X-Shopify-Hmac-Sha256 is the base64 HMAC-SHA256 of the raw body, keyed with the signing
 * secret shown under Settings → Notifications → Webhooks (or the app's client secret for a webhook an app made).
 * The body must be checked byte for byte, before any JSON parsing.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { type OrderDraft, type RefundDraft, type ShopifyOrder, shopifyOrderDraft, shopifyRefunds } from "./orders";

export const SHOPIFY_ORDER_TOPICS = new Set(["orders/create", "orders/updated", "orders/paid", "orders/cancelled"]);
export const SHOPIFY_REFUND_TOPIC = "refunds/create";
const SHA256_BYTES = 32;

export function shopifyHmac(rawBody: Uint8Array | string, secret: string): string {
	return createHmac("sha256", secret).update(rawBody).digest("base64");
}

export function verifyShopifyHmac(rawBody: Uint8Array | string, header: string | null, secret: string): boolean {
	if (!header || !secret) return false;
	const given = Buffer.from(header.trim(), "base64");
	if (given.length !== SHA256_BYTES) return false;
	const expected = createHmac("sha256", secret).update(rawBody).digest();
	return timingSafeEqual(given, expected);
}

const MYSHOPIFY = ".myshopify.com";
const SHOP_LABEL = new Set("abcdefghijklmnopqrstuvwxyz0123456789-");

/** "acme.myshopify.com", as X-Shopify-Shop-Domain sends it; null for anything else. */
export function shopDomain(header: string | null): string | null {
	const value = (header ?? "").trim().toLowerCase();
	if (!value.endsWith(MYSHOPIFY)) return null;
	const label = value.slice(0, -MYSHOPIFY.length);
	return label !== "" && [...label].every((ch) => SHOP_LABEL.has(ch)) ? value : null;
}

export type ShopifyDelivery =
	| { kind: "order"; draft: OrderDraft }
	| { kind: "refund"; orderId: string; refunds: RefundDraft[] }
	| { kind: "ignored"; reason: string };

export function parseShopifyDelivery(topic: string | null, body: unknown, now = new Date()): ShopifyDelivery {
	if (!body || typeof body !== "object") return { kind: "ignored", reason: "not-an-object" };
	if (topic === SHOPIFY_REFUND_TOPIC) {
		const refund = body as { order_id?: number | string };
		if (refund.order_id === undefined) return { kind: "ignored", reason: "no-order" };
		return { kind: "refund", orderId: String(refund.order_id), refunds: shopifyRefunds(refund, now) };
	}
	if (!topic || !SHOPIFY_ORDER_TOPICS.has(topic)) return { kind: "ignored", reason: "topic" };
	const draft = shopifyOrderDraft(body as ShopifyOrder);
	return draft ? { kind: "order", draft } : { kind: "ignored", reason: "invalid-order" };
}

/**
 * Shopify's customer journey of one order, through the GraphQL Admin API. Needs an access token with the
 * read_orders scope, which Mentazia's Shopify connector holds when the store installed it; the webhook alone
 * works without it.
 */
export const JOURNEY_QUERY = `query OrderJourney($id: ID!) {
  order(id: $id) {
    customerJourneySummary {
      ready
      firstVisit { landingPage referrerUrl source utmParameters { source } }
      lastVisit { landingPage referrerUrl source utmParameters { source } }
    }
  }
}`;

export const SHOPIFY_API_VERSION = "2026-10";
const JOURNEY_TIMEOUT_MS = 10_000;

export async function fetchCustomerJourney(
	shop: string,
	accessToken: string,
	orderId: string,
	fetcher: typeof fetch = fetch,
): Promise<unknown> {
	const domain = shopDomain(shop);
	if (!domain) throw new Error("Not a myshopify.com domain");
	const response = await fetcher(`https://${domain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
		method: "POST",
		headers: { "content-type": "application/json", "x-shopify-access-token": accessToken },
		body: JSON.stringify({ query: JOURNEY_QUERY, variables: { id: `gid://shopify/Order/${orderId}` } }),
		signal: AbortSignal.timeout(JOURNEY_TIMEOUT_MS),
	});
	if (!response.ok) throw new Error(`Shopify HTTP ${response.status}`);
	const json = (await response.json()) as { data?: { order?: { customerJourneySummary?: unknown } | null } };
	return json.data?.order?.customerJourneySummary ?? null;
}
