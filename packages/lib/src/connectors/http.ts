/**
 * HTTP for the connectors: every request goes through a pinned connection to a
 * checked public address (a customer's Ghost or webhook URL can't reach our
 * network), answers are capped, and each platform's rate limit is paced here.
 */

import { ApplyError } from "../apply/errors";
import type { Transport } from "../apply/registry";
import { assertPublicUrl, type HopRequest, pinnedRequest } from "../site-audit/safe-fetch";

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface HttpOptions {
	readonly transport?: Transport;
	readonly sleep?: (ms: number) => Promise<void>;
	readonly now?: () => number;
}

export interface JsonReply {
	readonly status: number;
	readonly headers: Headers;
	readonly text: string;
	readonly json: unknown;
}

const TIMEOUT_MS = 20_000;
const MAX_BYTES = 2_000_000;
const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const DETAIL_CHARS = 300;
export const HTTP = Object.freeze({
	ok: 200,
	created: 201,
	noContent: 204,
	redirect: 300,
	badRequest: 400,
	unauthorized: 401,
	forbidden: 403,
	notFound: 404,
	conflict: 409,
	unprocessable: 422,
	tooMany: 429,
	serverError: 500,
} as const);
/** A wait longer than this is not worth holding the customer's request: we stop and say so. */
export const MAX_WAIT_MS = 10_000;

export async function defaultTransport(url: URL, init: HopRequest) {
	await assertPublicUrl(url);
	return pinnedRequest(url, init);
}

export function realSleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function parse(text: string): unknown {
	if (!text.trim()) return null;
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

export async function request(
	url: URL,
	init: { method?: Method; headers?: Record<string, string>; body?: string; maxBytes?: number },
	options: HttpOptions = {},
): Promise<JsonReply> {
	const send = options.transport ?? defaultTransport;
	try {
		const response = await send(url, {
			method: init.method ?? "GET",
			headers: { "user-agent": "Mentazia/1.0", ...init.headers },
			body: init.body,
			timeoutMs: TIMEOUT_MS,
			maxBytes: init.maxBytes ?? MAX_BYTES,
		});
		return { status: response.status, headers: response.headers, text: response.body, json: parse(response.body) };
	} catch (error) {
		throw new ApplyError("connector-unreachable", { cause: error });
	}
}

/** Retry-After in seconds or as a date; the fallback when absent or unreadable. */
export function retryAfterMs(headers: Headers, fallbackMs: number, now = Date.now()): number {
	const value = headers.get("retry-after");
	if (!value) return fallbackMs;
	const seconds = Number(value);
	if (Number.isFinite(seconds)) return Math.max(0, seconds * MS_PER_SECOND);
	const date = Date.parse(value);
	return Number.isNaN(date) ? fallbackMs : Math.max(0, date - now);
}

const lastCall = new Map<string, number>();

/**
 * Spaces calls sharing a key (one per token) so a platform's per-minute limit
 * is never reached by us alone. In memory: one server process paces itself.
 * A call whose turn is too far off is refused rather than sent early.
 */
export async function pace(key: string, perMinute: number, options: HttpOptions = {}): Promise<void> {
	const now = options.now ?? Date.now;
	const gap = Math.ceil((SECONDS_PER_MINUTE * MS_PER_SECOND) / perMinute);
	const wait = (lastCall.get(key) ?? 0) + gap - now();
	if (wait > MAX_WAIT_MS) throw new ApplyError("connector-throttled");
	lastCall.set(key, now() + Math.max(0, wait));
	if (wait > 0) await (options.sleep ?? realSleep)(wait);
}

export function errorDetail(json: unknown): string | undefined {
	if (!json || typeof json !== "object") return undefined;
	const record = json as Record<string, unknown>;
	const pick = (value: unknown) => (typeof value === "string" ? value : undefined);
	const first = Array.isArray(record.errors) ? (record.errors[0] as Record<string, unknown> | undefined) : undefined;
	const detail = pick(record.message) ?? pick(first?.message) ?? pick(record.msg) ?? pick(record.error);
	return detail?.slice(0, DETAIL_CHARS);
}

const STATUS_CODES: Readonly<Record<number, ApplyError["code"]>> = {
	[HTTP.unauthorized]: "connector-auth",
	[HTTP.forbidden]: "connector-scope",
	[HTTP.conflict]: "connector-conflict",
	[HTTP.tooMany]: "connector-throttled",
};

/** The error for a refused answer, with the platform's own message as detail. */
export function refusal(reply: JsonReply): ApplyError {
	const code =
		STATUS_CODES[reply.status] ?? (reply.status >= HTTP.serverError ? "connector-unreachable" : "connector-refused");
	return new ApplyError(code, { detail: errorDetail(reply.json) ?? `HTTP ${reply.status}` });
}

export function isOk(reply: JsonReply): boolean {
	return reply.status >= HTTP.ok && reply.status < HTTP.redirect;
}

export function record(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function text(value: unknown): string {
	return typeof value === "string" ? value : "";
}

export function list(value: unknown): Record<string, unknown>[] {
	return Array.isArray(value) ? value.map(record) : [];
}

/** Runs the steps one after another (each may depend on what the platform did before), keeping their results. */
export function series<T, R>(items: readonly T[], step: (item: T) => Promise<R>): Promise<R[]> {
	return items.reduce<Promise<R[]>>(async (done, item) => [...(await done), await step(item)], Promise.resolve([]));
}

export const JSON_INDENT = 2;
/** Exponential backoff base: 1 s, 2 s, 4 s… */
export const BACKOFF_BASE = 2;
