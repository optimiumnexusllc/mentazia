import { createHash, randomBytes } from "node:crypto";

const KEY_PREFIX = "mzk_";
const SITE_PREFIX = "mzs_";
const KEY_BYTES = 32;
const SITE_BYTES = 12;
const HINT_CHARS = 4;
const VISIT_HASH_CHARS = 32;

/** A secret key for server-side sources. Shown once; only its hash is stored. */
export function generateCollectKey(): string {
	return `${KEY_PREFIX}${randomBytes(KEY_BYTES).toString("base64url")}`;
}

/** A public id for the browser script: it can only report visits and conversions. */
export function generateSiteId(): string {
	return `${SITE_PREFIX}${randomBytes(SITE_BYTES).toString("base64url")}`;
}

export function hashCollectKey(key: string): string {
	return createHash("sha256").update(key.trim()).digest("hex");
}

export function collectKeyHint(key: string): string {
	return `${key.slice(0, KEY_PREFIX.length + HINT_CHARS)}…${key.slice(-HINT_CHARS)}`;
}

const BASE64URL = new Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_");
const encodedLength = (bytes: number) => Math.ceil((bytes * 4) / 3);

function hasShape(value: string, prefix: string, bytes: number): boolean {
	const body = value.slice(prefix.length);
	return value.startsWith(prefix) && body.length === encodedLength(bytes) && [...body].every((c) => BASE64URL.has(c));
}

export function looksLikeCollectKey(value: string): boolean {
	return hasShape(value, KEY_PREFIX, KEY_BYTES);
}

export function looksLikeSiteId(value: string): boolean {
	return hasShape(value, SITE_PREFIX, SITE_BYTES);
}

/** The visit id a site generated, hashed with the brand so it means nothing elsewhere. */
export function visitHash(brandId: string, visitId: string): string {
	return createHash("sha256").update(`${brandId}:${visitId}`).digest("base64url").slice(0, VISIT_HASH_CHARS);
}
