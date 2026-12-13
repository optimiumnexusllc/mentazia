/**
 * Public endpoints that receive orders. Shopify: a webhook address with an unguessable token, every delivery
 * signed with the store's secret (checked on the raw bytes). WooCommerce: the plugin's batches, with the brand's
 * collection key, on the existing collection API. Both are limited in size and rate.
 */

import { RateLimiter } from "@workspace/lib/ai-bots";
import {
	MAX_ORDERS_PER_BATCH,
	type RevenueSettings,
	receiveShopify,
	receiveWooOrders,
	type ShopifyError,
	settingsForToken,
} from "@workspace/lib/revenue";
import { authenticate, json } from "./ai-collect";
import { clientAddress } from "./client-address";
import { BodyTooLarge, readCapped } from "./read-capped";

const KIB = 1_024;
const MIB = KIB * KIB;
/** A large order with many lines stays well under it. */
export const MAX_WEBHOOK_BYTES = MIB + MIB;
const MAX_ORDER_BATCH_BYTES = MIB;

const ADDRESS_BURST = 120;
const ADDRESS_PER_SECOND = 2;
/** Shopify retries a failed delivery a few times; a flash sale stays well under this. */
const TOKEN_BURST = 600;
const TOKEN_PER_SECOND = 5;
const BAD_SIGNATURE_BURST = 20;
const BAD_SIGNATURE_PER_SECOND = 0.1;
/** WooCommerce batches, by sender. */
const byAddress = new RateLimiter({ capacity: ADDRESS_BURST, perSecond: ADDRESS_PER_SECOND });
/**
 * Shopify posts every store's webhooks from the same pool of addresses, so nothing here is counted by sender
 * alone: one store's traffic or failures must never hold back another's. Unknown webhook addresses are limited
 * by sender (they belong to no store); signed deliveries by webhook address; unsigned ones by address and sender.
 */
const unknownBySender = new RateLimiter({ capacity: ADDRESS_BURST, perSecond: ADDRESS_PER_SECOND });
const signedByToken = new RateLimiter({ capacity: TOKEN_BURST, perSecond: TOKEN_PER_SECOND });
const unsignedByTokenAndSender = new RateLimiter({
	capacity: BAD_SIGNATURE_BURST,
	perSecond: BAD_SIGNATURE_PER_SECOND,
});
/** Outcomes that prove the sender holds the brand's secret. */
const SIGNED: ReadonlySet<ShopifyError> = new Set(["other_store", "invalid_json"]);

const OK = 200;
const ACCEPTED = 202;
const BAD_REQUEST = 400;
const UNAUTHORIZED = 401;
const NOT_FOUND = 404;
const CONFLICT = 409;
const TOO_LARGE = 413;
const TOO_MANY = 429;

const ERROR_STATUS: Record<ShopifyError, number> = {
	no_secret: UNAUTHORIZED,
	invalid_signature: UNAUTHORIZED,
	other_store: CONFLICT,
	invalid_json: BAD_REQUEST,
};

function plain(body: unknown, status: number, extra: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra },
	});
}

/** The body's exact bytes: the signature covers them, not a decoded and re-encoded copy. */
export async function readBytes(request: Request, max: number): Promise<Uint8Array> {
	const declared = Number(request.headers.get("content-length") ?? 0);
	if (declared > max) throw new BodyTooLarge();
	if (!request.body) return new Uint8Array();
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	const next = async (size: number): Promise<Uint8Array> => {
		const { done, value } = await reader.read();
		if (done) return new Uint8Array(Buffer.concat(chunks));
		if (size + value.byteLength > max) {
			await reader.cancel();
			throw new BodyTooLarge();
		}
		chunks.push(value);
		return next(size + value.byteLength);
	};
	return next(0);
}

const TOKEN_HINT_CHARS = 4;

/**
 * The brand's webhook address as the page shows it. Whoever has it can make the brand's server work and fill
 * its error state, so only administrators get it whole; other members see its last characters, to check which
 * address Shopify uses. Administrators also learn until when the address before the last key change still works.
 */
export function shopifyAddress(
	settings: Pick<RevenueSettings, "webhookToken" | "previousTokenUntil">,
	canManage: boolean,
	base: string,
	now = new Date(),
): { webhookUrl: string | null; webhookHint: string; previousAddressUntil: string | null } {
	const path = `${base}/api/revenue/shopify/`;
	const until = settings.previousTokenUntil;
	return {
		webhookUrl: canManage ? `${path}${settings.webhookToken}` : null,
		webhookHint: `${path}mzr_…${settings.webhookToken.slice(-TOKEN_HINT_CHARS)}`,
		previousAddressUntil: canManage && until && until > now ? until.toISOString() : null,
	};
}

const rateLimited = () => plain({ error: "rate_limited" }, TOO_MANY, { "Retry-After": "60" });

/** POST /api/revenue/shopify/$token */
export async function handleShopifyWebhook(request: Request, token: string): Promise<Response> {
	const sender = clientAddress(request.headers);
	const unsignedKey = `${token}|${sender}`;
	if (!signedByToken.has(token) || !unsignedByTokenAndSender.has(unsignedKey)) return rateLimited();
	const settings = await settingsForToken(token);
	if (!settings) {
		if (!unknownBySender.take(sender)) return rateLimited();
		return plain({ error: "unknown_address" }, NOT_FOUND);
	}
	let rawBody: Uint8Array;
	try {
		rawBody = await readBytes(request, MAX_WEBHOOK_BYTES);
	} catch (error) {
		if (error instanceof BodyTooLarge) return plain({ error: "too_large" }, TOO_LARGE);
		return plain({ error: "unreadable_body" }, BAD_REQUEST);
	}
	const outcome = await receiveShopify({
		settings,
		topic: request.headers.get("x-shopify-topic"),
		hmac: request.headers.get("x-shopify-hmac-sha256"),
		shop: request.headers.get("x-shopify-shop-domain"),
		rawBody,
	});
	if (outcome.ok || SIGNED.has(outcome.error)) signedByToken.take(token);
	else unsignedByTokenAndSender.take(unsignedKey);
	if (outcome.ok) return plain({ ok: true, result: outcome.result }, OK);
	return plain({ error: outcome.error }, ERROR_STATUS[outcome.error]);
}

/** POST /api/collect/v1/orders: `{ orders: [...] }`, with the brand's secret collection key. */
export async function handleOrders(request: Request): Promise<Response> {
	if (!byAddress.take(clientAddress(request.headers))) {
		return json({ error: "rate_limited" }, TOO_MANY, { "Retry-After": "10" });
	}
	let body: unknown;
	try {
		body = JSON.parse(await readCapped(request, MAX_ORDER_BATCH_BYTES));
	} catch (error) {
		if (error instanceof BodyTooLarge) return json({ error: "too_large", maxBytes: MAX_ORDER_BATCH_BYTES }, TOO_LARGE);
		return json({ error: "invalid_json" }, BAD_REQUEST);
	}
	// Without `site`, only the secret key is accepted: the browser script's public id can't report orders.
	const auth = await authenticate(request, null);
	if (auth instanceof Response) return auth;
	const result = await receiveWooOrders(auth.brandId, body);
	if (!result) {
		return json(
			{ error: "invalid_batch", message: `Expected { orders: [...] }, ${MAX_ORDERS_PER_BATCH} at most` },
			BAD_REQUEST,
		);
	}
	return json(result, ACCEPTED);
}
