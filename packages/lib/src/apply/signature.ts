/**
 * Requests to the WordPress extension are signed with the secret shared at
 * pairing (HMAC-SHA256 over a timestamp, a single-use nonce, the method, the
 * REST route and the body's hash), and the extension signs its answer the same
 * way, so neither side acts on a message the other did not write. The PHP side
 * (class-apply.php) builds the same strings.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export interface SignedHeaders {
	readonly "x-mentazia-timestamp": string;
	readonly "x-mentazia-nonce": string;
	readonly "x-mentazia-signature": string;
}

const VERSION = "v1";
const NONCE_BYTES = 16;
const SECRET_BYTES = 32;
const MS_PER_SECOND = 1000;
export const PAIRING_PREFIX = "mzwp1_";

function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

function hmac(secret: string, text: string): string {
	return createHmac("sha256", secret).update(text).digest("hex");
}

export function requestCanonical(
	timestamp: string,
	nonce: string,
	method: string,
	route: string,
	body: string,
): string {
	return [VERSION, timestamp, nonce, method.toUpperCase(), route, sha256(body)].join("\n");
}

export function responseCanonical(nonce: string, body: string): string {
	return [`${VERSION}-response`, nonce, sha256(body)].join("\n");
}

export function signRequest(
	secret: string,
	method: string,
	route: string,
	body: string,
	now = Date.now(),
	nonce = randomBytes(NONCE_BYTES).toString("hex"),
): SignedHeaders {
	const timestamp = String(Math.floor(now / MS_PER_SECOND));
	return {
		"x-mentazia-timestamp": timestamp,
		"x-mentazia-nonce": nonce,
		"x-mentazia-signature": hmac(secret, requestCanonical(timestamp, nonce, method, route, body)),
	};
}

function sameHex(a: string, b: string): boolean {
	const left = Buffer.from(a, "utf8");
	const right = Buffer.from(b, "utf8");
	return left.length === right.length && timingSafeEqual(left, right);
}

/** The extension's answer carries our nonce back, signed: proof it holds the secret and answered this request. */
export function verifyResponse(secret: string, nonce: string, body: string, signature: string | null): boolean {
	return Boolean(signature) && sameHex(hmac(secret, responseCanonical(nonce, body)), signature ?? "");
}

/** A fresh shared secret and the code the customer pastes into WordPress. */
export function newPairingSecret(): { secret: string; code: string } {
	const secret = randomBytes(SECRET_BYTES).toString("base64url");
	return { secret, code: `${PAIRING_PREFIX}${secret}` };
}
