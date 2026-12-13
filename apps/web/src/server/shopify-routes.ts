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
import { BodyTooLarge, readCapped } from "@/server/read-capped";

const HTTP_FOUND = 302;
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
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
/** Shopify retries a failed delivery eight times over four hours; older deliveries are replays. */
const DELIVERY_WINDOW_MS = 6 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_REMEMBERED = 10_000;
const seenDeliveries = new Map<string, number>();

/** In memory: a restart forgets, which the time window covers. */
function firstDelivery(id: string, now: number): boolean {
	for (const [key, at] of seenDeliveries) {
		if (now - at <= DELIVERY_WINDOW_MS && seenDeliveries.size < MAX_REMEMBERED) break;
		seenDeliveries.delete(key);
	}
	if (seenDeliveries.has(id)) return false;
	seenDeliveries.set(id, now);
	return true;
}

function fresh(triggeredAt: string | null, now: number): boolean {
	if (!triggeredAt) return true;
	const at = Date.parse(triggeredAt);
	return Number.isFinite(at) && at <= now + CLOCK_SKEW_MS && now - at <= DELIVERY_WINDOW_MS;
}

/** The store the payload is about (shop object or privacy payload) must be the one the header names. */
function sameShop(body: string, shop: string): boolean {
	let payload: unknown;
	try {
		payload = JSON.parse(body);
	} catch {
		return false;
	}
	const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
	const named = [record.myshopify_domain, record.shop_domain].filter((value) => typeof value === "string");
	return named.every((value) => value === shop);
}

async function bodyOrRefusal(request: Request): Promise<string | Response> {
	try {
		return await readCapped(request, MAX_WEBHOOK_BYTES);
	} catch (error) {
		if (error instanceof BodyTooLarge) return new Response(null, { status: HTTP_TOO_LARGE });
		throw error;
	}
}

/** A signed delivery still to act on, or the status to answer without acting. */
function skipStatus(request: Request, body: string, shop: string, now: number): number | null {
	if (!SHOP_DOMAIN.test(shop) || !sameShop(body, shop)) return HTTP_BAD_REQUEST;
	if (!fresh(request.headers.get("x-shopify-triggered-at"), now)) return HTTP_OK;
	const deliveryId = request.headers.get("x-shopify-webhook-id");
	return deliveryId && seenDeliveries.has(deliveryId) ? HTTP_OK : null;
}

export async function shopifyWebhookResponse(
	request: Request,
	deps: ShopifyRouteDeps = {},
	now = Date.now(),
): Promise<Response> {
	const app = shopifyApp();
	if (!app) return new Response(null, { status: HTTP_NOT_FOUND });
	const body = await bodyOrRefusal(request);
	if (body instanceof Response) return body;
	if (!verifyShopifyWebhook(body, request.headers.get("x-shopify-hmac-sha256"), app.secret)) {
		return new Response(null, { status: HTTP_UNAUTHORIZED });
	}
	const topic = request.headers.get("x-shopify-topic") ?? "";
	const shop = request.headers.get("x-shopify-shop-domain") ?? "";
	const skip = skipStatus(request, body, shop, now);
	if (skip !== null) return new Response(null, { status: skip });
	const known = (SHOPIFY_WEBHOOK_TOPICS as readonly string[]).includes(topic);
	if (known && !PRIVACY_ONLY.has(topic)) await (deps.forget ?? forgetShop)(shop, topic);
	const deliveryId = request.headers.get("x-shopify-webhook-id");
	if (deliveryId) firstDelivery(deliveryId, now);
	return new Response(null, { status: HTTP_OK });
}
