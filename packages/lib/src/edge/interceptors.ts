/**
 * The interceptors a brand pastes on its CDN or web server, generated from the
 * crawler catalog like the AI traffic collectors. One shared core decides what
 * to serve; each platform only adds its own glue (how to reach the origin, how
 * to rewrite HTML, where the token lives). Every interceptor fails open: if
 * Mentazia is slow (over 300 ms) or down, the site serves its normal page.
 * Browser-safe: no Node code.
 */

import { eventBuilderJs } from "../ai-bots/collectors";
import type { EdgePlatform } from "../db/schema-edge";
import { markdownAgentTokens } from "./agents";

export const EDGE_VERSION = "1.0.0";
export const EDGE_TIMEOUT_MS = 300;
export const EDGE_TOKEN_ENV = "MENTAZIA_EDGE_TOKEN";
/** Under the document root, for the web servers that serve synced static files. */
export const STATIC_DIR = ".mentazia";
/** The HTML rewriter for Netlify, pinned: https://www.npmjs.com/package/@worker-tools/html-rewriter */
export const HTML_REWRITER_PACKAGE = "@worker-tools/html-rewriter";
export const HTML_REWRITER_VERSION = "0.1.0-pre.19";

export interface InterceptorOptions {
	/** e.g. https://app.mentazia.com/api/edge/v1 */
	readonly api: string;
	/** Written into web server configs and the sync script; JS interceptors read it from a secret. */
	readonly token: string;
}

export interface EdgeFeatures {
	readonly markdown: boolean;
	readonly jsonld: boolean;
	readonly meta: boolean;
	readonly faq: boolean;
	readonly redirect: boolean;
	readonly llms: boolean;
	readonly robots: boolean;
	readonly collect: boolean;
	readonly heartbeat: boolean;
}

const ALL: EdgeFeatures = {
	markdown: true,
	jsonld: true,
	meta: true,
	faq: true,
	redirect: true,
	llms: true,
	robots: true,
	collect: true,
	heartbeat: true,
};
const STATIC_ONLY: EdgeFeatures = {
	markdown: true,
	jsonld: false,
	meta: false,
	faq: false,
	redirect: false,
	llms: true,
	robots: false,
	collect: false,
	heartbeat: true,
};

/** What each platform's interceptor does; the apply channel offers only what the installed one can do. */
export const EDGE_FEATURES: Readonly<Record<EdgePlatform, EdgeFeatures>> = {
	cloudflare: ALL,
	netlify: ALL,
	fastly: ALL,
	vercel: { ...ALL, meta: false, faq: false },
	nginx: { ...STATIC_ONLY, heartbeat: false },
	caddy: STATIC_ONLY,
	apache: STATIC_ONLY,
};

export const EDGE_PLATFORMS: readonly EdgePlatform[] = [
	"cloudflare",
	"vercel",
	"netlify",
	"fastly",
	"nginx",
	"caddy",
	"apache",
];

export function isEdgePlatform(value: unknown): value is EdgePlatform {
	return typeof value === "string" && (EDGE_PLATFORMS as readonly string[]).includes(value);
}

const STATIC_EXCLUDES = [
	"/*.css",
	"/*.js",
	"/*.png",
	"/*.jpg",
	"/*.jpeg",
	"/*.gif",
	"/*.svg",
	"/*.webp",
	"/*.ico",
	"/*.woff2",
];

/**
 * The shared core, plain JavaScript (ES2020). `io` brings the platform: `pass()` the origin's response, `fetch` to
 * Mentazia, `waitUntil`, `rewrite(response, plan)` for HTML (optional), `finish` to add headers (optional), `ip()`.
 */
const CORE = String.raw`
const MZ_VERSION = __MZ_VERSION__;
const MZ_API = __MZ_API__;
const MZ_PLATFORM = __MZ_PLATFORM__;
const MZ_TIMEOUT_MS = __MZ_TIMEOUT__;
const MZ_RETRY_MS = 30000;
const MZ_STALE_MS = 86400000;
const MZ_HEARTBEAT_MS = 21600000;
const MZ_PAGE_CACHE = 200;
const MZ_AGENTS = __MZ_AGENTS__;
const mzState = { manifest: null, at: 0, ok: 0, beat: 0, loading: null, pages: new Map() };

function mzTimeout(promise, ms) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// One timer for the call and its body: a slow body counts against the same limit as a slow answer.
function mzApi(io, path, read, extra) {
  const headers = Object.assign({ authorization: "Bearer " + io.token, "x-mentazia-edge-version": MZ_VERSION }, extra || {});
  const call = Promise.resolve()
    .then(() => io.fetch(MZ_API + path, { headers }))
    .then(async (response) => {
      if (!response || response.status === 304) return response ? { status: 304, body: null } : null;
      if (!response.ok) return null;
      return { status: response.status, body: read === "json" ? await response.json() : await response.text() };
    })
    .catch(() => null);
  return mzTimeout(call, MZ_TIMEOUT_MS);
}

function mzUsable() {
  return mzState.manifest && Date.now() - mzState.ok < MZ_STALE_MS ? mzState.manifest : null;
}

function mzLoad(io) {
  const s = mzState;
  s.at = Date.now();
  const etag = s.manifest ? { "if-none-match": '"' + s.manifest.etag + '"' } : {};
  s.loading = mzApi(io, "/manifest", "json", etag)
    .then((answer) => {
      if (answer && answer.status === 304) s.ok = Date.now();
      const manifest = answer && answer.body;
      if (manifest && manifest.v === 1) { s.manifest = manifest; s.ok = Date.now(); }
    })
    .catch(() => undefined)
    .finally(() => { s.loading = null; });
  return s.loading;
}

function mzManifest(io) {
  const s = mzState;
  const fresh = s.manifest ? (s.manifest.ttl || 60) * 1000 : MZ_RETRY_MS;
  if (!s.loading && Date.now() - s.at >= fresh) {
    const loading = mzLoad(io);
    if (s.manifest) io.waitUntil(loading);
  }
  if (s.manifest || !s.loading) return Promise.resolve(mzUsable());
  return s.loading.then(mzUsable);
}

function mzPath(pathname) {
  const path = pathname.replace(/\/+$/, "");
  return path === "" ? "/" : path.slice(0, 500);
}

function mzMdUrl(path) {
  return path === "/" ? "/index.md" : path + ".md";
}

function mzMdPage(pathname) {
  if (!pathname.endsWith(".md")) return null;
  if (pathname === "/index.md") return "/";
  const page = pathname.slice(0, -3);
  return page && page !== "/" ? mzPath(page) : null;
}

function mzHostOk(m, host) {
  const h = String(host || "").toLowerCase().replace(/^www\./, "");
  return Boolean(m.domain) && (h === m.domain || h.endsWith("." + m.domain));
}

function mzIsAgent(m, ua) {
  const s = String(ua || "").toLowerCase();
  const agents = m.agents && m.agents.length ? m.agents : MZ_AGENTS;
  return agents.some((token) => s.includes(token));
}

function mzAcceptsMd(accept) {
  return /(?:^|,)\s*text\/markdown\s*(?!;\s*q=0(?:\.0*)?\s*(?:,|$))/i.test(accept || "");
}

function mzEsc(text) {
  const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(text).replace(/[&<>"']/g, (c) => map[c]);
}

function mzLd(json) {
  const body = JSON.stringify(json).replace(/[<>\u2028\u2029]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  return '<script type="application/ld+json" data-mentazia="ld">' + body + "</script>";
}

function mzPlan(m, path) {
  const head = [].concat(m.ld["*"] || [], m.ld[path] || []).map(mzLd);
  if (m.md[path]) head.push('<link rel="alternate" type="text/markdown" href="' + mzEsc(mzMdUrl(path)) + '" data-mentazia="md">');
  if (m.title[path]) head.push("<title>" + mzEsc(m.title[path]) + "</title>");
  if (m.desc[path]) head.push('<meta name="description" content="' + mzEsc(m.desc[path]) + '" data-mentazia="desc">');
  return { head: head.join(""), dropTitle: Boolean(m.title[path]), dropDesc: Boolean(m.desc[path]), body: m.body[path] || "", markdown: Boolean(m.md[path]) };
}

function mzVary(headers) {
  const current = headers.get("vary");
  if (current && current.trim() === "*") return;
  const have = (current || "").split(",").map((v) => v.trim().toLowerCase()).filter(Boolean);
  const add = ["Accept", "User-Agent"].filter((name) => !have.includes(name.toLowerCase()));
  if (add.length) headers.set("vary", (current ? current + ", " : "") + add.join(", "));
}

function mzRobots(text, rules) {
  const named = new Set([...String(text).matchAll(/^\s*user-agent\s*:\s*(\S+)/gim)].map((m) => m[1].toLowerCase()));
  const groups = rules
    .filter((rule) => !named.has(rule[0].toLowerCase()))
    .map((rule) => "User-agent: " + rule[0] + "\n" + (rule[1] === "allow" ? "Allow: /" : "Disallow: /"));
  if (!groups.length) return text;
  return String(text).replace(/\s*$/, "") + "\n\n# Mentazia Edge\n" + groups.join("\n\n") + "\n";
}

function mzText(request, text, type, extra) {
  const base = { "content-type": type, "cache-control": "public, max-age=300", "x-content-type-options": "nosniff", "x-mentazia-edge": MZ_VERSION };
  const headers = new Headers(Object.assign(base, extra || {}));
  return new Response(request.method === "HEAD" ? null : text, { status: 200, headers });
}

async function mzMarkdown(io, m, path) {
  const etag = m.md[path];
  const hit = mzState.pages.get(path);
  if (hit && hit.etag === etag) return hit.text;
  const answer = await mzApi(io, "/page?path=" + encodeURIComponent(path), "text");
  const text = answer && answer.status === 200 ? answer.body : null;
  if (typeof text !== "string") return null;
  mzState.pages.delete(path);
  mzState.pages.set(path, { etag, text });
  if (mzState.pages.size > MZ_PAGE_CACHE) mzState.pages.delete(mzState.pages.keys().next().value);
  return text;
}

async function mzMarkdownResponse(request, io, m, url, path, negotiated) {
  const text = await mzMarkdown(io, m, path);
  if (text === null) return null;
  const canonical = "<" + new URL(path, url.origin).toString() + '>; rel="canonical"';
  const response = mzText(request, text, "text/markdown; charset=utf-8", { link: canonical });
  if (negotiated) mzVary(response.headers);
  return { response, served: "markdown" };
}

async function mzSiteFile(request, io, m, url) {
  if (url.pathname === "/llms.txt" && m.llms) {
    const answer = await mzApi(io, "/llms.txt", "text");
    const text = answer && answer.status === 200 ? answer.body : null;
    return typeof text === "string" ? { response: mzText(request, text, "text/plain; charset=utf-8"), served: "llms" } : null;
  }
  if (url.pathname === "/robots.txt" && m.robots.length) {
    const origin = await (io.fetchOrigin || io.pass)();
    // The site's own rules are kept: only a full robots.txt is extended, and only a missing one is started afresh.
    if (origin.status !== 200 && origin.status !== 404 && origin.status !== 410) return { response: origin, served: null };
    const base = origin.status === 200 ? await origin.text() : "";
    return { response: mzText(request, mzRobots(base, m.robots), "text/plain; charset=utf-8"), served: "robots" };
  }
  return null;
}

function mzUnconditional(request) {
  const plain = new Request(request);
  ["if-none-match", "if-modified-since", "if-match", "if-unmodified-since", "if-range", "range"].forEach((name) => plain.headers.delete(name));
  return plain;
}

function mzRedirect(m, url, path) {
  const redirect = m.redirects[path];
  if (!redirect) return null;
  const target = new URL(redirect[0], url.origin);
  // Never off the site, never back to the same page.
  if (target.origin !== url.origin || mzPath(target.pathname) === path) return null;
  return { location: target.toString(), status: redirect[1] };
}

async function mzServe(request, io, m, url) {
  const path = mzPath(url.pathname);
  const redirect = mzRedirect(m, url, path);
  if (redirect) {
    const headers = { location: redirect.location, "x-mentazia-edge": MZ_VERSION };
    return { response: new Response(null, { status: redirect.status, headers }), served: "redirect" };
  }
  const file = await mzSiteFile(request, io, m, url);
  if (file) return file;
  const mdPage = mzMdPage(url.pathname);
  if (mdPage !== null) return m.md[mdPage] ? mzMarkdownResponse(request, io, m, url, mdPage, false) : null;
  const wants = mzIsAgent(m, request.headers.get("user-agent")) || mzAcceptsMd(request.headers.get("accept"));
  return m.md[path] && wants ? mzMarkdownResponse(request, io, m, url, path, true) : null;
}

function mzFinish(response, extra, plan, rewrite) {
  const type = response.headers.get("content-type") || "";
  if (response.status !== 200 || !type.includes("text/html")) return { response, served: null };
  const headers = new Headers(response.headers);
  Object.keys(extra).forEach((name) => headers.append(name, extra[name]));
  if (plan.markdown) mzVary(headers);
  const changes = Boolean(plan.head || plan.body) && typeof rewrite === "function";
  if (changes) headers.delete("content-length");
  const out = new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  if (!changes) return { response: out, served: null };
  try {
    return { response: rewrite(out, plan), served: "html" };
  } catch (e) {
    return { response: out, served: null };
  }
}

function mzPage(response, io, m, url) {
  const path = mzPath(url.pathname);
  const plan = mzPlan(m, path);
  const extra = { "x-mentazia-edge": MZ_VERSION };
  if (plan.markdown) extra.link = "<" + mzMdUrl(path) + '>; rel="alternate"; type="text/markdown"';
  return io.finish ? io.finish(response, extra, plan, path) : mzFinish(response, extra, plan, io.rewrite);
}

function mzReport(io, request, response, started, served) {
  const now = Date.now();
  const beat = now - mzState.beat > MZ_HEARTBEAT_MS;
  const names = ["signature", "signature-input", "signature-agent"];
  const headers = {};
  names.forEach((name) => { const v = request.headers.get(name); if (v) headers[name] = v; });
  const url = new URL(request.url);
  const ua = request.headers.get("user-agent") || "";
  const event = typeof mentaziaEvent === "function" ? mentaziaEvent({ userAgent: ua, url: request.url, status: response.status,
    method: request.method, host: url.host, ip: io.ip ? io.ip() : undefined, ms: now - started, headers }) : null;
  const count = served === "markdown" || (served === "html" && event);
  if (!event && !count && !beat) return;
  const body = { events: event ? [event] : [] };
  if (count) body.served = [{ ua: ua.slice(0, 512), kind: served, path: url.pathname.slice(0, 500) }];
  if (beat) {
    mzState.beat = now;
    body.heartbeat = { version: MZ_VERSION, platform: MZ_PLATFORM, syncedAt: mzState.ok ? new Date(mzState.ok).toISOString() : null };
  }
  const init = { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + io.token }, body: JSON.stringify(body) };
  io.waitUntil(Promise.resolve().then(() => io.fetch(MZ_API + "/events", init)).catch(() => undefined));
}

async function mzHandle(request, io) {
  const started = Date.now();
  if ((request.method !== "GET" && request.method !== "HEAD") || request.headers.get("x-mentazia-edge") || !io.token) {
    return io.pass();
  }
  const url = new URL(request.url);
  const m = await mzManifest(io).catch(() => null);
  if (!m || !m.enabled || !mzHostOk(m, url.hostname)) return io.pass();
  let out = null;
  try {
    out = await mzServe(request, io, m, url);
  } catch (e) {
    out = null;
  }
  if (!out) out = mzPage(await io.pass(), io, m, url);
  try {
    mzReport(io, request, out.response, started, out.served);
  } catch (e) {
    // Reporting never changes what the visitor gets.
  }
  return out.response;
}
`;

function core(platform: EdgePlatform, api: string): string {
	const values: Record<string, string> = {
		__MZ_VERSION__: JSON.stringify(EDGE_VERSION),
		__MZ_API__: JSON.stringify(api),
		__MZ_PLATFORM__: JSON.stringify(platform),
		__MZ_TIMEOUT__: String(EDGE_TIMEOUT_MS),
		__MZ_AGENTS__: JSON.stringify(markdownAgentTokens()),
	};
	return Object.entries(values).reduce((code, [name, value]) => code.replace(name, value), CORE.trim());
}

/** The shared core alone, for tests and for platforms written by hand. */
export function edgeCoreJs(platform: EdgePlatform, api: string): string {
	return `${eventBuilderJs()}\n\n${core(platform, api)}`;
}

const HTML_REWRITER_GLUE = `
function mzRewrite(response, plan) {
  let inMain = false;
  let rewriter = new HTMLRewriter();
  if (plan.dropTitle) rewriter = rewriter.on("head > title", { element(e) { e.remove(); } });
  if (plan.dropDesc) rewriter = rewriter.on('head > meta[name="description"]', { element(e) { e.remove(); } });
  if (plan.head) rewriter = rewriter.on("head", { element(e) { e.append(plan.head, { html: true }); } });
  if (plan.body) {
    rewriter = rewriter
      .on("main", { element(e) { if (!inMain) { inMain = true; e.append(plan.body, { html: true }); } } })
      .on("body", { element(e) {
        if (typeof e.onEndTag === "function") e.onEndTag((end) => { if (!inMain) end.before(plan.body, { html: true }); });
      } });
  }
  return rewriter.transform(response);
}`;

export function cloudflareInterceptor({ api }: InterceptorOptions): string {
	return `// Mentazia Edge ${EDGE_VERSION} for Cloudflare Workers: AI version of your pages, JSON-LD, llms.txt, robots.txt,
// redirects and AI crawler collection, in one Worker. If Mentazia is slow or down, your site serves its normal page.
// 1. Workers & Pages → Create → Worker → paste this file → Deploy.
// 2. Worker → Settings → Variables and Secrets → add the secret ${EDGE_TOKEN_ENV} (your site token).
// 3. Worker → Settings → Domains & Routes → add the routes example.com/* and www.example.com/*.
${edgeCoreJs("cloudflare", api)}
${HTML_REWRITER_GLUE.trim()}

export default {
  async fetch(request, env, ctx) {
    ctx.passThroughOnException();
    const io = {
      token: env.${EDGE_TOKEN_ENV},
      fetch: (url, init) => fetch(url, init),
      pass: () => fetch(request),
      fetchOrigin: () => fetch(mzUnconditional(request)),
      waitUntil: (promise) => ctx.waitUntil(promise),
      rewrite: mzRewrite,
      ip: () => request.headers.get("cf-connecting-ip") || undefined,
    };
    try {
      return await mzHandle(request, io);
    } catch (e) {
      return fetch(request);
    }
  },
};
`;
}

export function netlifyInterceptor({ api }: InterceptorOptions): string {
	return `// netlify/edge-functions/mentazia-edge.js: Mentazia Edge ${EDGE_VERSION} for Netlify. If Mentazia is slow or down,
// your site serves its normal page (and onError: "bypass" skips this function if it ever fails).
// 1. At the root of the site: npm install --save-exact ${HTML_REWRITER_PACKAGE}@${HTML_REWRITER_VERSION} (and commit the lock
//    file): a published npm version never changes, and the base64 build carries its WebAssembly, so nothing is
//    downloaded from a third party at run time.
// 2. Site configuration → Environment variables → ${EDGE_TOKEN_ENV} (your site token), then deploy.
import { HTMLRewriter } from "${HTML_REWRITER_PACKAGE}/base64";

${edgeCoreJs("netlify", api)}
${HTML_REWRITER_GLUE.trim()}

export default async (request, context) => {
  const io = {
    token: Netlify.env.get("${EDGE_TOKEN_ENV}"),
    fetch: (url, init) => fetch(url, init),
    pass: () => context.next(),
    waitUntil: (promise) => context.waitUntil(promise),
    rewrite: mzRewrite,
    ip: () => context.ip,
  };
  return mzHandle(request, io);
};

export const config = {
  path: "/*",
  excludedPath: ${JSON.stringify(STATIC_EXCLUDES)},
  onError: "bypass",
};
`;
}

export function vercelInterceptor({ api }: InterceptorOptions): string {
	return `// proxy.js at the root of a Next.js 16 app (Next.js 15 or earlier: name it middleware.js and the function
// middleware). Mentazia Edge ${EDGE_VERSION}: AI version of your pages, llms.txt, robots.txt, redirects, the
// Markdown link header and AI crawler collection. Add ${EDGE_TOKEN_ENV} to the project's environment variables.
// JSON-LD: add the MentaziaJsonLd component (second file) to app/layout.tsx. Titles, descriptions and FAQ
// sections are not changed on Next.js: apply them in your code (Mentazia shows how).
import { NextResponse } from "next/server";

${edgeCoreJs("vercel", api)}

export async function proxy(request, event) {
  // The JSON-LD component trusts this header: it is always set here, whatever the visitor sent.
  const forwarded = new Headers(request.headers);
  forwarded.delete("x-mentazia-edge");
  forwarded.set("x-mentazia-path", mzPath(new URL(request.url).pathname));
  const io = {
    token: process.env.${EDGE_TOKEN_ENV},
    fetch: (url, init) => fetch(url, init),
    pass: () => NextResponse.next({ request: { headers: forwarded } }),
    fetchOrigin: () => fetch(request.url, { headers: { "x-mentazia-edge": "origin" } }),
    waitUntil: (promise) => event.waitUntil(promise),
    finish: (response, extra, plan) => {
      Object.keys(extra).forEach((name) => response.headers.append(name, extra[name]));
      if (plan.markdown) mzVary(response.headers);
      return { response, served: null };
    },
    ip: () => (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || undefined,
  };
  try {
    return await mzHandle(request, io);
  } catch (e) {
    return NextResponse.next({ request: { headers: forwarded } });
  }
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
`;
}

export function vercelJsonLdComponent({ api }: InterceptorOptions): string {
	return `// app/mentazia-jsonld.js: put <MentaziaJsonLd /> inside <body> in app/layout.tsx. It adds the JSON-LD Mentazia
// validated for the current page (cached 60 s, ${EDGE_TIMEOUT_MS} ms at most, nothing at all if Mentazia does not answer).
import { createElement, Fragment } from "react";
import { headers } from "next/headers";

const MENTAZIA_API = ${JSON.stringify(api)};

async function mentaziaManifest() {
  const token = process.env.${EDGE_TOKEN_ENV};
  if (!token) return null;
  try {
    const response = await fetch(MENTAZIA_API + "/manifest", {
      headers: { authorization: "Bearer " + token },
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(${EDGE_TIMEOUT_MS}),
    });
    return response.ok ? await response.json() : null;
  } catch (e) {
    return null;
  }
}

export async function MentaziaJsonLd() {
  const path = (await headers()).get("x-mentazia-path");
  const data = path ? await mentaziaManifest() : null;
  if (!path || !data || !data.enabled) return null;
  const ld = data.ld || {};
  const blocks = [].concat(ld["*"] || [], ld[path] || []);
  const html = (block) => JSON.stringify(block).replace(/[<>\\u2028\\u2029]/g, (c) => "\\\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  return createElement(
    Fragment,
    null,
    blocks.map((block, index) =>
      createElement("script", {
        key: index,
        type: "application/ld+json",
        "data-mentazia": "ld",
        dangerouslySetInnerHTML: { __html: html(block) },
      }),
    ),
  );
}
`;
}

export function fastlyInterceptor({ api }: InterceptorOptions): string {
	const host = new URL(api).host;
	return `// Mentazia Edge ${EDGE_VERSION} for Fastly Compute (JavaScript). If Mentazia is slow or down, your site serves its
// normal page. In the service configuration:
// - backend "origin": your site; backend "mentazia": ${host}, port 443, TLS, SNI and certificate host ${host},
//   connect timeout ${EDGE_TIMEOUT_MS} ms, first byte timeout ${EDGE_TIMEOUT_MS} ms;
// - secret store "mentazia" linked to the service, with the secret ${EDGE_TOKEN_ENV} (your site token).
// HTML is rewritten as it streams, so this program asks the origin for uncompressed pages: turn on Fastly's
// compression for text/html if you want it compressed to visitors.
/// <reference types="@fastly/js-compute" />
import { SecretStore } from "fastly:secret-store";
import { HTMLRewritingStream } from "fastly:html-rewriter";

${edgeCoreJs("fastly", api)}

const MZ_ORIGIN = "origin";
let mzToken = null;

async function mzFastlyToken() {
  if (mzToken === null) {
    const entry = await new SecretStore("mentazia").get("${EDGE_TOKEN_ENV}");
    mzToken = entry ? entry.plaintext() : "";
  }
  return mzToken;
}

function mzStream(plan, hasMain) {
  let placed = false;
  let stream = new HTMLRewritingStream();
  if (plan.dropTitle) stream = stream.onElement("head > title", (e) => e.replaceWith(""));
  if (plan.dropDesc) stream = stream.onElement('head > meta[name="description"]', (e) => e.replaceWith(""));
  if (plan.head) stream = stream.onElement("head", (e) => e.append(plan.head));
  if (plan.body) {
    stream = stream.onElement(hasMain ? "main" : "body", (e) => { if (!placed) { placed = true; e.append(plan.body); } });
  }
  return stream;
}

// Fastly's rewriter has no end-tag hook: a page with a FAQ to add is read whole first to know whether it has a <main>.
function mzRewrite(response, plan) {
  const init = { status: response.status, headers: response.headers };
  if (!plan.body) return new Response(response.body.pipeThrough(mzStream(plan, false)), init);
  const { readable, writable } = new TransformStream();
  response.text()
    .then((html) => new Response(html).body.pipeThrough(mzStream(plan, /<main[s>]/i.test(html))).pipeTo(writable))
    .catch((e) => writable.abort(e));
  return new Response(readable, init);
}

async function mzFastly(event) {
  const request = event.request;
  const toOrigin = (base) => {
    const origin = new Request(base);
    origin.headers.delete("accept-encoding");
    return fetch(origin, { backend: MZ_ORIGIN });
  };
  const pass = () => toOrigin(request);
  try {
    const io = {
      token: await mzFastlyToken(),
      fetch: (url, init) => fetch(url, Object.assign({}, init, { backend: "mentazia" })),
      pass,
      fetchOrigin: () => toOrigin(mzUnconditional(request)),
      waitUntil: (promise) => (typeof event.waitUntil === "function" ? event.waitUntil(promise) : undefined),
      rewrite: mzRewrite,
      ip: () => (event.client ? event.client.address : undefined),
    };
    return await mzHandle(request, io);
  } catch (e) {
    return pass();
  }
}

addEventListener("fetch", (event) => event.respondWith(mzFastly(event)));
`;
}

// Regex syntax and slashes, escaped: "omgili/" → "omgili\\/"; "gptbot" is unchanged.
// https://regex101.com/?flavor=javascript&regex=%5B.*%2B%3F%5E%24%7B%7D()%7C%5B%5C%5D%5C%5C%2F-%5D&flags=g&testString=omgili%2F%0Agptbot
const REGEX_SYNTAX = /[.*+?^${}()|[\]\\/-]/g;

/** The Markdown agents as one PCRE alternation; `backslash` is how a backslash is written in the host syntax. */
function agentAlternation(backslash = "\\"): string {
	return markdownAgentTokens()
		.map((token) => token.replace(REGEX_SYNTAX, (char) => `${backslash}${char}`))
		.join("|");
}

function nginxAgentPattern(): string {
	return agentAlternation();
}

/** Where nginx keeps the cached Markdown and which CA bundle verifies Mentazia's certificate. */
export interface NginxSetup {
	readonly cacheDir?: string;
	/** Debian, Ubuntu, Alpine: /etc/ssl/certs/ca-certificates.crt; RHEL, Rocky, Fedora: /etc/pki/tls/certs/ca-bundle.crt. */
	readonly caFile?: string;
}

export const NGINX_CACHE_DIR = "/var/cache/nginx/mentazia";
export const NGINX_CA_FILE = "/etc/ssl/certs/ca-certificates.crt";
const NGINX_UPSTREAM = "mentazia_edge";
const NGINX_FALLBACK_CODES = "400 401 403 404 429 500 502 503 504";

/** The four pieces of the nginx setup: http { }, server { }, the lines for location / and the normal page. */
export interface NginxParts {
	readonly http: string;
	readonly server: string;
	readonly mainLocation: string;
	readonly origin: string;
}

function nginxProxy(api: URL, token: string, route: string, setup: NginxSetup): string {
	const tls =
		api.protocol === "https:"
			? `
    proxy_ssl_server_name on;
    proxy_ssl_name ${api.hostname};
    proxy_ssl_verify on;
    proxy_ssl_verify_depth 3;
    proxy_ssl_trusted_certificate ${setup.caFile ?? NGINX_CA_FILE};
    proxy_ssl_session_reuse on;`
			: "";
	return `    set $mentazia_route ${api.pathname}/${route};
    proxy_pass ${api.protocol}//${NGINX_UPSTREAM}$mentazia_route;
    proxy_http_version 1.1;
    proxy_pass_request_headers off;
    proxy_pass_request_body off;
    proxy_set_header Host ${api.host};
    proxy_set_header Connection "";
    proxy_set_header Authorization "Bearer ${token}";
    proxy_set_header X-Mentazia-Path $request_uri;
    proxy_set_header Accept "text/markdown, text/plain";
    proxy_set_header User-Agent "MentaziaEdge-nginx/${EDGE_VERSION}";${tls}
    proxy_connect_timeout ${EDGE_TIMEOUT_MS}ms;
    proxy_send_timeout ${EDGE_TIMEOUT_MS}ms;
    proxy_read_timeout ${EDGE_TIMEOUT_MS}ms;
    proxy_next_upstream off;
    proxy_cache ${NGINX_UPSTREAM};
    proxy_cache_key "$host $mentazia_route $uri";
    proxy_cache_valid 200 5m;
    proxy_cache_valid 404 1m;
    proxy_ignore_headers Cache-Control Expires Set-Cookie Vary;
    proxy_cache_lock on;
    proxy_cache_lock_timeout ${EDGE_TIMEOUT_MS}ms;
    proxy_cache_use_stale error timeout updating http_429 http_500 http_502 http_503 http_504;
    proxy_cache_background_update on;
    proxy_hide_header X-Robots-Tag;
    proxy_hide_header Set-Cookie;
    proxy_intercept_errors on;
    error_page ${NGINX_FALLBACK_CODES} = @mentazia_origin;`;
}

export function nginxParts({ api, token }: InterceptorOptions, setup: NginxSetup = {}): NginxParts {
	const url = new URL(api);
	const port = url.port || (url.protocol === "https:" ? "443" : "80");
	const proxy = (route: string) => nginxProxy(url, token, route, setup);
	const http = `proxy_cache_path ${setup.cacheDir ?? NGINX_CACHE_DIR} levels=1:2 keys_zone=${NGINX_UPSTREAM}:1m max_size=50m inactive=1h use_temp_path=off;
upstream ${NGINX_UPSTREAM} {
    server ${url.hostname}:${port};
    keepalive 4;
}
map $http_user_agent $mentazia_agent {
    default 0;
    "~*(${nginxAgentPattern()})" 1;
}
map $http_accept $mentazia_accept {
    default 0;
    "~*(^|,)\\s*text/markdown(?!\\s*;\\s*q=0(\\.0*)?\\s*(,|$))" 1;
}
map "$request_method:$mentazia_agent$mentazia_accept" $mentazia_markdown {
    default 0;
    "~^(GET|HEAD):.*1" 1;
}
# $mentazia_done is set once the normal page was chosen and nginx keeps it when that page moves on to another
# address (index.html, index.php…): Mentazia is asked once per request, never again on the way back.
map "$mentazia_markdown$mentazia_done" $mentazia_go {
    volatile;
    default 0;
    1 1;
}`;
	const server = `location = /llms.txt {
${proxy("llms.txt")}
}

location ~ \\.md$ {
${proxy("page")}
}

location @mentazia_markdown {
    recursive_error_pages on;
${proxy("page")}
    add_header Vary "Accept, User-Agent" always;
}`;
	const mainLocation = `recursive_error_pages on;
uninitialized_variable_warn off;
error_page 418 = @mentazia_markdown;
if ($mentazia_go) { return 418; }
add_header Vary "Accept, User-Agent";`;
	const origin = `location @mentazia_origin {
    set $mentazia_done 1;
    add_header Vary "Accept, User-Agent";
    try_files $uri $uri/ =404;
}`;
	return { http, server, mainLocation, origin };
}

function indent(text: string, prefix: string): string {
	return text
		.split("\n")
		.map((line) => (line ? `${prefix}${line}` : line))
		.join("\n");
}

export function nginxInterceptor(options: InterceptorOptions, setup: NginxSetup = {}): string {
	const parts = nginxParts(options, setup);
	return `# Mentazia Edge ${EDGE_VERSION} for nginx: AI agents (and anyone asking for text/markdown) get the approved Markdown
# version of a page; /<page>.md and /llms.txt come from Mentazia. If Mentazia is slow (over ${EDGE_TIMEOUT_MS} ms), down or has
# no AI version for a page, nginx serves the normal page. Answers are cached 5 minutes (and kept if Mentazia goes
# down); no visitor header or cookie is sent to Mentazia, only the page address. Keep this file private: it holds
# your site token. Check with nginx -t, then reload.

# 1. In the http { } block. Create the cache folder (mkdir -p ${setup.cacheDir ?? NGINX_CACHE_DIR}, owned by nginx's user).
#    Mentazia's certificate is checked against ${setup.caFile ?? NGINX_CA_FILE} (Debian, Ubuntu, Alpine);
#    on RHEL, Rocky or Fedora use /etc/pki/tls/certs/ca-bundle.crt in each proxy_ssl_trusted_certificate line.
${parts.http}

# 2. In your server { } block, next to your other locations:
${parts.server}

# 3. At the top of your main location (location / { … }), keeping what it already does:
${indent(parts.mainLocation, "#     ")}

# 4. The normal page, used whenever Mentazia has nothing to serve: put here what your location / does.
#    Static site: keep try_files as below (single-page app: try_files $uri $uri/ /index.html;).
#    Application behind nginx: replace try_files with the same proxy_pass (or fastcgi_pass and its params) as location /,
#    for example proxy_pass http://127.0.0.1:3000; with its proxy_set_header lines.
${parts.origin}
`;
}

export function syncScript({ api, token }: InterceptorOptions): string {
	return `#!/bin/sh
# mentazia-edge-sync.sh: copies the approved Markdown pages and llms.txt next to your site, for Apache or Caddy.
# Run it every 15 minutes (crontab: */15 * * * * /path/mentazia-edge-sync.sh /var/www/html).
# Nothing is fetched while visitors browse: if Mentazia is unreachable, the last copy stays in place.
set -eu
ROOT="\${1:?usage: mentazia-edge-sync.sh /path/to/document/root}"
API="${api}"
TOKEN="\${${EDGE_TOKEN_ENV}:-${token}}"
DEST="$ROOT/${STATIC_DIR}"
umask 077
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
# The token goes to curl in a file, never on its command line (which any user can read with ps).
printf 'Authorization: Bearer %s\\n' "$TOKEN" > "$TMP/auth"
AUTH="@$TMP/auth"
umask 022
curl -fsS --max-time 30 -H "$AUTH" "$API/files.txt" -o "$TMP/list" || exit 0
mkdir -p "$TMP/site/md"
TAB="$(printf '\\t')"
while IFS="$TAB" read -r kind file path; do
  case "$file" in ''|/*|*..*) continue ;; esac
  case "$kind" in
    md)
      mkdir -p "$(dirname "$TMP/site/md/$file")"
      curl -fsS --max-time 30 -H "$AUTH" --get --data-urlencode "path=$path" "$API/page" -o "$TMP/site/md/$file" || exit 0 ;;
    llms)
      curl -fsS --max-time 30 -H "$AUTH" "$API/llms.txt" -o "$TMP/site/llms.txt" || exit 0 ;;
  esac
done < "$TMP/list"
rm -rf "$DEST.old"
if [ -d "$DEST" ]; then mv "$DEST" "$DEST.old"; fi
chmod -R a+rX "$TMP/site"
mv "$TMP/site" "$DEST"
rm -rf "$DEST.old"
NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
curl -fsS --max-time 10 -X POST -H "$AUTH" -H "Content-Type: application/json" \\
  -d "{\\"heartbeat\\":{\\"version\\":\\"${EDGE_VERSION}\\",\\"platform\\":\\"static\\",\\"syncedAt\\":\\"$NOW\\"}}" \\
  "$API/events" >/dev/null || true
`;
}

export function apacheInterceptor(_options: InterceptorOptions): string {
	return `# Mentazia Edge ${EDGE_VERSION} for Apache (.htaccess at the document root, or inside <VirtualHost> with a leading "/"
# in each RewriteRule pattern). Needs mod_rewrite, mod_setenvif and mod_headers, and the sync script, which copies
# the approved Markdown into ${STATIC_DIR}/: nothing is fetched while visitors browse, so Mentazia being down never
# slows the site. AI agents and anyone asking for text/markdown get the Markdown; everyone can read /<page>.md.
<IfModule mod_setenvif.c>
SetEnvIfNoCase User-Agent "(${nginxAgentPattern()})" MENTAZIA_MD=1
SetEnvIfNoCase Accept "text/markdown" MENTAZIA_MD=1
</IfModule>
<IfModule mod_rewrite.c>
RewriteEngine On
RewriteCond %{DOCUMENT_ROOT}/${STATIC_DIR}/llms.txt -f
RewriteRule ^llms\\.txt$ ${STATIC_DIR}/llms.txt [L]
RewriteCond %{DOCUMENT_ROOT}/${STATIC_DIR}/md/$1 -f
RewriteRule ^(.+\\.md)$ ${STATIC_DIR}/md/$1 [L,T=text/markdown]
RewriteCond %{ENV:MENTAZIA_MD} =1
RewriteCond %{DOCUMENT_ROOT}/${STATIC_DIR}/md/index.md -f
RewriteRule ^$ ${STATIC_DIR}/md/index.md [L,T=text/markdown]
RewriteCond %{ENV:MENTAZIA_MD} =1
RewriteCond %{DOCUMENT_ROOT}/${STATIC_DIR}/md/$1.md -f
RewriteRule ^(.+?)/?$ ${STATIC_DIR}/md/$1.md [L,T=text/markdown]
</IfModule>
<IfModule mod_headers.c>
Header merge Vary "Accept, User-Agent"
</IfModule>
`;
}

export function caddyInterceptor(_options: InterceptorOptions): string {
	const agents = agentAlternation("\\\\");
	return `# Mentazia Edge ${EDGE_VERSION} for Caddy: inside your site block. Uses the Markdown the sync script copies into
# ${STATIC_DIR}/ (nothing is fetched while visitors browse). AI agents and anyone asking for text/markdown get the
# Markdown; everyone can read /<page>.md and /llms.txt. These files are served by Caddy itself, so this works in front
# of reverse_proxy too: set root to the folder the sync script writes to (root * /var/www/html).
map {path} {mentazia_page} {
	~^(.*[^/])/+$ \${1}
	default {path}
}

@mentazia_llms {
	path /llms.txt
	file /${STATIC_DIR}/llms.txt
}
handle @mentazia_llms {
	rewrite * /${STATIC_DIR}/llms.txt
	header Content-Type "text/plain; charset=utf-8"
	file_server
}

@mentazia_md_file {
	path *.md
	file /${STATIC_DIR}/md{path}
}
handle @mentazia_md_file {
	rewrite * /${STATIC_DIR}/md{path}
	header Content-Type "text/markdown; charset=utf-8"
	file_server
}

@mentazia_md {
	method GET HEAD
	expression \`{header.User-Agent}.matches("(?i)(${agents})") || {header.Accept}.contains("text/markdown")\`
	file {
		try_files /${STATIC_DIR}/md{mentazia_page}.md /${STATIC_DIR}/md{path}index.md
	}
}
handle @mentazia_md {
	rewrite * {file_match.relative}
	header Content-Type "text/markdown; charset=utf-8"
	header Vary "Accept, User-Agent"
	file_server
}
`;
}

export interface InterceptorFile {
	readonly name: string;
	readonly language: "javascript" | "nginx" | "apache" | "caddy" | "shell" | "json";
	readonly content: string;
}

/** The files to paste for a platform, in order. */
export function interceptorFiles(platform: EdgePlatform, options: InterceptorOptions): InterceptorFile[] {
	const files: Record<EdgePlatform, () => InterceptorFile[]> = {
		cloudflare: () => [{ name: "worker.js", language: "javascript", content: cloudflareInterceptor(options) }],
		netlify: () => [
			{ name: "netlify/edge-functions/mentazia-edge.js", language: "javascript", content: netlifyInterceptor(options) },
		],
		vercel: () => [
			{ name: "proxy.js", language: "javascript", content: vercelInterceptor(options) },
			{ name: "app/mentazia-jsonld.js", language: "javascript", content: vercelJsonLdComponent(options) },
		],
		fastly: () => [{ name: "src/index.js", language: "javascript", content: fastlyInterceptor(options) }],
		nginx: () => [{ name: "mentazia-edge.conf", language: "nginx", content: nginxInterceptor(options) }],
		caddy: () => [
			{ name: "Caddyfile", language: "caddy", content: caddyInterceptor(options) },
			{ name: "mentazia-edge-sync.sh", language: "shell", content: syncScript(options) },
		],
		apache: () => [
			{ name: ".htaccess", language: "apache", content: apacheInterceptor(options) },
			{ name: "mentazia-edge-sync.sh", language: "shell", content: syncScript(options) },
		],
	};
	return files[platform]();
}
