/**
 * The public side of "Agents IA": the hosted product feed files and the Brand MCP / NLWeb
 * endpoints. A token resolves to exactly one brand; nothing else is read. Every answer is
 * limited per token and per caller address.
 */

import { createHash } from "node:crypto";
import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import { FixedWindowLimiter, TtlCache } from "@workspace/lib/agency";
import {
	aiCatalog,
	answerAsk,
	answerAskStream,
	type BrandKnowledge,
	FEED_CONTENT_TYPES,
	type FeedFileFormat,
	failure,
	handleBrandMcp,
	parseAsk,
	parseErrorReply,
	renderFeed,
	serverCard,
} from "@workspace/lib/agentic";
import {
	listFeedRows,
	loadBrandKnowledge,
	type McpResolution,
	resolveFeedToken,
	resolveMcpToken,
} from "@workspace/lib/agentic/store";
import { readCapped } from "@/server/read-capped";

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const HOUR_MS = MINUTES_PER_HOUR * MINUTE_MS;
const HTTP = {
	ok: 200,
	noContent: 204,
	notModified: 304,
	forbidden: 403,
	notFound: 404,
	methodNotAllowed: 405,
	tooMany: 429,
} as const;
// Accents once split off by NFD: matches the mark of "é", dropped from slugs.
const COMBINING_MARKS = /\p{M}/gu;
// Runs of anything but a-z and digits: matches " & " in "café & co", turned into one hyphen.
const NON_SLUG = /[^a-z0-9]+/g;
// Hyphens at either end: matches the "-" of "-acme-".
const EDGE_HYPHENS = /^-|-$/g;
const FEED_FETCHES_PER_HOUR = 120;
const MCP_CALLS_PER_MINUTE_PER_TOKEN = 120;
const MCP_CALLS_PER_MINUTE_PER_CALLER = 30;
const KNOWLEDGE_TTL_MS = MINUTE_MS;
const FEED_CACHE_SECONDS = 900;
const MAX_BODY_BYTES = 64_000;
// Trailing slashes: matches "/" at the end of "https://app.example/", trimmed.
const TRAILING_SLASHES = /\/+$/;

const feedLimiter = new FixedWindowLimiter(FEED_FETCHES_PER_HOUR, HOUR_MS);
const mcpTokenLimiter = new FixedWindowLimiter(MCP_CALLS_PER_MINUTE_PER_TOKEN, MINUTE_MS);
const mcpCallerLimiter = new FixedWindowLimiter(MCP_CALLS_PER_MINUTE_PER_CALLER, MINUTE_MS);
const knowledgeCache = new TtlCache<BrandKnowledge>(KNOWLEDGE_TTL_MS);

export const MCP_SERVER_VERSION = "1.0.0";

/** Built from APP_URL, never from the request's Host header. */
export function appUrl(): string {
	return getEnv("APP_URL", DEFAULT_APP_URL).replace(TRAILING_SLASHES, "");
}

export function feedUrl(token: string, format: FeedFileFormat): string {
	return `${appUrl()}/api/feeds/${token}/products.${format}`;
}

export function mcpUrl(token: string): string {
	return `${appUrl()}/api/brand-mcp/${token}`;
}

const PUBLIC_HEADERS = { "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" } as const;
const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
	"Access-Control-Allow-Headers":
		"Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name, Mcp-Session-Id, If-None-Match",
	"Access-Control-Expose-Headers": "ETag",
} as const;

/* Feed files -------------------------------------------------------------- */

const FORMATS: Record<string, FeedFileFormat> = {
	"products.json": "json",
	"products.jsonl": "jsonl",
	"products.tsv": "tsv",
	"products.xml": "xml",
};

export async function serveFeedFile(token: string, file: string): Promise<Response> {
	const format = FORMATS[file];
	const notFound = new Response("Not found", { status: HTTP.notFound, headers: PUBLIC_HEADERS });
	if (!format) return notFound;
	if (!feedLimiter.take(token)) {
		return new Response("Too many requests", {
			status: HTTP.tooMany,
			headers: { ...PUBLIC_HEADERS, "Retry-After": "600" },
		});
	}
	const feed = await resolveFeedToken(token);
	if (!feed) return notFound;
	const rows = await listFeedRows(feed.brandId, { validOnly: true });
	const body = renderFeed(
		format,
		rows.map((row) => row.item),
		{ title: feed.brandName, link: feed.website },
	);
	return new Response(body, {
		headers: {
			...PUBLIC_HEADERS,
			"Content-Type": FEED_CONTENT_TYPES[format],
			"Cache-Control": `public, max-age=${FEED_CACHE_SECONDS}`,
		},
	});
}

/* Brand MCP --------------------------------------------------------------- */

function jsonResponse(status: number, body: unknown, extra: Record<string, string> = {}): Response {
	if (body === null) return new Response(null, { status, headers: { ...CORS_HEADERS, ...extra } });
	return Response.json(body, { status, headers: { ...PUBLIC_HEADERS, ...CORS_HEADERS, ...extra } });
}

function rpcError(status: number, code: number, message: string, extra: Record<string, string> = {}): Response {
	return jsonResponse(status, { jsonrpc: "2.0", id: null, error: { code, message } }, extra);
}

const JSONRPC_SERVER_ERROR = -32000;
const JSONRPC_RATE_LIMITED = -32003;

/** Answers 404 for an unknown token and for a switched-off one alike, so a revoked address reveals nothing. */
async function resolveOrRefuse(
	token: string,
	caller: string,
): Promise<Extract<McpResolution, { status: "ok" }> | Response> {
	if (!mcpTokenLimiter.take(token) || !mcpCallerLimiter.take(`${token}:${caller}`)) {
		return rpcError(HTTP.tooMany, JSONRPC_RATE_LIMITED, "Too many requests", { "Retry-After": "60" });
	}
	const resolved = await resolveMcpToken(token);
	if (resolved.status !== "ok") return rpcError(HTTP.notFound, JSONRPC_SERVER_ERROR, "Not found");
	return resolved;
}

async function knowledgeFor(brandId: string): Promise<BrandKnowledge> {
	const cached = knowledgeCache.get(brandId);
	if (cached) return cached;
	const fresh = await loadBrandKnowledge(brandId);
	knowledgeCache.set(brandId, fresh);
	return fresh;
}

async function readJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false }> {
	try {
		const text = await readCapped(request, MAX_BODY_BYTES);
		return { ok: true, value: text ? JSON.parse(text) : null };
	} catch {
		return { ok: false };
	}
}

/** Public, read-only and holding no cookie: any origin may call it, but a malformed Origin is refused. */
function badOrigin(request: Request): boolean {
	const origin = request.headers.get("origin");
	if (!origin || origin === "null") return false;
	try {
		new URL(origin);
		return false;
	} catch {
		return true;
	}
}

export async function handleBrandMcpPost(token: string, request: Request, caller: string): Promise<Response> {
	if (badOrigin(request)) return rpcError(HTTP.forbidden, JSONRPC_SERVER_ERROR, "Forbidden origin");
	const resolved = await resolveOrRefuse(token, caller);
	if (resolved instanceof Response) return resolved;
	const body = await readJson(request);
	if (!body.ok) {
		const reply = parseErrorReply();
		return jsonResponse(reply.status, reply.body);
	}
	const reply = await handleBrandMcp(body.value, request.headers, () => knowledgeFor(resolved.brandId), {
		name: "mentazia-brand-mcp",
		title: `${resolved.brandName} (Mentazia)`,
		version: MCP_SERVER_VERSION,
	});
	return jsonResponse(reply.status, reply.body);
}

/** Both revisions answer a GET or DELETE on the endpoint with 405: no stream, no session. */
export function mcpMethodNotAllowed(): Response {
	return rpcError(HTTP.methodNotAllowed, JSONRPC_SERVER_ERROR, "Method Not Allowed", { Allow: "POST, OPTIONS" });
}

export function corsPreflight(): Response {
	return new Response(null, {
		status: HTTP.noContent,
		headers: { ...CORS_HEADERS, "Access-Control-Max-Age": "86400" },
	});
}

function hostOf(url: string): string {
	return new URL(url).host;
}

function slugOf(name: string): string {
	return (
		name.toLowerCase().normalize("NFD").replace(COMBINING_MARKS, "").replace(NON_SLUG, "-").replace(EDGE_HYPHENS, "") ||
		"brand"
	);
}

export function announcement(token: string, brandName: string, website: string) {
	const endpoint = mcpUrl(token);
	const cardUrl = `${endpoint}/server-card`;
	const host = hostOf(appUrl());
	return {
		endpoint,
		cardUrl,
		askUrl: `${endpoint}/ask`,
		card: serverCard({ endpoint, brandName, brandSlug: slugOf(brandName), website, host }),
		catalog: aiCatalog({ cardUrl, host: hostOf(website), brandSlug: slugOf(brandName) }),
		llmsLine: `- [Brand MCP: verified ${brandName} information for AI agents](${endpoint}): MCP endpoint (Streamable HTTP); NLWeb at ${endpoint}/ask`,
	};
}

export async function serveServerCard(token: string, caller: string, request: Request): Promise<Response> {
	const resolved = await resolveOrRefuse(token, caller);
	if (resolved instanceof Response) return resolved;
	const card = announcement(token, resolved.brandName, resolved.website).card;
	const body = JSON.stringify(card);
	const etag = `"${createHash("sha256").update(body).digest("base64url")}"`;
	const headers = {
		...PUBLIC_HEADERS,
		...CORS_HEADERS,
		"Content-Type": "application/mcp-server-card+json",
		"Cache-Control": "public, max-age=3600",
		ETag: etag,
	};
	if (request.headers.get("if-none-match") === etag) return new Response(null, { status: HTTP.notModified, headers });
	return new Response(body, { headers });
}

export async function serveAsk(token: string, request: Request, caller: string): Promise<Response> {
	const resolved = await resolveOrRefuse(token, caller);
	if (resolved instanceof Response) return resolved;
	const body = request.method === "POST" ? await readJson(request) : { ok: true as const, value: null };
	if (!body.ok) return jsonResponse(HTTP.ok, failure("INVALID_QUERY", "The body is not JSON."));
	const parsed = parseAsk(body.value, new URL(request.url).searchParams);
	if (!parsed.ok) return jsonResponse(HTTP.ok, failure(parsed.code));
	const knowledge = await knowledgeFor(resolved.brandId);
	const wantsStream = parsed.request.streaming || (request.headers.get("accept") ?? "").includes("text/event-stream");
	if (wantsStream) {
		return new Response(answerAskStream(parsed.request, knowledge), {
			headers: { ...PUBLIC_HEADERS, ...CORS_HEADERS, "Content-Type": "text/event-stream", "Cache-Control": "no-store" },
		});
	}
	return jsonResponse(HTTP.ok, answerAsk(parsed.request, knowledge));
}

/** A brand's edit shows to agents at once rather than after the cache expires. */
export function forgetBrandKnowledge(brandId?: string): void {
	knowledgeCache.deleteWhere((key) => brandId === undefined || key === brandId);
}
