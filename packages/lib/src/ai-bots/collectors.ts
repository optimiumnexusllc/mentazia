/**
 * The event a collector sends for one request, and the ready-to-paste collectors of the "Installation" tab (Node,
 * Next.js, Cloudflare Worker, Netlify, PHP, Python, Cloudflare Logpush). Every snippet is generated from the catalog,
 * so a crawler added there is recognized by the next copy. Browser-safe: no Node code.
 */

import { REFERRER_HOSTS } from "@workspace/config/ai-referral";
import { AI_CATALOG, signatureAgents, userAgentPattern, userAgentTokens } from "./catalog";

export interface CollectedRequest {
	userAgent: string;
	/** Full URL or path, with its query. */
	url: string;
	/** Left out when the collector can't see the response. */
	status?: number;
	method?: string;
	host?: string;
	ip?: string;
	bytes?: number;
	ms?: number;
	challenge?: boolean;
	/** Request headers, lower-case names. */
	headers?: Record<string, string | undefined>;
	id?: string;
	ts?: string;
}

export interface CrawlPayload {
	type: "crawl";
	id: string;
	ts: string;
	ua: string;
	url: string;
	status?: number;
	ip?: string;
	bytes?: number;
	ms?: number;
	challenge?: true;
	sig?: {
		signature: string;
		input: string;
		agent: string;
		authority?: string;
		method?: string;
		target: string;
		headers?: Record<string, string>;
	};
}

const MAX_UA = 512;
const MAX_SIGNED_HEADERS = 8;
const BASE = "https://x.invalid";
/** Logpush's smallest batch, under the 8 MB the log endpoint accepts. */
const LOGPUSH_MAX_UPLOAD_BYTES = 5_000_000;
const JSON_INDENT = 2;

// The quoted names of covered header fields in Signature-Input: `("@authority" "content-type")` → "content-type"; derived
// components such as "@authority" are not matched.
// https://regex101.com/?flavor=javascript&regex=%22(%5Ba-z0-9-%5D%2B)%22&flags=g&testString=(%22%40authority%22%20%22content-type%22)
const COVERED_HEADER = /"([a-z0-9-]+)"/g;

function randomId(): string {
	return globalThis.crypto.randomUUID();
}

function signedHeaders(input: string, headers: Record<string, string | undefined>): Record<string, string> | undefined {
	const names = [...input.matchAll(COVERED_HEADER)]
		.map((match) => match[1] as string)
		.filter((name) => name !== "signature-agent" && headers[name] !== undefined)
		.slice(0, MAX_SIGNED_HEADERS);
	return names.length ? Object.fromEntries(names.map((name) => [name, headers[name] as string])) : undefined;
}

function measures(request: CollectedRequest): Partial<CrawlPayload> {
	const out: Partial<CrawlPayload> = {};
	if (request.status !== undefined) out.status = request.status;
	if (request.ip) out.ip = request.ip;
	if (request.bytes !== undefined && request.bytes >= 0) out.bytes = request.bytes;
	if (request.ms !== undefined && request.ms >= 0) out.ms = Math.round(request.ms);
	if (request.challenge) out.challenge = true;
	return out;
}

/**
 * The crawl event for a request from a known AI crawler, or from an agent that signs with a known Signature-Agent;
 * null for everyone else. Only the path is kept; the query is forwarded only inside `sig`, for the signature check.
 */
export function buildCrawlEvent(request: CollectedRequest): CrawlPayload | null {
	const headers = request.headers ?? {};
	const agent = headers["signature-agent"];
	const signed = Boolean(agent && signatureAgents().some((known) => agent.includes(known)));
	// Any catalog token, any case: "Mozilla/5.0 (compatible; GPTBot/1.4)" matches; "Mozilla/5.0 Chrome/141" does not.
	// https://regex101.com/?flavor=javascript&regex=gptbot%7Cclaudebot&flags=gim&testString=Mozilla%2F5.0%20(compatible%3B%20GPTBot%2F1.4)%0AMozilla%2F5.0%20Chrome%2F141
	const crawler = new RegExp(userAgentPattern(), "i");
	if (!crawler.test(request.userAgent) && !signed) return null;
	const url = new URL(request.url, BASE);
	const event: CrawlPayload = {
		type: "crawl",
		id: request.id ?? randomId(),
		ts: request.ts ?? new Date().toISOString(),
		ua: request.userAgent.slice(0, MAX_UA),
		url: url.pathname,
	};
	Object.assign(event, measures(request));
	const signature = headers.signature;
	const input = headers["signature-input"];
	if (signed && agent && signature && input) {
		event.sig = {
			signature,
			input,
			agent,
			authority: request.host ?? (url.origin === BASE ? undefined : url.host),
			method: request.method,
			target: url.pathname + url.search,
			headers: signedHeaders(input, headers),
		};
	}
	return event;
}

// ── The same builder, in plain JavaScript, for the snippets ────────────────

/** Kept in step with buildCrawlEvent by a test that runs both on the same requests. `typed` writes it as TypeScript. */
export function eventBuilderJs(typed = false): string {
	const t = (annotation: string) => (typed ? annotation : "");
	return `const MENTAZIA_AI = /${userAgentPattern()}/i;
const MENTAZIA_AGENTS = ${JSON.stringify(signatureAgents())};
function mentaziaEvent(r${t(": any")})${t(": any")} {
  const h${t(": Record<string, string>")} = r.headers || {};
  const agent = h["signature-agent"];
  const signed = !!agent && MENTAZIA_AGENTS.some((a) => agent.includes(a));
  if (!MENTAZIA_AI.test(r.userAgent || "") && !signed) return null;
  const u = new URL(r.url, "${BASE}");
  const ev${t(": any")} = { type: "crawl", id: r.id || crypto.randomUUID(), ts: r.ts || new Date().toISOString(),
    ua: String(r.userAgent || "").slice(0, ${MAX_UA}), url: u.pathname };
  if (r.status !== undefined) ev.status = r.status;
  if (r.ip) ev.ip = r.ip;
  if (r.bytes >= 0) ev.bytes = r.bytes;
  if (r.ms >= 0) ev.ms = Math.round(r.ms);
  if (r.challenge) ev.challenge = true;
  if (signed && h.signature && h["signature-input"]) {
    const names = [...h["signature-input"].matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1])
      .filter((n) => n !== "signature-agent" && h[n] !== undefined).slice(0, ${MAX_SIGNED_HEADERS});
    ev.sig = { signature: h.signature, input: h["signature-input"], agent,
      authority: r.host || (u.origin === "${BASE}" ? undefined : u.host), method: r.method,
      target: u.pathname + u.search, headers: names.length ? Object.fromEntries(names.map((n) => [n, h[n]])) : undefined };
  }
  return ev;
}`;
}

export interface SnippetOptions {
	endpoint: string;
	key: string;
}

const HEADER_NAMES = ["signature", "signature-input", "signature-agent"];

export function nodeSnippet({ endpoint, key }: SnippetOptions): string {
	return `// mentazia-ai.js: Express / Node.js (app.use(mentaziaAi)). Node 18 or later.
${eventBuilderJs()}

const MENTAZIA_URL = "${endpoint}/events";
const MENTAZIA_KEY = process.env.MENTAZIA_COLLECT_KEY || "${key}";
let queue = [];
function flush() {
  if (!queue.length) return;
  const events = queue.splice(0, 500);
  fetch(MENTAZIA_URL, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + MENTAZIA_KEY },
    body: JSON.stringify({ events }) }).catch(() => {});
}
setInterval(flush, 10000).unref();

function mentaziaAi(req, res, next) {
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    const headers = {};
    for (const name of ${JSON.stringify(HEADER_NAMES)}) if (req.headers[name]) headers[name] = String(req.headers[name]);
    const ev = mentaziaEvent({ userAgent: req.headers["user-agent"], url: req.originalUrl || req.url, status: res.statusCode,
      method: req.method, host: req.headers.host, ip: req.ip || req.socket.remoteAddress,
      bytes: Number(res.getHeader("content-length")) || undefined,
      ms: Number(process.hrtime.bigint() - started) / 1e6, headers });
    if (ev) { queue.push(ev); if (queue.length >= 100) flush(); }
  });
  next();
}
module.exports = { mentaziaAi };
`;
}

export function nextSnippet({ endpoint }: SnippetOptions): string {
	return `// middleware.ts at the root of a Next.js app (Vercel or self-hosted).
// Add MENTAZIA_COLLECT_KEY to the project's environment variables.
// Middleware runs before the page, so it can't see the response status: errors served to crawlers won't show.
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";

${eventBuilderJs(true)}

export function middleware(request: NextRequest, event: NextFetchEvent) {
  const headers: Record<string, string> = {};
  for (const name of ${JSON.stringify(HEADER_NAMES)}) { const v = request.headers.get(name); if (v) headers[name] = v; }
  const ev = mentaziaEvent({ userAgent: request.headers.get("user-agent") || "", url: request.url, method: request.method,
    host: request.headers.get("host") || undefined, ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(), headers });
  if (ev) {
    event.waitUntil(fetch("${endpoint}/events", { method: "POST",
      headers: { "Content-Type": "application/json", Authorization: \`Bearer \${process.env.MENTAZIA_COLLECT_KEY}\` },
      body: JSON.stringify({ events: [ev] }) }).catch(() => undefined));
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
`;
}

export function cloudflareWorkerSnippet({ endpoint }: SnippetOptions): string {
	return `// Cloudflare Worker on the site's route (e.g. example.com/*). Secret: npx wrangler secret put MENTAZIA_COLLECT_KEY
// The visitor gets the page at once; the report goes out afterwards with ctx.waitUntil.
${eventBuilderJs()}

export default {
  async fetch(request, env, ctx) {
    const started = Date.now();
    const response = await fetch(request);
    const headers = {};
    for (const name of ${JSON.stringify(HEADER_NAMES)}) { const v = request.headers.get(name); if (v) headers[name] = v; }
    const ev = mentaziaEvent({ userAgent: request.headers.get("user-agent") || "", url: request.url, status: response.status,
      method: request.method, host: new URL(request.url).host, ip: request.headers.get("cf-connecting-ip") || undefined,
      bytes: Number(response.headers.get("content-length")) || undefined, ms: Date.now() - started,
      challenge: response.headers.get("cf-mitigated") === "challenge", headers });
    if (ev) {
      ctx.waitUntil(fetch("${endpoint}/events", { method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.MENTAZIA_COLLECT_KEY },
        body: JSON.stringify({ events: [ev] }) }).catch(() => undefined));
    }
    return response;
  },
};
`;
}

export function netlifySnippet({ endpoint }: SnippetOptions): string {
	return `// netlify/edge-functions/mentazia-ai.js. Add MENTAZIA_COLLECT_KEY in Site configuration → Environment variables.
${eventBuilderJs()}

export default async (request, context) => {
  const started = Date.now();
  const response = await context.next();
  const headers = {};
  for (const name of ${JSON.stringify(HEADER_NAMES)}) { const v = request.headers.get(name); if (v) headers[name] = v; }
  const ev = mentaziaEvent({ userAgent: request.headers.get("user-agent") || "", url: request.url, status: response.status,
    method: request.method, host: new URL(request.url).host, ip: context.ip, ms: Date.now() - started,
    bytes: Number(response.headers.get("content-length")) || undefined, headers });
  if (ev) {
    context.waitUntil(fetch("${endpoint}/events", { method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + Netlify.env.get("MENTAZIA_COLLECT_KEY") },
      body: JSON.stringify({ events: [ev] }) }).catch(() => undefined));
  }
  return response;
};

export const config = { path: "/*", excludedPath: ["/*.css", "/*.js", "/*.png", "/*.jpg", "/*.svg", "/*.woff2"] };
`;
}

/** PHP's preg syntax needs the slashes of the pattern escaped, which userAgentPattern already does. */
export function phpSnippet({ endpoint, key }: SnippetOptions): string {
	return `<?php
// mentazia-ai.php: include it first in your front controller (index.php). PHP 7.4 or later, with curl.
const MENTAZIA_URL = '${endpoint}/events';
const MENTAZIA_KEY = '${key}';
const MENTAZIA_AI = '/${userAgentPattern()}/i';
const MENTAZIA_AGENTS = ${JSON.stringify(signatureAgents()).replace("[", "array(").replace("]", ")")};

$mentazia_started = microtime(true);
register_shutdown_function(function () use ($mentazia_started) {
    $ua = $_SERVER['HTTP_USER_AGENT'] ?? '';
    $agent = $_SERVER['HTTP_SIGNATURE_AGENT'] ?? '';
    $signed = $agent !== '' && count(array_filter(MENTAZIA_AGENTS, function ($a) use ($agent) { return strpos($agent, $a) !== false; })) > 0;
    if (!preg_match(MENTAZIA_AI, $ua) && !$signed) {
        return;
    }
    $uri = $_SERVER['REQUEST_URI'] ?? '/';
    $event = array(
        'type'   => 'crawl',
        'id'     => bin2hex(random_bytes(16)),
        'ts'     => gmdate('c'),
        'ua'     => substr($ua, 0, ${MAX_UA}),
        'url'    => parse_url($uri, PHP_URL_PATH) ?: '/',
        'status' => http_response_code() ?: 200,
        'ip'     => $_SERVER['REMOTE_ADDR'] ?? '',
        'ms'     => (int) round((microtime(true) - $mentazia_started) * 1000),
    );
    if ($signed && isset($_SERVER['HTTP_SIGNATURE'], $_SERVER['HTTP_SIGNATURE_INPUT'])) {
        $event['sig'] = array(
            'signature' => $_SERVER['HTTP_SIGNATURE'],
            'input'     => $_SERVER['HTTP_SIGNATURE_INPUT'],
            'agent'     => $agent,
            'authority' => $_SERVER['HTTP_HOST'] ?? '',
            'method'    => $_SERVER['REQUEST_METHOD'] ?? 'GET',
            'target'    => $uri,
        );
    }
    if (function_exists('fastcgi_finish_request')) {
        fastcgi_finish_request();
    }
    $ch = curl_init(MENTAZIA_URL);
    curl_setopt_array($ch, array(
        CURLOPT_POST           => true,
        CURLOPT_HTTPHEADER     => array('Content-Type: application/json', 'Authorization: Bearer ' . MENTAZIA_KEY),
        CURLOPT_POSTFIELDS     => json_encode(array('events' => array($event))),
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT        => 2,
    ));
    curl_exec($ch);
    curl_close($ch);
});
`;
}

export function pythonSnippet({ endpoint, key }: SnippetOptions): string {
	return `# mentazia_ai.py: Django (MIDDLEWARE = ["mentazia_ai.MentaziaAiMiddleware", ...])
# or Flask (mentazia_ai.init_flask(app)). Python 3.8 or later, standard library only.
import json, os, queue, re, threading, time, urllib.request, uuid
from datetime import datetime, timezone
from urllib.parse import urlsplit

MENTAZIA_URL = "${endpoint}/events"
MENTAZIA_KEY = os.environ.get("MENTAZIA_COLLECT_KEY", "${key}")
MENTAZIA_AI = re.compile(r"${userAgentPattern().replaceAll("\\/", "/")}", re.I)
MENTAZIA_AGENTS = ${JSON.stringify(signatureAgents())}
_queue = queue.Queue(maxsize=2000)


def mentazia_event(ua, url, status, method, host, ip, ms, headers):
    agent = headers.get("signature-agent") or ""
    signed = any(a in agent for a in MENTAZIA_AGENTS)
    if not MENTAZIA_AI.search(ua or "") and not signed:
        return None
    parts = urlsplit(url)
    event = {"type": "crawl", "id": str(uuid.uuid4()), "ts": datetime.now(timezone.utc).isoformat(),
             "ua": (ua or "")[:${MAX_UA}], "url": parts.path or "/", "status": status, "ip": ip, "ms": round(ms)}
    if signed and headers.get("signature") and headers.get("signature-input"):
        event["sig"] = {"signature": headers["signature"], "input": headers["signature-input"], "agent": agent,
                        "authority": host, "method": method,
                        "target": (parts.path or "/") + ("?" + parts.query if parts.query else "")}
    return event


def _sender():
    while True:
        events = [_queue.get()]
        time.sleep(5)
        while not _queue.empty() and len(events) < 500:
            events.append(_queue.get_nowait())
        body = json.dumps({"events": events}).encode()
        req = urllib.request.Request(MENTAZIA_URL, data=body, method="POST", headers={
            "Content-Type": "application/json", "Authorization": "Bearer " + MENTAZIA_KEY})
        try:
            urllib.request.urlopen(req, timeout=5).read()
        except Exception:
            pass


threading.Thread(target=_sender, daemon=True).start()


def _record(event):
    if event:
        try:
            _queue.put_nowait(event)
        except queue.Full:
            pass


def _headers(get):
    return {name: get(name) for name in ${JSON.stringify(HEADER_NAMES)} if get(name)}


class MentaziaAiMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        started = time.monotonic()
        response = self.get_response(request)
        _record(mentazia_event(request.META.get("HTTP_USER_AGENT", ""), request.get_full_path(), response.status_code,
                               request.method, request.get_host(), request.META.get("REMOTE_ADDR"),
                               (time.monotonic() - started) * 1000, _headers(request.headers.get)))
        return response


def init_flask(app):
    from flask import g, request

    @app.before_request
    def _start():
        g.mentazia_started = time.monotonic()

    @app.after_request
    def _after(response):
        started = getattr(g, "mentazia_started", time.monotonic())
        _record(mentazia_event(request.headers.get("User-Agent", ""), request.full_path, response.status_code,
                               request.method, request.host, request.remote_addr,
                               (time.monotonic() - started) * 1000, _headers(request.headers.get)))
        return response
`;
}

/** The Logpush `filter`: only lines from AI crawlers or with an AI assistant as referrer. */
export function logpushFilter(): string {
	// Logpush's "contains" is case-sensitive: both the lower-case token and the name as owners write it.
	const values = [
		...new Set([...userAgentTokens(), ...AI_CATALOG.filter((entry) => entry.tokens.length).map((entry) => entry.name)]),
	];
	const crawlers = values.map((value) => ({ key: "ClientRequestUserAgent", operator: "contains", value }));
	const referrers = Object.keys(REFERRER_HOSTS).map((host) => ({
		key: "ClientRequestReferer",
		operator: "contains",
		value: host,
	}));
	return JSON.stringify({ where: { or: [...crawlers, ...referrers] } });
}

export const LOGPUSH_FIELDS = [
	"ClientIP",
	"ClientRequestHost",
	"ClientRequestMethod",
	"ClientRequestURI",
	"ClientRequestUserAgent",
	"ClientRequestReferer",
	"EdgeResponseStatus",
	"EdgeResponseBytes",
	"EdgeStartTimestamp",
	"OriginResponseDurationMs",
	"SecurityAction",
] as const;

/** The body of `POST /zones/{zone_id}/logpush/jobs`. Cloudflare asks to prove the destination before it starts. */
export function logpushJob({ endpoint, key }: SnippetOptions): string {
	return JSON.stringify(
		{
			name: "mentazia-ai-traffic",
			dataset: "http_requests",
			destination_conf: `${endpoint}/logs?header_Authorization=Bearer%20${encodeURIComponent(key)}`,
			output_options: { field_names: LOGPUSH_FIELDS, timestamp_format: "unixnano" },
			filter: logpushFilter(),
			max_upload_bytes: LOGPUSH_MAX_UPLOAD_BYTES,
			enabled: true,
		},
		null,
		JSON_INDENT,
	);
}
