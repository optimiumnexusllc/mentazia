import { OauthError, type ShopifyGrant } from "@workspace/lib/connectors";
import { describe, expect, it, vi } from "vitest";
import { shopifyCallbackResponse } from "@/server/shopify-routes";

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
