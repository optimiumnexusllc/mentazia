/**
 * Signed links for actions taken from an e-mail without signing in (one-click
 * unsubscribe). The signature is an HMAC over the purpose and the user id, so a
 * token can't be forged or reused for another user or another action.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { secretKeyring } from "../auth/secrets";

export type EmailTokenPurpose = "unsubscribe-digest" | "unsubscribe-client-report";

function secret(): string {
	const value = process.env.BETTER_AUTH_SECRET;
	if (!value) throw new Error("BETTER_AUTH_SECRET is not set");
	return value;
}

function signature(purpose: EmailTokenPurpose, userId: string, key: string): string {
	return createHmac("sha256", key).update(`${purpose}:${userId}`).digest("base64url");
}

export function signEmailToken(purpose: EmailTokenPurpose, userId: string, key = secret()): string {
	return `${Buffer.from(userId).toString("base64url")}.${signature(purpose, userId, key)}`;
}

function matches(purpose: EmailTokenPurpose, userId: string, given: string, key: string): boolean {
	const expected = Buffer.from(signature(purpose, userId, key));
	const actual = Buffer.from(given);
	return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/**
 * The user id the token was issued for, or null when it is malformed or forged.
 * Without an explicit key, a link signed before a rotation of BETTER_AUTH_SECRET
 * still works while the old secret is listed in BETTER_AUTH_SECRET_PREVIOUS.
 */
export function verifyEmailToken(purpose: EmailTokenPurpose, token: string, key?: string): string | null {
	const [encodedId, given, extra] = token.split(".");
	if (!encodedId || !given || extra !== undefined) return null;
	const userId = Buffer.from(encodedId, "base64url").toString("utf8");
	if (!userId) return null;
	const keys = key === undefined ? [secret(), ...secretKeyring().previous] : [key];
	return keys.some((candidate) => matches(purpose, userId, given, candidate)) ? userId : null;
}
