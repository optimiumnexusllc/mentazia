/**
 * Bearer tokens for read-only brand links. 32 random bytes are far beyond
 * guessing; only their SHA-256 is stored and looked up, and the stored hash is
 * compared again in constant time before a link is honored.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export type AccessLinkKind = "dashboard" | "feed";

export const ACCESS_LINK_KINDS: readonly AccessLinkKind[] = ["dashboard", "feed"];

const PREFIX: Record<AccessLinkKind, string> = { dashboard: "mzd_", feed: "mzf_" };

const TOKEN_PATTERN = /^mz[df]_[A-Za-z0-9_-]{43}$/;

export function newAccessToken(kind: AccessLinkKind): string {
	return `${PREFIX[kind]}${randomBytes(32).toString("base64url")}`;
}

export function hashAccessToken(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}

/** Shown in lists so links can be told apart; four random characters out of 43 give nothing away. */
export function tokenHint(token: string): string {
	return `${token.slice(0, 8)}…`;
}

/** Cheap shape check before any database read, so junk never reaches a query. */
export function isWellFormedToken(token: string, kind?: AccessLinkKind): boolean {
	if (!TOKEN_PATTERN.test(token)) return false;
	return kind === undefined || token.startsWith(PREFIX[kind]);
}

export function hashesMatch(expectedHex: string, actualHex: string): boolean {
	const expected = Buffer.from(expectedHex, "hex");
	const actual = Buffer.from(actualHex, "hex");
	return expected.length === actual.length && expected.length > 0 && timingSafeEqual(expected, actual);
}

export interface LinkValidity {
	revokedAt: Date | null;
	expiresAt: Date | null;
}

export function isLinkUsable(link: LinkValidity, now: Date): boolean {
	if (link.revokedAt) return false;
	return link.expiresAt === null || link.expiresAt.getTime() > now.getTime();
}
