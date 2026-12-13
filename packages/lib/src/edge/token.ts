import { createHash, randomBytes } from "node:crypto";

const PREFIX = "mze_";
const TOKEN_BYTES = 32;
const HINT_CHARS = 4;
const BASE64URL = new Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_");
/** Base64 writes every 3 bytes as 4 characters; base64url drops the padding. */
const ENCODED_LENGTH = 43;

/** The site token the interceptor sends: 256 random bits, recognizable by its prefix. */
export function generateEdgeToken(): string {
	return `${PREFIX}${randomBytes(TOKEN_BYTES).toString("base64url")}`;
}

export function hashEdgeToken(token: string): string {
	return createHash("sha256").update(token.trim()).digest("hex");
}

export function edgeTokenHint(token: string): string {
	return `${token.slice(0, PREFIX.length + HINT_CHARS)}…${token.slice(-HINT_CHARS)}`;
}

/** Shape only, so a malformed value never reaches the database. */
export function looksLikeEdgeToken(value: string): boolean {
	const body = value.slice(PREFIX.length);
	return value.startsWith(PREFIX) && body.length === ENCODED_LENGTH && [...body].every((c) => BASE64URL.has(c));
}

/** The token from `Authorization: Bearer …` or `X-Mentazia-Edge-Token`, or null. */
export function tokenFromHeaders(headers: Headers): string | null {
	const header = headers.get("authorization") ?? "";
	const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice("bearer ".length).trim() : "";
	const token = bearer || headers.get("x-mentazia-edge-token")?.trim() || "";
	return looksLikeEdgeToken(token) ? token : null;
}
