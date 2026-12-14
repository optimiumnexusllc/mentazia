import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { type FetchLike, ProviderError } from "./types";

const REQUEST_TIMEOUT_MS = 20_000;
const MAX_ERROR_TEXT = 200;

export function sameSecret(received: string | null | undefined, expected: string): boolean {
	if (!received || !expected) return false;
	const a = Buffer.from(received, "utf8");
	const b = Buffer.from(expected, "utf8");
	return a.length === b.length && timingSafeEqual(a, b);
}

export function sha256Hex(value: string): string {
	return createHash("sha256").update(value, "utf8").digest("hex");
}

export function hmacSha256Hex(key: string, value: string): string {
	return createHmac("sha256", key).update(value, "utf8").digest("hex");
}

export interface JsonResponse {
	httpStatus: number;
	body: Record<string, unknown> | null;
}

/** JSON in and out, with a timeout; a non-JSON answer reads as a null body, never as success. */
export async function callJson(
	fetchImpl: FetchLike,
	url: string,
	/** `rawBody` is sent as is: a signed request must send exactly the bytes it signed. */
	init: { method: "GET" | "POST"; headers?: Record<string, string>; body?: unknown; rawBody?: string },
): Promise<JsonResponse> {
	let response: Response;
	try {
		response = await fetchImpl(url, {
			method: init.method,
			headers: { Accept: "application/json", "Content-Type": "application/json", ...init.headers },
			body: init.rawBody ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
	} catch (error) {
		throw new ProviderError(`Network error: ${error instanceof Error ? error.message : String(error)}`);
	}
	const text = await response.text();
	try {
		const parsed: unknown = JSON.parse(text);
		const body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
		return { httpStatus: response.status, body };
	} catch {
		return { httpStatus: response.status, body: null };
	}
}

export function field(source: unknown, key: string): unknown {
	return source && typeof source === "object" ? (source as Record<string, unknown>)[key] : undefined;
}

export function text(value: unknown): string | null {
	if (typeof value === "string") return value;
	if (typeof value === "number" && Number.isFinite(value)) return String(value);
	return null;
}

/** Providers send amounts as numbers or numeric strings; anything else, or a fraction of a franc, is not an amount. */
export function wholeAmount(value: unknown): number | null {
	const raw = typeof value === "string" ? Number(value.trim()) : value;
	return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
}

export function shortMessage(value: unknown, fallback: string): string {
	const message = text(value) ?? fallback;
	return message.slice(0, MAX_ERROR_TEXT);
}
