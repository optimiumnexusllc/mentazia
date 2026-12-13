import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import {
	apacheInterceptor,
	caddyInterceptor,
	cloudflareInterceptor,
	EDGE_TIMEOUT_MS,
	EDGE_VERSION,
	fastlyInterceptor,
	HTML_REWRITER_PACKAGE,
	HTML_REWRITER_VERSION,
	interceptorFiles,
	netlifyInterceptor,
	syncScript,
	vercelInterceptor,
	vercelJsonLdComponent,
} from "./interceptors";
import { buildManifest, type EdgeManifest } from "./manifest";

const API = "https://app.mentazia.test/api/edge/v1";
const TOKEN_CHARS = 43;
const SHA256_HEX = 64;
const HTTP_ACCEPTED = 202;
const SLOW_FACTOR = 4;
const FAST_FACTOR = 3;
const TOKEN = `mze_${"A".repeat(TOKEN_CHARS)}`;
const OPTIONS = { api: API, token: TOKEN };
const SITE = "https://www.acme.example";
const GPTBOT = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.3; +https://openai.com/gptbot";
const BROWSER = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/141 Safari/537.36";
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const HTTP_OK = 200;
const HTTP_MOVED = 301;
const HTTP_NOT_MODIFIED = 304;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HALF_LIMIT = 0.7;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const PAGE_HTML =
	'<!doctype html><html lang="fr"><head><title>Ancien</title><meta name="description" content="old"></head><body><header>Menu</header><main><h1>Acme</h1><p>Bonjour</p></main><footer>Pied</footer></body></html>';
const MARKDOWN = "# Acme\n\nBonjour\n";

/** HTMLRewriter is a Workers API: this stand-in applies the same handlers with linkedom, end tags last. */
class TestRewriter {
	private readonly handlers: [string, { element: (element: unknown) => void }][] = [];

	on(selector: string, handler: { element: (element: unknown) => void }): this {
		this.handlers.push([selector, handler]);
		return this;
	}

	transform(response: Response): Response {
		const handlers = this.handlers;
		const body = new ReadableStream<Uint8Array>({
			async start(controller) {
				const { document } = parseHTML(await response.text());
				const endTags: (() => void)[] = [];
				handlers.forEach(([selector, handler]) => {
					Array.from(document.querySelectorAll(selector)).forEach((node) => {
						const insert = (content: string) => node.insertAdjacentHTML("beforeend", content);
						handler.element({
							remove: () => node.remove(),
							append: insert,
							onEndTag: (fn: (end: { before: (content: string) => void }) => void) =>
								endTags.push(() => fn({ before: insert })),
						});
					});
				});
				endTags.forEach((run) => {
					run();
				});
				controller.enqueue(new TextEncoder().encode(document.toString()));
				controller.close();
			},
		});
		return new Response(body, { status: response.status, headers: response.headers });
	}
}

interface Worker {
	fetch: (request: Request, env: Record<string, string>, ctx: unknown) => Promise<Response>;
}

type Route = (url: URL, init: RequestInit | undefined) => Promise<Response> | Response;
type Origin = (request: Request) => Response | null;

interface Harness {
	worker: Worker;
	calls: string[];
	posted: unknown[];
	waits: Promise<unknown>[];
	run: (url: string, headers?: Record<string, string>) => Promise<Response>;
}

function manifestFor(overrides: Partial<EdgeManifest> = {}): EdgeManifest {
	const base = buildManifest({
		enabled: true,
		markdownEnabled: true,
		domain: "acme.example",
		pages: [{ path: "/", contentHash: "a".repeat(SHA256_HEX) }],
		assets: [
			{
				id: "1",
				kind: "jsonld",
				payload: { scope: "site", json: { "@context": "https://schema.org", "@type": "Organization", name: "Acme" } },
			},
			{ id: "2", kind: "meta", payload: { url: `${SITE}/`, title: "Acme & Co", description: 'Le "meilleur"' } },
			{ id: "3", kind: "faq", payload: { url: `${SITE}/`, items: [{ question: "Prix ?", answer: "10 € <b>HT</b>" }] } },
			{ id: "4", kind: "redirect", payload: { from: "/ancien", to: "/nouveau", status: HTTP_MOVED } },
			{ id: "5", kind: "llms-txt", payload: { content: "# Acme" } },
			{ id: "6", kind: "robots-rules", payload: { allow: ["GPTBot", "OAI-SearchBot"], disallow: [] } },
		],
	});
	return { ...base, ...overrides };
}

function siteOrigin(url: URL): Response {
	if (url.pathname === "/robots.txt") {
		return new Response("User-agent: *\nDisallow: /admin\n\nUser-agent: GPTBot\nAllow: /\n");
	}
	return new Response(PAGE_HTML, {
		headers: { "content-type": "text/html; charset=utf-8", vary: "Accept-Encoding" },
	});
}

/** The generated Cloudflare Worker, run in Node with a fake fetch for both the origin and Mentazia. */
function harness(mentazia: Route, manifest = manifestFor(), origin: Origin = () => null): Harness {
	const calls: string[] = [];
	const posted: unknown[] = [];
	const waits: Promise<unknown>[] = [];
	const fakeFetch = async (input: Request | string, init?: RequestInit): Promise<Response> => {
		const url = new URL(typeof input === "string" ? input : input.url);
		calls.push(`${url.origin}${url.pathname}`);
		if (url.href.startsWith(API)) {
			if (url.pathname.endsWith("/events")) {
				posted.push(JSON.parse(String(init?.body)));
				return new Response(null, { status: HTTP_ACCEPTED });
			}
			if (url.pathname.endsWith("/manifest")) return Response.json(manifest);
			return mentazia(url, init);
		}
		return origin(typeof input === "string" ? new Request(input) : input) ?? siteOrigin(url);
	};
	const source = cloudflareInterceptor(OPTIONS).replace("export default {", "return {");
	const worker = new Function("fetch", "HTMLRewriter", source)(fakeFetch, TestRewriter) as Worker;
	const ctx = {
		waitUntil: (promise: Promise<unknown>) => waits.push(promise),
		passThroughOnException: () => undefined,
	};
	const run = async (url: string, headers: Record<string, string> = {}) => {
		const response = await worker.fetch(new Request(url, { headers }), { MENTAZIA_EDGE_TOKEN: TOKEN }, ctx);
		await Promise.all(waits);
		return response;
	};
	return { worker, calls, posted, waits, run };
}

const markdownRoute: Route = (url) =>
	url.pathname.endsWith("/page")
		? new Response(MARKDOWN, { headers: { "content-type": "text/markdown" } })
		: new Response("# Acme llms", { headers: { "content-type": "text/plain" } });

describe("the Cloudflare Worker", () => {
	it("gives people the same page, enriched with validated JSON-LD, title, description and the visible FAQ", async () => {
		const { run } = harness(markdownRoute);
		const response = await run(`${SITE}/`, { "user-agent": BROWSER });
		const html = await response.text();
		expect(response.headers.get("content-type")).toContain("text/html");
		expect(html).toContain("<h1>Acme</h1><p>Bonjour</p>");
		expect(html).toContain('"@type":"Organization"');
		const { document } = parseHTML(html);
		expect(document.querySelectorAll("title")).toHaveLength(1);
		expect(document.title).toBe("Acme & Co");
		expect(html).toContain('content="Le &quot;meilleur&quot;"');
		expect(html).toContain('<link rel="alternate" type="text/markdown" href="/index.md"');
		// The FAQ is shown to visitors, escaped, inside <main>, with its markup.
		const main = document.querySelector("main")?.innerHTML ?? "";
		expect(main).toContain("10 € &lt;b&gt;HT&lt;/b&gt;");
		expect(main).toContain('"@type":"FAQPage"');
		expect(response.headers.get("vary")).toBe("Accept-Encoding, Accept, User-Agent");
		expect(response.headers.get("link")).toContain('rel="alternate"; type="text/markdown"');
		expect(response.headers.get("x-mentazia-edge")).toBe(EDGE_VERSION);
	});

	it("serves the approved Markdown to AI crawlers and to Accept: text/markdown, never to Googlebot", async () => {
		const { run } = harness(markdownRoute);
		const crawler = await run(`${SITE}/`, { "user-agent": GPTBOT });
		expect(crawler.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
		expect(await crawler.text()).toBe(MARKDOWN);
		expect(crawler.headers.get("vary")).toContain("User-Agent");
		expect(crawler.headers.get("link")).toBe(`<${SITE}/>; rel="canonical"`);
		const asked = await run(`${SITE}/`, { "user-agent": BROWSER, accept: "text/markdown, text/html;q=0.5" });
		expect(asked.headers.get("content-type")).toContain("text/markdown");
		const google = await run(`${SITE}/`, { "user-agent": GOOGLEBOT });
		expect(google.headers.get("content-type")).toContain("text/html");
		const refused = await run(`${SITE}/`, { "user-agent": BROWSER, accept: "text/markdown;q=0, text/html" });
		expect(refused.headers.get("content-type")).toContain("text/html");
	});

	it("serves /index.md to anyone, caches the Markdown by ETag, and leaves unknown .md files to the site", async () => {
		const { run, calls } = harness(markdownRoute);
		const first = await run(`${SITE}/index.md`, { "user-agent": BROWSER });
		expect(await first.text()).toBe(MARKDOWN);
		await run(`${SITE}/index.md`, { "user-agent": BROWSER });
		expect(calls.filter((call) => call.endsWith("/page"))).toHaveLength(1);
		const other = await run(`${SITE}/notes.md`, { "user-agent": BROWSER });
		expect(other.headers.get("content-type")).toContain("text/html");
	});

	it("fails open: Mentazia slower than the limit or failing means the normal page", async () => {
		const slow = harness(
			() =>
				new Promise<Response>((resolve) =>
					setTimeout(() => resolve(new Response(MARKDOWN)), EDGE_TIMEOUT_MS * SLOW_FACTOR),
				),
		);
		const started = Date.now();
		const response = await slow.run(`${SITE}/`, { "user-agent": GPTBOT });
		expect(Date.now() - started).toBeLessThan(EDGE_TIMEOUT_MS * FAST_FACTOR);
		expect(response.headers.get("content-type")).toContain("text/html");
		expect(await response.text()).toContain("<p>Bonjour</p>");
		const broken = harness(() => {
			throw new Error("down");
		});
		const page = await broken.run(`${SITE}/`, { "user-agent": GPTBOT });
		expect(page.status).toBe(HTTP_OK);
		expect(await page.text()).toContain("<p>Bonjour</p>");
	});

	it("serves the site untouched when the manifest cannot be read, is paused, or is for another domain", async () => {
		const offline = harness(markdownRoute);
		const source = cloudflareInterceptor(OPTIONS).replace("export default {", "return {");
		const origin = async (input: Request | string) => {
			const url = new URL(typeof input === "string" ? input : input.url);
			if (url.href.startsWith(API)) throw new Error("unreachable");
			return new Response(PAGE_HTML, { headers: { "content-type": "text/html" } });
		};
		const worker = new Function("fetch", "HTMLRewriter", source)(origin, TestRewriter) as Worker;
		const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined };
		const plain = await worker.fetch(
			new Request(`${SITE}/`, { headers: { "user-agent": GPTBOT } }),
			{ MENTAZIA_EDGE_TOKEN: TOKEN },
			ctx,
		);
		expect(await plain.text()).toBe(PAGE_HTML);
		expect(offline.calls).toEqual([]);

		const paused = harness(markdownRoute, manifestFor({ enabled: false }));
		expect(await (await paused.run(`${SITE}/`, { "user-agent": GPTBOT })).text()).toBe(PAGE_HTML);
		const elsewhere = harness(markdownRoute);
		expect(await (await elsewhere.run("https://rival.example/", { "user-agent": GPTBOT })).text()).toBe(PAGE_HTML);
	});

	it("redirects, serves the managed llms.txt and adds robots rules only for crawlers robots.txt does not name", async () => {
		const { run } = harness(markdownRoute);
		const moved = await run(`${SITE}/ancien/`);
		expect(moved.status).toBe(HTTP_MOVED);
		expect(moved.headers.get("location")).toBe(`${SITE}/nouveau`);
		expect(await (await run(`${SITE}/llms.txt`)).text()).toBe("# Acme llms");
		const robots = await (await run(`${SITE}/robots.txt`)).text();
		expect(robots).toContain("Disallow: /admin");
		expect(robots).toContain("User-agent: OAI-SearchBot\nAllow: /");
		expect(robots.split("User-agent: GPTBot")).toHaveLength(2);
	});

	it("reports crawler visits and Markdown served, with a heartbeat, after the response", async () => {
		const { run, posted } = harness(markdownRoute);
		await run(`${SITE}/`, { "user-agent": GPTBOT });
		await run(`${SITE}/`, { "user-agent": BROWSER });
		expect(posted).toHaveLength(1);
		const [report] = posted as {
			events: { type: string; url: string }[];
			served: { kind: string }[];
			heartbeat: { version: string; platform: string };
		}[];
		expect(report?.events[0]).toMatchObject({ type: "crawl", url: "/" });
		expect(report?.served[0]).toMatchObject({ kind: "markdown" });
		expect(report?.heartbeat).toMatchObject({ version: EDGE_VERSION, platform: "cloudflare" });
	});

	it("never redirects off the site or back to the same page, whatever the manifest says", async () => {
		const redirects = {
			"/a": ["//evil.example/x", HTTP_MOVED],
			"/b": ["/\\evil.example/x", HTTP_MOVED],
			"/c": ["https://rival.example/", HTTP_MOVED],
			"/d": ["/d/", HTTP_MOVED],
			"/e": ["/e?ref=1", HTTP_MOVED],
			"/f": ["/nouveau?ref=1", HTTP_MOVED],
		} as const;
		const { run } = harness(markdownRoute, manifestFor({ redirects }));
		for (const path of ["/a", "/b", "/c", "/d", "/e/"]) {
			const response = await run(`${SITE}${path}`, { "user-agent": BROWSER });
			expect(response.status, path).toBe(HTTP_OK);
			expect(response.headers.get("location"), path).toBeNull();
		}
		const moved = await run(`${SITE}/f`, { "user-agent": BROWSER });
		expect(moved.status).toBe(HTTP_MOVED);
		expect(moved.headers.get("location")).toBe(`${SITE}/nouveau?ref=1`);
	});

	it("keeps the site's own robots.txt rules whatever the visitor's cache holds, and never hides an error", async () => {
		const conditional: Origin = (request) => {
			if (new URL(request.url).pathname !== "/robots.txt") return null;
			if (request.headers.get("if-none-match") || request.headers.get("if-modified-since")) {
				return new Response(null, { status: HTTP_NOT_MODIFIED });
			}
			return new Response("User-agent: *\nDisallow: /admin\n");
		};
		const cached = await harness(markdownRoute, manifestFor(), conditional).run(`${SITE}/robots.txt`, {
			"if-none-match": '"v1"',
			"if-modified-since": "Mon, 01 Jan 2024 00:00:00 GMT",
		});
		expect(cached.status).toBe(HTTP_OK);
		const text = await cached.text();
		expect(text).toContain("Disallow: /admin");
		expect(text).toContain("User-agent: GPTBot\nAllow: /");

		const status =
			(code: number): Origin =>
			(request) =>
				new URL(request.url).pathname === "/robots.txt" ? new Response("private", { status: code }) : null;
		const locked = await harness(markdownRoute, manifestFor(), status(HTTP_UNAUTHORIZED)).run(`${SITE}/robots.txt`);
		expect(locked.status).toBe(HTTP_UNAUTHORIZED);
		expect(await locked.text()).toBe("private");
		const missing = await harness(markdownRoute, manifestFor(), status(HTTP_NOT_FOUND)).run(`${SITE}/robots.txt`);
		expect(missing.status).toBe(HTTP_OK);
		expect(await missing.text()).toContain("User-agent: GPTBot\nAllow: /");
	});

	it("marks the Markdown and text it serves as not to be sniffed", async () => {
		const { run } = harness(markdownRoute);
		for (const path of ["/index.md", "/llms.txt", "/robots.txt"]) {
			expect((await run(`${SITE}${path}`)).headers.get("x-content-type-options"), path).toBe("nosniff");
		}
	});

	it("gives Mentazia one time limit for the answer and its body together", async () => {
		const half = EDGE_TIMEOUT_MS * HALF_LIMIT;
		const trickle: Route = async () => {
			await delay(half);
			const body = new ReadableStream<Uint8Array>({
				async start(controller) {
					await delay(half);
					controller.enqueue(new TextEncoder().encode(MARKDOWN));
					controller.close();
				},
			});
			return new Response(body, { headers: { "content-type": "text/markdown" } });
		};
		const started = Date.now();
		const response = await harness(trickle).run(`${SITE}/`, { "user-agent": GPTBOT });
		expect(Date.now() - started).toBeLessThan(half * 2);
		expect(response.headers.get("content-type")).toContain("text/html");
	});

	it("leaves non-GET requests alone", async () => {
		const { worker, calls } = harness(markdownRoute);
		const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined };
		const response = await worker.fetch(
			new Request(`${SITE}/form`, { method: "POST", body: "x=1" }),
			{ MENTAZIA_EDGE_TOKEN: TOKEN },
			ctx,
		);
		expect(response.status).toBe(HTTP_OK);
		expect(calls).toEqual([`${SITE}/form`]);
	});
});

describe("generated interceptors", () => {
	const dir = mkdtempSync(join(tmpdir(), "mentazia-edge-"));
	const modules = {
		"cloudflare.mjs": cloudflareInterceptor(OPTIONS),
		"netlify.mjs": netlifyInterceptor(OPTIONS),
		"vercel.mjs": vercelInterceptor(OPTIONS),
		"fastly.mjs": fastlyInterceptor(OPTIONS),
		"next-jsonld.mjs": vercelJsonLdComponent(OPTIONS),
	};

	it.each(Object.entries(modules))("%s is valid JavaScript", (name, code) => {
		const path = join(dir, name);
		writeFileSync(path, code);
		expect(() => execFileSync(process.execPath, ["--check", path], { stdio: "pipe" })).not.toThrow();
	});

	it("every JavaScript interceptor fails open, bounds its wait and keeps the token out of the code", () => {
		const { "next-jsonld.mjs": component, ...interceptors } = modules;
		expect(component).toContain(`AbortSignal.timeout(${EDGE_TIMEOUT_MS})`);
		expect(component).toContain(String.raw`.replace(/[<>\u2028\u2029]/g, (c) => "\\u" + c.charCodeAt(0)`);
		Object.values(interceptors).forEach((code) => {
			expect(code).toContain(`const MZ_TIMEOUT_MS = ${EDGE_TIMEOUT_MS};`);
			expect(code).toContain("catch (e)");
			expect(code).not.toContain(TOKEN);
		});
		expect(modules["cloudflare.mjs"]).toContain("ctx.passThroughOnException()");
		expect(modules["netlify.mjs"]).toContain('onError: "bypass"');
		expect(modules["fastly.mjs"]).toContain('backend: "mentazia"');
	});

	it("Apache serves synced files only, so nothing waits on Mentazia", () => {
		const apache = apacheInterceptor(OPTIONS);
		expect(apache).toContain("RewriteCond %{DOCUMENT_ROOT}/.mentazia/md/$1.md -f");
		expect(apache).toContain('Header merge Vary "Accept, User-Agent"');
		expect(apache).not.toContain(TOKEN);
		expect(caddyInterceptor(OPTIONS)).not.toContain(TOKEN);
	});

	it("the sync script is valid shell, guards file names and keeps the last copy when Mentazia is down", () => {
		const script = syncScript(OPTIONS);
		const path = join(dir, "sync.sh");
		writeFileSync(path, script);
		expect(() => execFileSync("sh", ["-n", path], { stdio: "pipe" })).not.toThrow();
		expect(script).toContain("''|/*|*..*) continue");
		expect(script).toContain("|| exit 0");
		expect(script).toContain("--data-urlencode");
	});

	it("Netlify loads a pinned, published HTML rewriter instead of an unversioned third-party URL", () => {
		const files = interceptorFiles("netlify", OPTIONS);
		const code = files.map((file) => file.content).join("\n");
		expect(code).toContain(`from "${HTML_REWRITER_PACKAGE}/base64"`);
		expect(code).toContain(`${HTML_REWRITER_PACKAGE}@${HTML_REWRITER_VERSION}`);
		expect(code).not.toMatch(/https:\/\/ghuc\.cc|deno\.land\/x\/[a-z_]+\//);
		expect(HTML_REWRITER_VERSION).toMatch(/^\d+\.\d+\.\d+(-[a-z0-9.]+)?$/);
	});

	it("lists the files to paste for each platform", () => {
		expect(interceptorFiles("vercel", OPTIONS).map((file) => file.name)).toEqual([
			"proxy.js",
			"app/mentazia-jsonld.js",
		]);
		expect(interceptorFiles("apache", OPTIONS).map((file) => file.name)).toContain("mentazia-edge-sync.sh");
	});
});

type Next = Response & { forwarded?: Headers };
interface NextProxy {
	proxy: (request: Request, event: { waitUntil: (promise: Promise<unknown>) => void }) => Promise<Next>;
	config: { matcher: (string | { source: string; missing?: { type: string; key: string }[] })[] };
}

/** Next.js skips the proxy for a request that has a header listed in a matcher's `missing`. */
function proxyRuns(config: NextProxy["config"], request: Request): boolean {
	return config.matcher.some(
		(matcher) =>
			typeof matcher === "string" ||
			!(matcher.missing ?? []).some((rule) => rule.type === "header" && request.headers.has(rule.key)),
	);
}

describe("the Next.js proxy", () => {
	const source = vercelInterceptor(OPTIONS)
		.replace('import { NextResponse } from "next/server";', "")
		.replace("export async function proxy", "async function proxy")
		.replace("export const config", "const config");
	const nextResponse = {
		next: (init?: { request?: { headers?: Headers } }): Next =>
			Object.assign(new Response(null, { headers: { "x-middleware-next": "1" } }), {
				forwarded: init?.request?.headers,
			}),
	};
	const fakeFetch = async (input: string | Request): Promise<Response> => {
		const url = new URL(typeof input === "string" ? input : input.url);
		if (url.pathname.endsWith("/manifest")) return Response.json(manifestFor());
		return new Response(null, { status: HTTP_ACCEPTED });
	};
	const { proxy, config } = new Function("fetch", "NextResponse", "process", `${source}\nreturn { proxy, config };`)(
		fakeFetch,
		nextResponse,
		{ env: { MENTAZIA_EDGE_TOKEN: TOKEN } },
	) as NextProxy;

	it("always tells the JSON-LD component the real page, whatever path header a visitor sends", async () => {
		const forged: Record<string, string>[] = [
			{ "x-mentazia-path": "/evil" },
			{ "x-mentazia-edge": "1", "x-mentazia-path": "/evil" },
		];
		for (const headers of forged) {
			const request = new Request(`${SITE}/tarifs/`, { headers: { "user-agent": BROWSER, ...headers } });
			expect(proxyRuns(config, request)).toBe(true);
			const response = await proxy(request, { waitUntil: () => undefined });
			expect(response.forwarded?.get("x-mentazia-path")).toBe("/tarifs");
			expect(response.forwarded?.has("x-mentazia-edge")).toBe(false);
		}
	});
});

type Handler = (element: Record<string, (content: string) => void>) => void;

/** fastly:html-rewriter's stream, applied with linkedom once the page is read: same selectors, same element methods. */
class TestRewritingStream {
	private readonly handlers: [string, Handler][] = [];
	readonly writable: WritableStream<Uint8Array>;
	readonly readable: ReadableStream<Uint8Array>;

	constructor() {
		let html = "";
		const decoder = new TextDecoder();
		const handlers = this.handlers;
		const stream = new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk) {
				html += decoder.decode(chunk, { stream: true });
			},
			flush(controller) {
				const { document } = parseHTML(html);
				handlers.forEach(([selector, handler]) => {
					Array.from(document.querySelectorAll(selector)).forEach((node) => {
						handler({
							replaceWith: (content) => node.replaceWith(content),
							append: (content) => node.insertAdjacentHTML("beforeend", content),
						});
					});
				});
				controller.enqueue(new TextEncoder().encode(document.toString()));
			},
		});
		this.writable = stream.writable;
		this.readable = stream.readable;
	}

	onElement(selector: string, handler: Handler): this {
		this.handlers.push([selector, handler]);
		return this;
	}
}

describe("the Fastly Compute program", () => {
	it("adds the FAQ at the end of <body> on a page without <main>", async () => {
		const page = `<!doctype html><html><head><title>Acme</title></head><body><div><p>Bonjour</p></div></body></html>`;
		const fakeFetch = async (input: string | Request): Promise<Response> => {
			const url = new URL(typeof input === "string" ? input : input.url);
			if (url.href.startsWith(API)) {
				return url.pathname.endsWith("/manifest")
					? Response.json(manifestFor())
					: new Response(null, { status: HTTP_ACCEPTED });
			}
			return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
		};
		const secrets = class {
			get = async () => ({ plaintext: () => TOKEN });
		};
		let listener: ((event: unknown) => void) | null = null;
		const source = fastlyInterceptor(OPTIONS).replace(/^import .*$/gm, "");
		new Function("fetch", "SecretStore", "HTMLRewritingStream", "addEventListener", source)(
			fakeFetch,
			secrets,
			TestRewritingStream,
			(_type: string, handler: (event: unknown) => void) => {
				listener = handler;
			},
		);
		let answer: Promise<Response> | null = null;
		const waits: Promise<unknown>[] = [];
		(listener as ((event: unknown) => void) | null)?.({
			request: new Request(`${SITE}/`, { headers: { "user-agent": BROWSER } }),
			client: { address: "203.0.113.9" },
			waitUntil: (promise: Promise<unknown>) => waits.push(promise),
			respondWith: (promise: Promise<Response>) => {
				answer = promise;
			},
		});
		const response = await (answer as Promise<Response> | null);
		const { document } = parseHTML((await response?.text()) ?? "");
		const body = document.querySelector("body")?.innerHTML ?? "";
		expect(body).toContain("<p>Bonjour</p>");
		expect(body).toContain('data-mentazia="faq"');
		expect(body.indexOf("Bonjour")).toBeLessThan(body.indexOf("Prix ?"));
		await Promise.all(waits);
	});
});
