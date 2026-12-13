/**
 * The public edge endpoint the interceptors call (/api/edge/v1/…): the
 * manifest, a page's approved Markdown, llms.txt, the file list for the sync
 * script, and the reports (crawler visits, what was served, heartbeat). Every
 * call carries the brand's site token; a token only ever reads its own brand.
 */

import {
	type CollectEvent,
	ingestEvents,
	MAX_BATCH_BYTES,
	MAX_EVENTS_PER_BATCH,
	parseBatch,
	RateLimiter,
} from "@workspace/lib/ai-bots";
import type { BrandEdgeSite } from "@workspace/lib/db/schema-edge";
import {
	type EdgeManifest,
	manifestFor,
	normalizePath,
	pageOfMarkdownPath,
	recordHeartbeat,
	recordServed,
	servedLlms,
	servedMarkdown,
	siteForToken,
	staticFileList,
	tokenFromHeaders,
} from "@workspace/lib/edge";
import { z } from "zod";
import { clientAddress } from "@/server/client-address";
import { BodyTooLarge, readCapped } from "@/server/read-capped";

const HTTP_OK = 200;
const HTTP_ACCEPTED = 202;
const HTTP_NOT_MODIFIED = 304;
const HTTP_BAD = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_LARGE = 413;
const HTTP_TOO_MANY = 429;
const HTTP = {
	ok: HTTP_OK,
	accepted: HTTP_ACCEPTED,
	notModified: HTTP_NOT_MODIFIED,
	bad: HTTP_BAD,
	unauthorized: HTTP_UNAUTHORIZED,
	notFound: HTTP_NOT_FOUND,
	tooLarge: HTTP_TOO_LARGE,
	tooMany: HTTP_TOO_MANY,
} as const;

const ADDRESS_BURST = 600;
const ADDRESS_RATE = 10;
const FAILED_BURST = 20;
const FAILED_RATE = 0.1;
const SITE_BURST = 3_000;
const SITE_RATE = 25;
const REPORT_BURST = 20_000;
const REPORT_RATE = 5;
const LIMITS = {
	/** Per address: a CDN calls from many addresses, a guesser from few. */
	address: { capacity: ADDRESS_BURST, perSecond: ADDRESS_RATE },
	/** Wrong tokens per address: tight. */
	failedTokens: { capacity: FAILED_BURST, perSecond: FAILED_RATE },
	/** Per site: interceptors cache the manifest and pages, so a healthy site stays far below. */
	site: { capacity: SITE_BURST, perSecond: SITE_RATE },
	/** Reports per site, in events. */
	reports: { capacity: REPORT_BURST, perSecond: REPORT_RATE },
};
const MAX_UA = 512;
const MAX_LABEL = 40;
// The weak-validator prefix of an ETag: 'W/"abc"' → '"abc"'; '"abc"' is unchanged.
// https://regex101.com/?flavor=javascript&regex=%5EW%5C%2F&flags=&testString=W%2F%22abc%22
const WEAK_PREFIX = /^W\//;

const SHORT_CACHE = "private, max-age=60";
const PAGE_CACHE = "private, max-age=300";
const MAX_SERVED = 50;
const MAX_PATH = 2_000;

const BASE_HEADERS = {
	"X-Content-Type-Options": "nosniff",
	"X-Robots-Tag": "noindex",
	"Cache-Control": "no-store",
} as const;

export interface EdgeRouteDeps {
	readonly site?: (token: string) => Promise<BrandEdgeSite | null>;
	readonly ingest?: (brandId: string, events: CollectEvent[]) => Promise<unknown>;
	readonly limiters?: Partial<Record<keyof typeof LIMITS, RateLimiter>>;
	readonly env?: Record<string, string | undefined>;
}

const limiters = {
	address: new RateLimiter(LIMITS.address),
	failedTokens: new RateLimiter(LIMITS.failedTokens),
	site: new RateLimiter(LIMITS.site),
	reports: new RateLimiter(LIMITS.reports),
};

function limiter(deps: EdgeRouteDeps, name: keyof typeof LIMITS): RateLimiter {
	return deps.limiters?.[name] ?? limiters[name];
}

function json(body: unknown, status: number, extra: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { ...BASE_HEADERS, "Content-Type": "application/json; charset=utf-8", ...extra },
	});
}

function quoted(etag: string): string {
	return `"${etag}"`;
}

function notModified(request: Request, etag: string): boolean {
	const header = request.headers.get("if-none-match") ?? "";
	return header
		.split(",")
		.map((value) => value.trim().replace(WEAK_PREFIX, ""))
		.includes(quoted(etag));
}

function body(request: Request, text: string, type: string, etag: string, cache: string): Response {
	const headers = {
		...BASE_HEADERS,
		"Content-Type": type,
		ETag: quoted(etag),
		"Cache-Control": cache,
		"X-Mentazia-Edge": "1",
	};
	if (notModified(request, etag)) return new Response(null, { status: HTTP.notModified, headers });
	return new Response(request.method === "HEAD" ? null : text, { status: HTTP.ok, headers });
}

type Auth = { site: BrandEdgeSite } | Response;

async function authenticate(request: Request, deps: EdgeRouteDeps): Promise<Auth> {
	const address = clientAddress(request.headers, deps.env);
	if (!limiter(deps, "address").take(address))
		return json({ error: "rate_limited" }, HTTP.tooMany, { "Retry-After": "10" });
	if (!limiter(deps, "failedTokens").has(address)) {
		return json({ error: "rate_limited" }, HTTP.tooMany, { "Retry-After": "60" });
	}
	const token = tokenFromHeaders(request.headers);
	const site = token ? await (deps.site ?? siteForToken)(token) : null;
	if (!site) {
		limiter(deps, "failedTokens").take(address);
		return json({ error: "invalid_token", message: "Unknown or revoked site token" }, HTTP.unauthorized);
	}
	if (!limiter(deps, "site").take(site.brandId)) {
		return json({ error: "rate_limited" }, HTTP.tooMany, { "Retry-After": "10" });
	}
	return { site };
}

/** The page asked for: `?path=` from the JS interceptors and the sync script, X-Mentazia-Path from nginx. */
export function requestedPage(request: Request): string | null {
	const url = new URL(request.url);
	const raw = url.searchParams.get("path") ?? request.headers.get("x-mentazia-path") ?? "";
	if (!raw.startsWith("/") || raw.length > MAX_PATH) return null;
	const pathname = new URL(raw, "https://x.invalid").pathname;
	return pageOfMarkdownPath(pathname) ?? normalizePath(pathname);
}

function manifestResponse(request: Request, manifest: EdgeManifest): Response {
	return body(request, JSON.stringify(manifest), "application/json; charset=utf-8", manifest.etag, SHORT_CACHE);
}

async function read(request: Request, route: string, site: BrandEdgeSite): Promise<Response> {
	if (route === "manifest") return manifestResponse(request, await manifestFor(site));
	if (route === "page") {
		const path = requestedPage(request);
		const page = path ? await servedMarkdown(site, path) : null;
		if (!page) return json({ error: "not_found" }, HTTP.notFound);
		return body(request, page.markdown, "text/markdown; charset=utf-8", page.etag, PAGE_CACHE);
	}
	if (route === "llms.txt") {
		const llms = await servedLlms(site);
		if (!llms) return json({ error: "not_found" }, HTTP.notFound);
		return body(request, llms.text, "text/plain; charset=utf-8", llms.etag, PAGE_CACHE);
	}
	if (route === "files.txt") {
		const list = await staticFileList(site);
		return new Response(list, { headers: { ...BASE_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
	}
	return json({ error: "not_found" }, HTTP.notFound);
}

/** GET (or HEAD) /api/edge/v1/{manifest|page|llms.txt|files.txt}. */
export async function edgeGet(request: Request, route: string, deps: EdgeRouteDeps = {}): Promise<Response> {
	const auth = await authenticate(request, deps);
	if (auth instanceof Response) return auth;
	return read(request, route, auth.site);
}

const reportSchema = z.object({
	events: z.array(z.unknown()).max(MAX_EVENTS_PER_BATCH).optional(),
	served: z
		.array(z.object({ ua: z.string().max(MAX_UA), kind: z.enum(["markdown", "html"]) }).passthrough())
		.max(MAX_SERVED)
		.optional(),
	heartbeat: z
		.object({
			version: z.string().max(MAX_LABEL),
			platform: z.string().max(MAX_LABEL),
			syncedAt: z.string().max(MAX_LABEL).nullable(),
		})
		.optional(),
});

/** POST /api/edge/v1/events: `{ events?, served?, heartbeat? }`. Crawler events join the AI traffic collection. */
export async function edgeReport(request: Request, deps: EdgeRouteDeps = {}): Promise<Response> {
	const auth = await authenticate(request, deps);
	if (auth instanceof Response) return auth;
	let parsed: z.infer<typeof reportSchema>;
	try {
		const result = reportSchema.safeParse(JSON.parse(await readCapped(request, MAX_BATCH_BYTES)));
		if (!result.success) return json({ error: "invalid_report" }, HTTP.bad);
		parsed = result.data;
	} catch (error) {
		if (error instanceof BodyTooLarge) return json({ error: "too_large", maxBytes: MAX_BATCH_BYTES }, HTTP.tooLarge);
		return json({ error: "invalid_json" }, HTTP.bad);
	}
	const brandId = auth.site.brandId;
	const batch = parsed.events?.length ? parseBatch({ events: parsed.events }, { origin: "server" }) : null;
	const cost = (batch?.events.length ?? 0) + (parsed.served?.length ?? 0) + 1;
	if (!limiter(deps, "reports").take(brandId, cost))
		return json({ error: "rate_limited" }, HTTP.tooMany, { "Retry-After": "60" });
	if (parsed.heartbeat) await recordHeartbeat(brandId, parsed.heartbeat);
	if (parsed.served?.length) await recordServed(brandId, parsed.served);
	const crawls = batch?.events.filter((event) => event.type === "crawl") ?? [];
	if (crawls.length) await (deps.ingest ?? ingestEvents)(brandId, crawls);
	return json({ accepted: crawls.length, served: parsed.served?.length ?? 0 }, HTTP.accepted);
}
