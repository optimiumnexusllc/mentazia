/**
 * The public collection endpoint. Server-side sources (the WordPress plugin, a
 * cron sending access logs) authenticate with the brand's secret key; the
 * browser script with its public site id, which can only report visits and
 * conversions. Limited in size and rate, idempotent, and no IP address is kept.
 */

import {
	brandForCollectKey,
	brandForSiteId,
	type CollectEvent,
	ingestEvents,
	logToEvents,
	MAX_BATCH_BYTES,
	MAX_EVENTS_PER_BATCH,
	MAX_LOG_BYTES,
	type ParsedBatch,
	parseBatch,
	RateLimiter,
} from "@workspace/lib/ai-bots";
import { clientAddress as addressOf } from "./client-address";

export const CORS_HEADERS: Record<string, string> = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Methods": "POST, OPTIONS",
	"Access-Control-Allow-Headers": "Content-Type, Authorization, X-Mentazia-Key, Content-Encoding",
	"Access-Control-Max-Age": "86400",
};

const LIMITS = {
	/** Per address: generous for a busy site behind one proxy. */
	address: { capacity: 120, perSecond: 2 },
	/** Wrong keys per address: tight, for someone guessing. */
	failedKeys: { capacity: 20, perSecond: 0.1 },
	/** Per brand, in events, for sources holding the secret key: a busy day, with room for a log catch-up. */
	brand: { capacity: 50_000, perSecond: 5 },
	/**
	 * Per brand, in events, for the browser script, whose site id is public: about 20,000 visits from an AI a day,
	 * and a flood sent in its name can't use up the budget of the server sources.
	 */
	browser: { capacity: 2_000, perSecond: 0.25 },
};
/** The script sends one event per request. */
const MAX_BROWSER_EVENTS = 10;
const byAddress = new RateLimiter(LIMITS.address);
const failedKeys = new RateLimiter(LIMITS.failedKeys);
const byBrand = { server: new RateLimiter(LIMITS.brand), browser: new RateLimiter(LIMITS.browser) };

const LOG_CHUNK = 2_000;
const HTTP = {
	accepted: 202,
	noContent: 204,
	bad: 400,
	unauthorized: 401,
	forbidden: 403,
	tooLarge: 413,
	tooMany: 429,
};

export function json(body: unknown, status: number, extra: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			...CORS_HEADERS,
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "no-store",
			...extra,
		},
	});
}

export function preflight(): Response {
	return new Response(null, { status: HTTP.noContent, headers: CORS_HEADERS });
}

function clientAddress(request: Request): string {
	return addressOf(request.headers);
}

function bearerKey(request: Request): string | null {
	const header = request.headers.get("authorization") ?? "";
	const fromBearer = header.toLowerCase().startsWith("bearer ") ? header.slice("bearer ".length).trim() : "";
	return fromBearer || request.headers.get("x-mentazia-key")?.trim() || null;
}

class TooLarge extends Error {}

/** The body as text, gunzipped if sent so, refused past `max` bytes without reading the rest. */
export async function readCapped(request: Request, max: number): Promise<string> {
	const declared = Number(request.headers.get("content-length") ?? 0);
	if (declared > max) throw new TooLarge();
	if (!request.body) return "";
	const gzipped = (request.headers.get("content-encoding") ?? "").toLowerCase().includes("gzip");
	const stream = gzipped ? request.body.pipeThrough(new DecompressionStream("gzip")) : request.body;
	const reader = stream.getReader();
	const decoder = new TextDecoder();
	let size = 0;
	let text = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > max) {
			await reader.cancel();
			throw new TooLarge();
		}
		text += decoder.decode(value, { stream: true });
	}
	return text + decoder.decode();
}

function bareHost(host: string): string {
	const lower = host.toLowerCase();
	return lower.startsWith("www.") ? lower.slice("www.".length) : lower;
}

/**
 * The browser script may only report for the brand's own site (or its subdomains). Browsers always send Origin on a
 * POST, so a request without one comes from elsewhere.
 */
export function originAllowed(origin: string | null, website: string): boolean {
	if (!origin) return false;
	try {
		const from = bareHost(new URL(origin).hostname);
		const site = bareHost(new URL(website).hostname);
		return from === site || from.endsWith(`.${site}`);
	} catch {
		return false;
	}
}

function summary(batch: ParsedBatch, stored: { accepted: number; duplicates: number }) {
	const base = { accepted: stored.accepted, duplicates: stored.duplicates, rejected: batch.rejected };
	if (!batch.rejected.unkeyed) return base;
	return { ...base, message: "Events without an id or a ts were refused: send one of them with every event" };
}

type Origin = "server" | "browser";

async function store(brandId: string, origin: Origin, events: CollectEvent[]) {
	if (!byBrand[origin].take(brandId, Math.max(1, events.length))) return null;
	return ingestEvents(brandId, events);
}

type Auth = { brandId: string; origin: Origin } | Response;

async function authenticate(request: Request, body: unknown): Promise<Auth> {
	const address = clientAddress(request);
	const key = bearerKey(request);
	const site = typeof (body as { site?: unknown })?.site === "string" ? (body as { site: string }).site : null;
	if (!failedKeys.has(address)) return json({ error: "rate_limited" }, HTTP.tooMany, { "Retry-After": "60" });
	if (key) {
		const brandId = await brandForCollectKey(key);
		if (brandId) return { brandId, origin: "server" };
	} else if (site) {
		const brand = await brandForSiteId(site);
		if (brand && !originAllowed(request.headers.get("origin"), brand.website)) {
			return json({ error: "origin_not_allowed" }, HTTP.forbidden);
		}
		if (brand) return { brandId: brand.brandId, origin: "browser" };
	}
	failedKeys.take(address);
	return json({ error: "invalid_key", message: "Unknown or revoked collection key" }, HTTP.unauthorized);
}

/** POST /api/collect/v1/events: `{ events: [...] }`, with a key or, from a browser, `site`. */
export async function handleEvents(request: Request): Promise<Response> {
	if (!byAddress.take(clientAddress(request)))
		return json({ error: "rate_limited" }, HTTP.tooMany, { "Retry-After": "10" });
	let body: unknown;
	try {
		body = JSON.parse(await readCapped(request, MAX_BATCH_BYTES));
	} catch (error) {
		if (error instanceof TooLarge) return json({ error: "too_large", maxBytes: MAX_BATCH_BYTES }, HTTP.tooLarge);
		return json({ error: "invalid_json" }, HTTP.bad);
	}
	const auth = await authenticate(request, body);
	if (auth instanceof Response) return auth;
	const max = auth.origin === "browser" ? MAX_BROWSER_EVENTS : MAX_EVENTS_PER_BATCH;
	const sent = (body as { events?: unknown })?.events;
	const batch = Array.isArray(sent) && sent.length <= max ? parseBatch(body, { origin: auth.origin }) : null;
	if (!batch) return json({ error: "invalid_batch", message: `Expected { events: [...] }, ${max} at most` }, HTTP.bad);
	const stored = await store(auth.brandId, auth.origin, batch.events);
	if (!stored) return json({ error: "rate_limited" }, HTTP.tooMany, { "Retry-After": "60" });
	return json(summary(batch, stored), HTTP.accepted);
}

/** POST /api/collect/v1/logs: a raw access log as text (or gzip), with the secret key. */
export async function handleLogs(request: Request): Promise<Response> {
	if (!byAddress.take(clientAddress(request)))
		return json({ error: "rate_limited" }, HTTP.tooMany, { "Retry-After": "10" });
	const auth = await authenticate(request, null);
	if (auth instanceof Response) return auth;
	let text: string;
	try {
		text = await readCapped(request, MAX_LOG_BYTES);
	} catch (error) {
		if (error instanceof TooLarge) return json({ error: "too_large", maxBytes: MAX_LOG_BYTES }, HTTP.tooLarge);
		return json({ error: "unreadable_body" }, HTTP.bad);
	}
	const parsed = logToEvents(text);
	const chunks = Array.from({ length: Math.ceil(parsed.events.length / LOG_CHUNK) }, (_, i) =>
		parsed.events.slice(i * LOG_CHUNK, (i + 1) * LOG_CHUNK),
	);
	const totals = { accepted: 0, duplicates: 0 };
	for (const chunk of chunks) {
		const stored = await store(auth.brandId, auth.origin, chunk);
		if (!stored) return json({ error: "rate_limited", ...totals }, HTTP.tooMany, { "Retry-After": "60" });
		totals.accepted += stored.accepted;
		totals.duplicates += stored.duplicates;
	}
	return json({ lines: parsed.lines, recognized: parsed.recognized, ...summary(parsed, totals) }, HTTP.accepted);
}
