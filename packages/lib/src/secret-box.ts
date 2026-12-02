/**
 * Encrypts the secrets customers give us (a Bing Webmaster API key, for
 * instance) before they reach the database, with AES-256-GCM and a key derived
 * from the server's BETTER_AUTH_SECRET. A database dump alone reveals nothing;
 * changing BETTER_AUTH_SECRET makes stored secrets unreadable, and the
 * customer is asked to enter them again.
 */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const VERSION = "v1";

function keyFrom(secret: string): Buffer {
	if (secret.length < 16) throw new Error("BETTER_AUTH_SECRET is missing or too short to protect stored secrets");
	return Buffer.from(hkdfSync("sha256", secret, "mentazia-secret-box", "stored-credentials", 32));
}

function serverSecret(): string {
	return process.env.BETTER_AUTH_SECRET ?? "";
}

/** "v1.<iv>.<tag>.<ciphertext>", all base64url. */
export function sealSecret(plain: string, secret = serverSecret()): string {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
	const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
	return [VERSION, iv, cipher.getAuthTag(), data]
		.map((part) => (typeof part === "string" ? part : part.toString("base64url")))
		.join(".");
}

/** The secret, or null when it was sealed with another key or tampered with. */
export function openSecret(sealed: string, secret = serverSecret()): string | null {
	const [version, iv, tag, data] = sealed.split(".");
	if (version !== VERSION || !iv || !tag || data === undefined) return null;
	try {
		const decipher = createDecipheriv("aes-256-gcm", keyFrom(secret), Buffer.from(iv, "base64url"));
		decipher.setAuthTag(Buffer.from(tag, "base64url"));
		return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
	} catch {
		return null;
	}
}

/** "abcd…wxyz" for display, so the customer recognizes the key without it being shown. */
export function maskSecret(plain: string): string {
	return plain.length <= 8 ? "••••" : `${plain.slice(0, 4)}…${plain.slice(-4)}`;
}
