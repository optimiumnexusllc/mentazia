/**
 * What a collection batch may hold, checked event by event: a bad event is
 * refused on its own, the rest of the batch goes through. Every event gets a
 * stable key, so a batch sent twice is stored once.
 */

import { createHash } from "node:crypto";
import { z } from "zod";
import { pagePath, parseLogLine } from "../ai-traffic/analyze";
import { assistantFor, classifyCrawler } from "./classify";
import type { SignatureEvidence } from "./web-bot-auth";

export const MAX_EVENTS_PER_BATCH = 500;
export const MAX_BATCH_BYTES = 512 * 1024;
export const MAX_LOG_BYTES = 8 * 1024 * 1024;
export const RETENTION_DAYS = 30;

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
const FUTURE_TOLERANCE = 60 * MINUTE;
const MAX_ID = 128;
const MAX_URL = 2_048;
const MAX_UA = 512;
const MAX_SIGNATURE = 4_096;
const MAX_SIGNED_HEADERS = 8;
const MAX_HEADER_NAME = 64;
const MAX_METHOD = 10;
const MAX_HOST = 255;
const MAX_DURATION_MS = 600_000;
const MAX_NAME = 64;
const MAX_VALUE = 1e9;
/**
 * The most one conversion reported by the browser script may be worth. Its site id is public, so anyone can post
 * conversions in its name; the cap (high enough for a real order in francs CFA) keeps a forged one from swamping the
 * totals. Server sources, which hold the secret key, keep MAX_VALUE.
 */
export const MAX_BROWSER_CONVERSION_VALUE = 1_000_000;
const MIN_STATUS = 100;
export const UNKNOWN_STATUS = 0;
const MAX_STATUS = 599;
const SECONDS_THRESHOLD = 1e11;
const MILLIS = 1_000;
const NANOS_THRESHOLD = 1e17;
const NANOS_PER_MS = 1e6;
const CURRENCY_LENGTH = 3;

const id = z.string().trim().min(1).max(MAX_ID).optional();
const ts = z.union([z.string().max(MAX_ID), z.number()]).optional();

/** The signature headers of a signed request, and the parts of the request they cover. Checked, then dropped. */
export const signatureSchema = z.object({
	signature: z.string().min(1).max(MAX_SIGNATURE),
	input: z.string().min(1).max(MAX_SIGNATURE),
	agent: z.string().min(1).max(MAX_UA),
	authority: z.string().max(MAX_HOST).optional(),
	method: z.string().max(MAX_METHOD).optional(),
	target: z.string().max(MAX_URL).optional(),
	scheme: z.enum(["http", "https"]).optional(),
	headers: z
		.record(z.string().max(MAX_HEADER_NAME), z.string().max(MAX_SIGNATURE))
		.refine((headers) => Object.keys(headers).length <= MAX_SIGNED_HEADERS)
		.optional(),
});

const crawlSchema = z.object({
	type: z.literal("crawl"),
	id,
	ts,
	ua: z.string().max(MAX_UA),
	ip: z.string().max(MAX_ID).optional(),
	url: z.string().min(1).max(MAX_URL),
	/** Left out by collectors that can't see the response (Next.js middleware): stored as 0, "unknown". */
	status: z.number().int().min(MIN_STATUS).max(MAX_STATUS).optional(),
	bytes: z.number().int().min(0).optional(),
	/** Time to serve the response, in milliseconds. */
	ms: z.number().min(0).max(MAX_DURATION_MS).optional(),
	/** The firewall answered with a block or a challenge (Cloudflare's `cf-mitigated: challenge`, a WAF rule…). */
	challenge: z.boolean().optional(),
	sig: signatureSchema.optional(),
});

const visitSchema = z.object({
	type: z.literal("visit"),
	id,
	ts,
	referrer: z.string().max(MAX_URL).optional(),
	url: z.string().min(1).max(MAX_URL),
	visitId: z.string().trim().min(1).max(MAX_ID).optional(),
});

const conversionSchema = z.object({
	type: z.literal("conversion"),
	id,
	ts,
	visitId: z.string().trim().min(1).max(MAX_ID).optional(),
	name: z.string().trim().min(1).max(MAX_NAME),
	value: z.number().min(0).max(MAX_VALUE).optional(),
	currency: z
		.string()
		.trim()
		.length(CURRENCY_LENGTH)
		.transform((value) => value.toUpperCase())
		.optional(),
	source: z.string().max(MAX_NAME).optional(),
});

const eventSchema = z.discriminatedUnion("type", [crawlSchema, visitSchema, conversionSchema]);

export type RawEvent = z.infer<typeof eventSchema>;

interface Base {
	dedupeKey: string;
	occurredAt: Date;
}

export type CrawlEvent = Base & {
	type: "crawl";
	crawlerId: string;
	userAgent: string;
	ip: string | null;
	path: string;
	status: number;
	bytes: number;
	durationMs: number | null;
	challenged: boolean;
	signature: SignatureEvidence | null;
};

export type VisitEvent = Base & { type: "visit"; assistant: string; path: string; visitId: string | null };

export type ConversionEvent = Base & {
	type: "conversion";
	visitId: string | null;
	name: string;
	value: number;
	currency: string;
	sourceHint: string | null;
};

export type CollectEvent = CrawlEvent | VisitEvent | ConversionEvent;

/** "unkeyed": a server event with neither `id` nor `ts`, which could not be told apart from the next identical one. */
export type RejectReason = "invalid" | "too-old" | "not-ai" | "unkeyed";

export interface ParsedBatch {
	events: CollectEvent[];
	rejected: Partial<Record<RejectReason, number>>;
}

/** Seconds, milliseconds or nanoseconds since the epoch, depending on the source. */
function epochMs(n: number): number {
	if (n > NANOS_THRESHOLD) return n / NANOS_PER_MS;
	if (n > SECONDS_THRESHOLD) return n;
	return n * MILLIS;
}

export function parseTime(value: string | number | undefined, now: Date): Date | null {
	if (value === undefined || value === "") return now;
	const numeric = typeof value === "number" ? value : Number(value);
	const ms = Number.isFinite(numeric) ? epochMs(numeric) : Date.parse(value as string);
	if (!Number.isFinite(ms)) return null;
	return new Date(ms);
}

function inWindow(date: Date, now: Date): boolean {
	const time = date.getTime();
	return time >= now.getTime() - RETENTION_DAYS * DAY && time <= now.getTime() + FUTURE_TOLERANCE;
}

/** The page's path without query or fragment, whether given a full address or a path. */
export function pathOf(url: string): string {
	try {
		return pagePath(new URL(url, "https://x.invalid").pathname);
	} catch {
		return pagePath(url);
	}
}

function hashed(prefix: string, value: unknown): string {
	return `${prefix}:${createHash("sha256").update(JSON.stringify(value)).digest("base64url")}`;
}

/**
 * A browser visit counts once per visit id, and a conversion once per visit id and conversion name, whatever `id`
 * the page sends: the site id is public, so the key must not be the sender's to choose.
 */
function dedupeKey(event: RawEvent, origin: BatchOrigin): string {
	if (origin === "browser" && event.type === "visit") return hashed("bv", [event.visitId]);
	if (origin === "browser" && event.type === "conversion") return hashed("bc", [event.visitId, event.name]);
	if (event.id) return `id:${event.id}`;
	const { ip: _ip, sig: _sig, ...rest } = event as RawEvent & { ip?: string; sig?: unknown };
	return hashed("h", rest);
}

function browserReject(event: RawEvent): RejectReason | null {
	if (event.type === "crawl" || !event.visitId) return "invalid";
	if (event.type === "conversion" && (event.value ?? 0) > MAX_BROWSER_CONVERSION_VALUE) return "invalid";
	return null;
}

type Normalized = CollectEvent | RejectReason;

function normalizeCrawl(event: z.infer<typeof crawlSchema>, base: Base): Normalized {
	const crawler = classifyCrawler(event.ua, event.sig?.agent);
	if (!crawler) return "not-ai";
	return {
		...base,
		type: "crawl",
		crawlerId: crawler.id,
		userAgent: event.ua,
		ip: event.ip ?? null,
		path: pathOf(event.url),
		status: event.status ?? UNKNOWN_STATUS,
		bytes: event.bytes ?? 0,
		durationMs: event.ms === undefined ? null : Math.round(event.ms),
		challenged: event.challenge ?? false,
		signature: event.sig ?? null,
	};
}

function normalizeVisit(event: z.infer<typeof visitSchema>, base: Base): Normalized {
	const assistant = assistantFor({ referrer: event.referrer, url: event.url });
	if (!assistant) return "not-ai";
	return { ...base, type: "visit", assistant, path: pathOf(event.url), visitId: event.visitId ?? null };
}

function normalize(event: RawEvent, now: Date, origin: BatchOrigin): Normalized {
	const occurredAt = parseTime(event.ts, now);
	if (!occurredAt) return "invalid";
	if (!inWindow(occurredAt, now)) return "too-old";
	const base = { dedupeKey: dedupeKey(event, origin), occurredAt };
	if (event.type === "crawl") return normalizeCrawl(event, base);
	if (event.type === "visit") return normalizeVisit(event, base);
	return {
		...base,
		type: "conversion",
		visitId: event.visitId ?? null,
		name: event.name,
		value: event.value ?? 0,
		currency: event.currency ?? "",
		sourceHint: event.source ?? null,
	};
}

export type BatchOrigin = "server" | "browser";

function collect(results: Normalized[]): ParsedBatch {
	const rejected: ParsedBatch["rejected"] = {};
	const events = results.filter((result): result is CollectEvent => {
		if (typeof result !== "string") return true;
		rejected[result] = (rejected[result] ?? 0) + 1;
		return false;
	});
	return { events, rejected };
}

/**
 * Reads `{ events: [...] }`. A browser may only report visits and conversions, each tied to a visit id and with a
 * capped value: its id is public, so it must not be able to forge crawler traffic or inflate revenue. A server event
 * needs an `id` or a `ts`, or two identical events in a row would be taken for one.
 */
export function parseBatch(body: unknown, options: { now?: Date; origin?: BatchOrigin } = {}): ParsedBatch | null {
	const now = options.now ?? new Date();
	const list = (body as { events?: unknown })?.events;
	if (!Array.isArray(list) || list.length > MAX_EVENTS_PER_BATCH) return null;
	return collect(
		list.map((item) => {
			const parsed = eventSchema.safeParse(item);
			if (!parsed.success) return "invalid";
			const origin = options.origin ?? "server";
			if (origin === "browser") {
				const reason = browserReject(parsed.data);
				if (reason) return reason;
			} else if (!parsed.data.id && (parsed.data.ts === undefined || parsed.data.ts === "")) {
				return "unkeyed";
			}
			return normalize(parsed.data, now, origin);
		}),
	);
}

// ── Raw access logs ────────────────────────────────────────────────────────

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const TWO_DIGITS = 2;
const TZ_HOURS_END = 3;

interface LineDetails {
	ip: string | null;
	time: Date | null;
	bytes: number;
	durationMs?: number | null;
	challenged?: boolean;
	signature?: SignatureEvidence | null;
}

/** Cloudflare security actions that kept the visitor from the page. */
const MITIGATIONS = new Set(["block", "challenge", "jschallenge", "managedchallenge", "managed_challenge"]);

/** "10/Oct/2026:13:55:36 +0000", as Nginx and Apache write it. */
export function combinedTime(stamp: string): Date | null {
	const [dd, mon, yyyy, hh, mm, ss, zone = "+0000"] = stamp.replaceAll("/", " ").replaceAll(":", " ").split(" ");
	const month = MONTHS.indexOf(mon ?? "") + 1;
	if (!month || !yyyy) return null;
	const iso = `${yyyy}-${String(month).padStart(TWO_DIGITS, "0")}-${dd}T${hh}:${mm}:${ss}${zone.slice(0, TZ_HOURS_END)}:${zone.slice(TZ_HOURS_END)}`;
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? null : date;
}

function combinedDetails(line: string): LineDetails {
	const ip = line.slice(0, line.indexOf(" "));
	const stamp = line.slice(line.indexOf("[") + 1, line.indexOf("]"));
	const requestStart = line.indexOf('"');
	const afterRequest = line.slice(line.indexOf('" ', requestStart + 1) + TWO_DIGITS).split(" ");
	return { ip, time: combinedTime(stamp), bytes: Number(afterRequest[1]) || 0 };
}

function epochTime(value: unknown): Date | null {
	if (typeof value === "string" && Number.isNaN(Number(value))) return parseTime(value, new Date());
	const n = Number(value);
	if (!Number.isFinite(n) || n <= 0) return null;
	return new Date(epochMs(n));
}

function headerOf(headers: unknown, name: string): string | undefined {
	if (!headers || typeof headers !== "object") return undefined;
	const found = Object.entries(headers as Record<string, unknown>).find(([key]) => key.toLowerCase() === name);
	return typeof found?.[1] === "string" ? found[1] : undefined;
}

/** Signature headers, when the Logpush job adds them as custom fields (RequestHeaders). */
function logpushSignature(record: Record<string, unknown>): SignatureEvidence | null {
	const headers = record.RequestHeaders;
	const parsed = signatureSchema.safeParse({
		signature: headerOf(headers, "signature"),
		input: headerOf(headers, "signature-input"),
		agent: headerOf(headers, "signature-agent"),
		authority: typeof record.ClientRequestHost === "string" ? record.ClientRequestHost : undefined,
		method: typeof record.ClientRequestMethod === "string" ? record.ClientRequestMethod : undefined,
		target: typeof record.ClientRequestURI === "string" ? record.ClientRequestURI : undefined,
	});
	return parsed.success ? parsed.data : null;
}

/** Cloudflare Logpush, HTTP requests dataset. */
function cloudflareDetails(record: Record<string, unknown>): LineDetails {
	const actions = [record.SecurityAction, ...(Array.isArray(record.SecurityActions) ? record.SecurityActions : [])];
	const duration = Number(record.OriginResponseDurationMs ?? record.EdgeTimeToFirstByteMs);
	return {
		ip: String(record.ClientIP ?? "") || null,
		time: epochTime(record.EdgeStartTimestamp),
		bytes: Number(record.EdgeResponseBytes) || 0,
		durationMs: Number.isFinite(duration) && duration >= 0 ? Math.round(duration) : null,
		challenged: actions.some((action) => MITIGATIONS.has(String(action ?? "").toLowerCase())),
		signature: logpushSignature(record),
	};
}

function jsonDetails(json: string): LineDetails {
	try {
		const record = JSON.parse(json) as Record<string, unknown>;
		const request = (record.request ?? {}) as Record<string, unknown>;
		if ("ClientIP" in record || "EdgeStartTimestamp" in record) return cloudflareDetails(record);
		const ip = request.client_ip ?? request.remote_ip ?? request.remote_addr;
		return { ip: typeof ip === "string" ? ip : null, time: epochTime(record.ts), bytes: Number(record.size) || 0 };
	} catch {
		return { ip: null, time: null, bytes: 0 };
	}
}

export function lineDetails(line: string): LineDetails {
	const trimmed = line.trim();
	const brace = trimmed.indexOf("{");
	if (brace === 0 || (brace > 0 && trimmed.slice(0, brace).includes("|"))) return jsonDetails(trimmed.slice(brace));
	return combinedDetails(trimmed);
}

function lineEvent(line: string, occurrence: number, now: Date): Normalized | null {
	const entry = parseLogLine(line);
	if (!entry) return null;
	const details = lineDetails(line);
	const occurredAt = details.time ?? (entry.day ? new Date(`${entry.day}T12:00:00Z`) : null);
	if (!occurredAt) return "invalid";
	if (!inWindow(occurredAt, now)) return "too-old";
	const base = {
		dedupeKey: `log:${createHash("sha256").update(`${line.trim()}#${occurrence}`).digest("base64url")}`,
		occurredAt,
	};
	const crawler = classifyCrawler(entry.userAgent, details.signature?.agent);
	if (crawler) {
		return {
			...base,
			type: "crawl",
			crawlerId: crawler.id,
			userAgent: entry.userAgent,
			ip: details.ip,
			path: pathOf(entry.path),
			status: entry.status,
			bytes: details.bytes,
			durationMs: details.durationMs ?? null,
			challenged: details.challenged ?? false,
			signature: details.signature ?? null,
		};
	}
	const assistant = assistantFor({ referrer: entry.referrer, url: entry.path });
	return assistant ? { ...base, type: "visit", assistant, path: pathOf(entry.path), visitId: null } : null;
}

/**
 * Turns an access log (Nginx/Apache combined, Caddy or Cloudflare JSON) into
 * events. Lines that are neither an AI crawler nor a visit from an AI are
 * skipped and never stored. A line repeated in the file keeps its rank, so the
 * same file sent twice is still counted once.
 */
export function logToEvents(text: string, now = new Date()): ParsedBatch & { lines: number; recognized: number } {
	const seen = new Map<string, number>();
	const lines = text.split("\n").filter((line) => line.trim() !== "");
	const results = lines
		.map((line) => {
			const occurrence = (seen.get(line) ?? 0) + 1;
			seen.set(line, occurrence);
			return lineEvent(line, occurrence, now);
		})
		.filter((result): result is Normalized => result !== null);
	return { ...collect(results), lines: lines.length, recognized: results.length };
}
