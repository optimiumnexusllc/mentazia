/**
 * Encrypts the secrets customers give us (a Bing Webmaster API key, for
 * instance) before they reach the database, with AES-256-GCM and a key derived
 * from the server's BETTER_AUTH_SECRET. A database dump alone reveals nothing.
 *
 * Rotation: values sealed with a secret listed in BETTER_AUTH_SECRET_PREVIOUS
 * still open, and `reseal` (scripts/security.ts) rewrites them under the
 * current one. A value names the key that sealed it and is bound to its
 * column through the additional authenticated data, so it cannot be copied
 * into another column and still open there. Values written before this ("v1")
 * carry neither and are read as before.
 */

import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { type SecretKeyring, secretKeyring } from "./auth/secrets";

const LEGACY_VERSION = "v1";
const VERSION = "v2";
const KEY_ID_CHARS = 8;
const MIN_SECRET_LENGTH = 16;
const IV_BYTES = 12;
const AAD_PREFIX = "mentazia-secret-box:";
const KEY_BYTES = 32;
const LEGACY_PARTS = 3;
const CURRENT_PARTS = 4;
const MASK_MIN = 8;
const MASK_SHOWN = 4;

/** Where a sealed value lives, as "table.column". */
export type SealContext = string;

export interface SealOptions {
	/** Binds the value to its column. Seal and open must name the same one. */
	context?: SealContext;
	/** A bare string is a single secret, as tests pass it. */
	keys?: SecretKeyring | string;
}

type Options = SealOptions | string | undefined;

function keyFrom(secret: string): Buffer {
	if (secret.length < MIN_SECRET_LENGTH) {
		throw new Error("BETTER_AUTH_SECRET is missing or too short to protect stored secrets");
	}
	return Buffer.from(hkdfSync("sha256", secret, "mentazia-secret-box", "stored-credentials", KEY_BYTES));
}

function keyId(key: Buffer): string {
	return createHash("sha256").update(key).digest("hex").slice(0, KEY_ID_CHARS);
}

function resolve(options: Options): { keyring: SecretKeyring; context: string } {
	const normalized: SealOptions = typeof options === "string" ? { keys: options } : (options ?? {});
	const keys = normalized.keys ?? secretKeyring();
	const keyring = typeof keys === "string" ? { current: keys, previous: [] } : keys;
	return { keyring, context: normalized.context ?? "" };
}

function aad(context: string): Buffer {
	return Buffer.from(`${AAD_PREFIX}${context}`, "utf8");
}

/** "v2.<key id>.<iv>.<tag>.<ciphertext>", the last three base64url. */
export function sealSecret(plain: string, options?: Options): string {
	const { keyring, context } = resolve(options);
	const key = keyFrom(keyring.current);
	const iv = randomBytes(IV_BYTES);
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	cipher.setAAD(aad(context));
	const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
	return [
		VERSION,
		keyId(key),
		iv.toString("base64url"),
		cipher.getAuthTag().toString("base64url"),
		data.toString("base64url"),
	].join(".");
}

function decrypt(key: Buffer, parts: { iv: string; tag: string; data: string }, context: string | null): string | null {
	try {
		const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parts.iv, "base64url"));
		if (context !== null) decipher.setAAD(aad(context));
		decipher.setAuthTag(Buffer.from(parts.tag, "base64url"));
		return Buffer.concat([decipher.update(Buffer.from(parts.data, "base64url")), decipher.final()]).toString("utf8");
	} catch {
		return null;
	}
}

function candidateKeys(keyring: SecretKeyring): Buffer[] {
	return [keyring.current, ...keyring.previous]
		.filter((secret) => secret.length >= MIN_SECRET_LENGTH)
		.map((secret) => keyFrom(secret));
}

function openLegacy(rest: string[], keyring: SecretKeyring): string | null {
	const [iv, tag, data] = rest;
	if (!iv || !tag || data === undefined || rest.length !== LEGACY_PARTS) return null;
	return candidateKeys(keyring).reduce<string | null>(
		(found, key) => found ?? decrypt(key, { iv, tag, data }, null),
		null,
	);
}

function openCurrent(rest: string[], keyring: SecretKeyring, context: string): string | null {
	const [id, iv, tag, data] = rest;
	if (!id || !iv || !tag || data === undefined || rest.length !== CURRENT_PARTS) return null;
	const key = candidateKeys(keyring).find((candidate) => keyId(candidate) === id);
	return key ? decrypt(key, { iv, tag, data }, context) : null;
}

/** The secret, or null when no known key sealed it, it belongs to another column, or it was tampered with. */
export function openSecret(sealed: string, options?: Options): string | null {
	const { keyring, context } = resolve(options);
	const [version, ...rest] = sealed.split(".");
	if (version === LEGACY_VERSION) return openLegacy(rest, keyring);
	if (version === VERSION) return openCurrent(rest, keyring, context);
	return null;
}

/** Sealed before the current key, or before values were bound to their column. */
export function needsReseal(sealed: string, options?: Options): boolean {
	const { keyring } = resolve(options);
	const [version, id] = sealed.split(".");
	return version !== VERSION || id !== keyId(keyFrom(keyring.current));
}

/** The same secret under the current key and its column, or null when it cannot be opened. */
export function resealSecret(sealed: string, options?: Options): string | null {
	const plain = openSecret(sealed, options);
	return plain === null ? null : sealSecret(plain, options);
}

/** "abcd…wxyz" for display, so the customer recognizes the key without it being shown. */
export function maskSecret(plain: string): string {
	return plain.length <= MASK_MIN ? "••••" : `${plain.slice(0, MASK_SHOWN)}…${plain.slice(-MASK_SHOWN)}`;
}
