import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { markdownAgentTokens } from "./agents";
import {
	apacheInterceptor,
	caddyInterceptor,
	cloudflareInterceptor,
	EDGE_TIMEOUT_MS,
	EDGE_VERSION,
	fastlyInterceptor,
	interceptorFiles,
	netlifyInterceptor,
	nginxInterceptor,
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

/** The generated Cloudflare Worker, run in Node with a fake fetch for both the origin and Mentazia. */
function harness(mentazia: Route, manifest = manifestFor()): Harness {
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
		if (url.pathname === "/robots.txt")
			return new Response("User-agent: *\nDisallow: /admin\n\nUser-agent: GPTBot\nAllow: /\n");
		return new Response(PAGE_HTML, {
			headers: { "content-type": "text/html; charset=utf-8", vary: "Accept-Encoding" },
		});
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

	it("nginx proxies Markdown with the token, bounded timeouts and a fallback to the normal page", () => {
		const conf = nginxInterceptor(OPTIONS);
		expect(conf).toContain(`proxy_set_header Authorization "Bearer ${TOKEN}";`);
		expect(conf).toContain(`proxy_read_timeout ${EDGE_TIMEOUT_MS}ms;`);
		expect(conf).toContain(`proxy_connect_timeout ${EDGE_TIMEOUT_MS}ms;`);
		expect(conf).toContain("proxy_intercept_errors on;");
		expect(conf).toContain("= @mentazia_origin;");
		expect(conf).toContain("location @mentazia_origin");
		expect(conf).toContain("rewrite ^ /api/edge/v1/page? break;");
		expect(conf).toContain('add_header Vary "Accept, User-Agent"');
		expect(conf).toContain("map $http_user_agent $mentazia_agent");
		expect(conf).not.toContain("googlebot");
		markdownAgentTokens().forEach((token) => {
			expect(conf.toLowerCase()).toContain(token.replace("/", "\\/").split("-")[0]);
		});
	});

	it("Apache and Caddy serve synced files only, so nothing waits on Mentazia", () => {
		const apache = apacheInterceptor(OPTIONS);
		expect(apache).toContain("RewriteCond %{DOCUMENT_ROOT}/.mentazia/md/$1.md -f");
		expect(apache).toContain('Header merge Vary "Accept, User-Agent"');
		expect(apache).not.toContain(TOKEN);
		const caddy = caddyInterceptor(OPTIONS);
		expect(caddy).toContain("try_files /.mentazia/md{path}.md /.mentazia/md{path}index.md");
		expect(caddy).toContain('header Vary "Accept, User-Agent"');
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

	it("lists the files to paste for each platform", () => {
		expect(interceptorFiles("vercel", OPTIONS).map((file) => file.name)).toEqual([
			"proxy.js",
			"app/mentazia-jsonld.js",
		]);
		expect(interceptorFiles("apache", OPTIONS).map((file) => file.name)).toContain("mentazia-edge-sync.sh");
	});
});
