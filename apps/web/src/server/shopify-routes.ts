/**
 * The two public Shopify routes of Mentazia's app: the OAuth callback (trusted
 * only after HMAC, shop host, single-use state and the signed-in person are
 * checked, see shopify-oauth.ts) and the app's webhooks (uninstall and the
 * mandatory privacy topics, checked by their HMAC before anything is done).
 */

import {
	finishShopifyInstall,
	forgetShop,
	OauthError,
	SHOP_DOMAIN,
	SHOPIFY_WEBHOOK_TOPICS,
	saveShopifyGrant,
	shopifyApp,
	verifyShopifyWebhook,
} from "@workspace/lib/connectors";
import { getAuthSession } from "@/lib/auth/helpers";

const HTTP_FOUND = 302;
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_LARGE = 413;
const MAX_WEBHOOK_BYTES = 256_000;
const FALLBACK_PATH = "/app";

export interface ShopifyRouteDeps {
	readonly userId?: () => Promise<string | null>;
	readonly finish?: typeof finishShopifyInstall;
	readonly save?: typeof saveShopifyGrant;
	readonly forget?: typeof forgetShop;
}

function redirect(path: string, result: string): Response {
	const separator = path.includes("?") ? "&" : "?";
	return new Response(null, {
		status: HTTP_FOUND,
		headers: {
			location: `${path}${separator}connector=shopify&result=${encodeURIComponent(result)}`,
			"cache-control": "no-store",
		},
	});
}

async function signedInUser(): Promise<string | null> {
	return (await getAuthSession())?.user.id ?? null;
}

export async function shopifyCallbackResponse(request: Request, deps: ShopifyRouteDeps = {}): Promise<Response> {
	const params = new URL(request.url).searchParams;
	try {
		const grant = await (deps.finish ?? finishShopifyInstall)(params, await (deps.userId ?? signedInUser)());
		try {
			await (deps.save ?? saveShopifyGrant)(grant);
			return redirect(grant.returnPath, "ok");
		} catch {
			return redirect(grant.returnPath, "test-failed");
		}
	} catch (error) {
		return redirect(FALLBACK_PATH, error instanceof OauthError ? error.reason : "failed");
	}
}

const PRIVACY_ONLY = new Set<string>(["customers/data_request", "customers/redact"]);

export async function shopifyWebhookResponse(request: Request, deps: ShopifyRouteDeps = {}): Promise<Response> {
	const app = shopifyApp();
	if (!app) return new Response(null, { status: HTTP_NOT_FOUND });
	const length = Number(request.headers.get("content-length") ?? 0);
	if (length > MAX_WEBHOOK_BYTES) return new Response(null, { status: HTTP_TOO_LARGE });
	const body = await request.text();
	if (
		body.length > MAX_WEBHOOK_BYTES ||
		!verifyShopifyWebhook(body, request.headers.get("x-shopify-hmac-sha256"), app.secret)
	) {
		return new Response(null, { status: HTTP_UNAUTHORIZED });
	}
	const topic = request.headers.get("x-shopify-topic") ?? "";
	const shop = request.headers.get("x-shopify-shop-domain") ?? "";
	const known = (SHOPIFY_WEBHOOK_TOPICS as readonly string[]).includes(topic);
	if (known && !PRIVACY_ONLY.has(topic) && SHOP_DOMAIN.test(shop)) {
		await (deps.forget ?? forgetShop)(shop, topic);
	}
	return new Response(null, { status: HTTP_OK });
}
