/**
 * Public endpoints of mobile money. The webhook address carries a random token
 * per provider (rotatable in the console), checked before the body is read; the
 * body is read up to a small limit (as raw bytes, which pawaPay's digest covers),
 * its signature checked by the provider module, and senders that fail the check
 * are slowed down. CinetPay pings the address with GET and expects 200. pawaPay
 * callbacks are signed over the configured address (APP_URL), not the Host received.
 */

import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import { isMobileMoneyProviderId } from "@workspace/config/mobile-money";
import { notifyActivated } from "@workspace/deployment/mobile-money";
import { RateLimiter } from "@workspace/lib/ai-bots";
import { receiveWebhook, webhookTokenMatches } from "@workspace/lib/mobile-money";
import { clientAddress } from "./client-address";
import { BodyTooLarge, readCappedRaw } from "./read-capped";

/** Providers send a few hundred bytes to a few kilobytes. */
const KIB = 1024;
const WEBHOOK_KIB = 64;
export const MAX_WEBHOOK_BYTES = WEBHOOK_KIB * KIB;

const OK = 200;
const SEE_OTHER = 303;
const TOO_LARGE = 413;
const TOO_MANY = 429;
const BAD_REQUEST = 400;
const NOT_FOUND = 404;
const ANY_BURST = 120;
const ANY_PER_SECOND = 2;
const UNSIGNED_BURST = 20;
const UNSIGNED_PER_SECOND = 0.1;

const bySender = new RateLimiter({ capacity: ANY_BURST, perSecond: ANY_PER_SECOND });
const unsignedBySender = new RateLimiter({ capacity: UNSIGNED_BURST, perSecond: UNSIGNED_PER_SECOND });

function json(body: unknown, status: number): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
	});
}

export function handleWebhookPing(): Response {
	return json({ ok: true }, OK);
}

/** POST /api/mobile-money/webhook/$provider/$token */
export async function handleMobileMoneyWebhook(request: Request, provider: string, token: string): Promise<Response> {
	const sender = clientAddress(request.headers);
	if (!unsignedBySender.has(sender) || !bySender.take(sender)) {
		return new Response(JSON.stringify({ error: "rate_limited" }), {
			status: TOO_MANY,
			headers: { "Content-Type": "application/json", "Retry-After": "60" },
		});
	}
	// An address that is not ours is refused before a byte of its body is read.
	if (!isMobileMoneyProviderId(provider) || !(await webhookTokenMatches(provider, token))) {
		unsignedBySender.take(sender);
		return json({ error: "unknown_address" }, NOT_FOUND);
	}
	let body: { bytes: Uint8Array; text: string };
	try {
		body = await readCappedRaw(request, MAX_WEBHOOK_BYTES);
	} catch (error) {
		if (error instanceof BodyTooLarge) return json({ error: "too_large" }, TOO_LARGE);
		return json({ error: "unreadable_body" }, BAD_REQUEST);
	}
	const outcome = await receiveWebhook({
		provider,
		token,
		headers: request.headers,
		rawBody: body.text,
		rawBytes: body.bytes,
		appUrl: getEnv("APP_URL", DEFAULT_APP_URL),
	});
	if (!outcome.signed) unsignedBySender.take(sender);
	if (outcome.activatedPaymentId) await notifyActivated(outcome.activatedPaymentId);
	return json(outcome.body, outcome.httpStatus);
}

/**
 * Where the provider sends the customer back (CinetPay may use POST). Nothing in
 * the request is believed: it only leads to the page that asks the server.
 */
export function handleMobileMoneyReturn(paymentId: string): Response {
	const safe = encodeURIComponent(paymentId);
	return new Response(null, {
		status: SEE_OTHER,
		headers: { Location: `/mobile-money/${safe}`, "Cache-Control": "no-store" },
	});
}
