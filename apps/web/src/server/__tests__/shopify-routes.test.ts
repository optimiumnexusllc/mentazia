import { createHmac } from "node:crypto";
import { OauthError, type ShopifyGrant } from "@workspace/lib/connectors";
import { afterEach, describe, expect, it, vi } from "vitest";
import { shopifyCallbackResponse, shopifyWebhookResponse } from "@/server/shopify-routes";

const HTTP_FOUND = 302;
const CALLBACK = "https://app.example/api/connectors/shopify/callback?shop=acme.myshopify.com&code=x&state=s&hmac=h";

const grant: ShopifyGrant = {
	brandId: "b1",
	actorUserId: "u1",
	shop: "acme.myshopify.com",
	returnPath: "/app/org/acme/brand/b1/applied",
	accessToken: "t",
	refreshToken: null,
	accessExpiresAt: null,
	scopes: [],
};

describe("Shopify OAuth callback route", () => {
	it("sends the person back to the page they started from", async () => {
		const save = vi.fn(async () => ({}) as never);
		const response = await shopifyCallbackResponse(new Request(CALLBACK), {
			userId: async () => "u1",
			finish: async () => grant,
			save,
		});
		expect(response.status).toBe(HTTP_FOUND);
		expect(response.headers.get("location")).toBe("/app/org/acme/brand/b1/applied?connector=shopify&result=ok");
		expect(save).toHaveBeenCalledWith(grant);
	});

	it("says why it refused, on Mentazia's own pages only", async () => {
		const response = await shopifyCallbackResponse(new Request(CALLBACK), {
			userId: async () => null,
			finish: async () => {
				throw new OauthError("hmac");
			},
		});
		expect(response.headers.get("location")).toBe("/app?connector=shopify&result=hmac");
	});
});

describe("Shopify webhooks route", () => {
	const HTTP_OK = 200;
	const HTTP_BAD_REQUEST = 400;
	const HTTP_TOO_LARGE = 413;
	const SHOP = "acme.myshopify.com";
	const NOW = Date.parse("2026-12-13T12:00:00Z");
	const HOUR_MS = 3_600_000;
	const sign = (body: string) => createHmac("sha256", "app-secret").update(body).digest("base64");

	function delivery(body: string, headers: Record<string, string> = {}): Request {
		return new Request("https://app.example/api/connectors/shopify/webhooks", {
			method: "POST",
			body,
			headers: {
				"x-shopify-hmac-sha256": sign(body),
				"x-shopify-topic": "app/uninstalled",
				"x-shopify-shop-domain": SHOP,
				"x-shopify-triggered-at": new Date(NOW).toISOString(),
				...headers,
			},
		});
	}

	afterEach(() => {
		vi.unstubAllEnvs();
	});

	function withApp() {
		vi.stubEnv("SHOPIFY_API_KEY", "app-key");
		vi.stubEnv("SHOPIFY_API_SECRET", "app-secret");
		return vi.fn(async () => 1);
	}

	it("stops reading a body sent in chunks once it passes the limit", async () => {
		const forget = withApp();
		const chunk = new Uint8Array(64_000);
		let pulled = 0;
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled += 1;
				controller.enqueue(chunk);
			},
		});
		const request = new Request("https://app.example/api/connectors/shopify/webhooks", {
			method: "POST",
			body: stream,
			duplex: "half",
		} as RequestInit);
		expect((await shopifyWebhookResponse(request, { forget }, NOW)).status).toBe(HTTP_TOO_LARGE);
		expect(pulled).toBeLessThan(10);
		expect(forget).not.toHaveBeenCalled();
	});

	it("acts only on the store the payload names, once per delivery, while it is recent", async () => {
		const forget = withApp();
		const other = delivery(JSON.stringify({ myshopify_domain: "evil.myshopify.com" }), {
			"x-shopify-webhook-id": "w-0",
		});
		expect((await shopifyWebhookResponse(other, { forget }, NOW)).status).toBe(HTTP_BAD_REQUEST);

		const body = JSON.stringify({ myshopify_domain: SHOP, domain: "www.acme.example" });
		const first = delivery(body, { "x-shopify-webhook-id": "w-1" });
		const replay = delivery(body, { "x-shopify-webhook-id": "w-1" });
		expect((await shopifyWebhookResponse(first, { forget }, NOW)).status).toBe(HTTP_OK);
		expect((await shopifyWebhookResponse(replay, { forget }, NOW)).status).toBe(HTTP_OK);
		expect(forget).toHaveBeenCalledTimes(1);

		const stale = delivery(body, {
			"x-shopify-webhook-id": "w-2",
			"x-shopify-triggered-at": new Date(NOW - 7 * HOUR_MS).toISOString(),
		});
		expect((await shopifyWebhookResponse(stale, { forget }, NOW)).status).toBe(HTTP_OK);
		expect(forget).toHaveBeenCalledTimes(1);
	});
});
