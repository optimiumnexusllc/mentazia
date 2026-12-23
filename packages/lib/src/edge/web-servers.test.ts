/**
 * The nginx and Caddy setups and the sync script, run for real against a fake Mentazia on this machine. Skipped
 * where nginx, Caddy, curl or openssl are not installed.
 */

import { type ChildProcess, execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { caddyInterceptor, EDGE_TIMEOUT_MS, nginxParts, syncScript } from "./interceptors";

const TOKEN_CHARS = 43;
const TOKEN = `mze_${"B".repeat(TOKEN_CHARS)}`;
const GPTBOT = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.3; +https://openai.com/gptbot";
const BROWSER = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/141 Safari/537.36";
const MARKDOWN = "# Accueil\n\nVersion IA validée.\n";
const ABOUT_MARKDOWN = "# À propos\n";
const LLMS = "# Acme llms\n";
const SLOW_MS = 2_000;
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const HTTP_ERROR = 500;
const START_TRIES = 50;
const START_WAIT_MS = 100;
const READABLE_DIR = 0o755;
const EXECUTABLE = 0o755;
const SLOW_SHARE = 2;
const OPEN_BUDGET = 3;
// The page a request to fake Mentazia is about: "/about.md" → "/about", "/index.md" → "/index" (then "/").
// https://regex101.com/?flavor=javascript&regex=%5C.md%24&flags=&testString=%2Fabout.md
const MD_SUFFIX = /\.md$/;
// The home page's Markdown address once ".md" is gone: matches "/index"; rejects "/index/a".
// https://regex101.com/?flavor=javascript&regex=%5E%5C%2Findex%24&flags=&testString=%2Findex
const INDEX_PAGE = /^\/index$/;

function installed(command: string): boolean {
	return spawnSync("sh", ["-c", `command -v ${command}`]).status === 0;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort(): Promise<number> {
	const server = createNetServer();
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	await new Promise((resolve) => server.close(resolve));
	return typeof address === "object" && address ? address.port : 0;
}

/**
 * nginx resolves "localhost" to every address /etc/hosts gives it and tries ::1 first on some hosts (GitHub's
 * runners), so the fake Mentazia answers on both loopbacks when the host has IPv6.
 */
async function listenOnLoopback(server: Server, port: number): Promise<void> {
	try {
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen({ port, host: "::", ipv6Only: false }, () => {
				server.off("error", reject);
				resolve();
			});
		});
	} catch {
		await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
	}
}

async function waitForPort(port: number, tries = START_TRIES): Promise<void> {
	const ok = await fetch(`http://127.0.0.1:${port}/`).then(
		() => true,
		() => false,
	);
	if (ok) return;
	if (tries <= 1) throw new Error(`nothing listens on ${port}`);
	await delay(START_WAIT_MS);
	return waitForPort(port, tries - 1);
}

/** One after the other: the cache must see each request before the next. */
function inTurn<T>(items: readonly T[], run: (item: T) => Promise<void>): Promise<void> {
	return items.reduce((previous, item) => previous.then(() => run(item)), Promise.resolve());
}

function write(path: string, content: string): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, content);
}

interface Hit {
	readonly route: string;
	readonly path: string;
	readonly headers: IncomingMessage["headers"];
}

type Answer = readonly [status: number, body: string, type: string];

const MD_TYPE = "text/markdown; charset=utf-8";
const JSON_TYPE = "application/json";
const BY_ROUTE: Readonly<Record<string, Answer>> = {
	"llms.txt": [HTTP_OK, LLMS, "text/plain; charset=utf-8"],
	"files.txt": [HTTP_OK, "md\tindex.md\t/\nmd\tabout.md\t/about\nllms\tllms.txt\t/llms.txt\n", "text/plain"],
	events: [HTTP_OK, "{}", JSON_TYPE],
};
const BY_PAGE: Readonly<Record<string, Answer>> = {
	"/": [HTTP_OK, MARKDOWN, MD_TYPE],
	"/about": [HTTP_OK, ABOUT_MARKDOWN, MD_TYPE],
	"/down": [HTTP_ERROR, "{}", JSON_TYPE],
};
const NOT_FOUND: Answer = [HTTP_NOT_FOUND, '{"error":"not_found"}', JSON_TYPE];

function pageAsked(request: IncomingMessage, url: URL): string {
	const raw = url.searchParams.get("path") ?? String(request.headers["x-mentazia-path"] ?? "");
	return new URL(raw || "/", "https://x.invalid").pathname.replace(MD_SUFFIX, "").replace(INDEX_PAGE, "/");
}

/** What Mentazia would answer, keyed by the page asked for: slow, failing and unknown pages included. */
function mentaziaHandler(hits: Hit[]) {
	return (request: IncomingMessage, response: ServerResponse) => {
		const url = new URL(request.url ?? "/", "https://mentazia.invalid");
		const route = url.pathname.split("/").pop() ?? "";
		const path = pageAsked(request, url);
		hits.push({ route, path, headers: request.headers });
		const send = ([status, body, type]: Answer) => {
			response.writeHead(status, {
				"content-type": type,
				"cache-control": "private, max-age=300",
				"x-robots-tag": "noindex",
			});
			response.end(body);
		};
		if (path === "/slow" && route === "page") {
			setTimeout(() => send(BY_PAGE["/"] ?? NOT_FOUND), SLOW_MS);
			return;
		}
		send(BY_ROUTE[route] ?? BY_PAGE[path] ?? NOT_FOUND);
	};
}

function selfSigned(dir: string, name: string): { cert: string; key: string } {
	const cert = join(dir, `${name}.crt`);
	const key = join(dir, `${name}.key`);
	execFileSync(
		"openssl",
		["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1"].concat([
			"-subj",
			"/CN=localhost",
			"-addext",
			"subjectAltName=DNS:localhost",
		]),
		{ stdio: "pipe" },
	);
	return { cert, key };
}

function sitePages(root: string): void {
	write(join(root, "index.html"), "<h1>Accueil normal</h1>\n");
	["slow", "down", "missing", "autre"].forEach((page) => {
		write(join(root, page, "index.html"), `<h1>Page normale ${page}</h1>\n`);
	});
	write(join(root, "notes.md"), "# Notes du site\n");
}

function nginxConf(dir: string, port: number, api: string, caFile: string): string {
	const parts = nginxParts({ api, token: TOKEN }, { cacheDir: join(dir, "cache"), caFile });
	const temp = ["client_body", "proxy", "fastcgi", "uwsgi", "scgi"]
		.map((name) => `${name}_temp_path ${join(dir, "tmp", name)};`)
		.join("\n");
	const user = process.getuid?.() === 0 ? "user root;" : "";
	return `${user}
worker_processes 1;
pid ${join(dir, "nginx.pid")};
error_log ${join(dir, "error.log")} warn;
events { worker_connections 64; }
http {
access_log off;
${temp}
types { text/html html; text/markdown md; }
${parts.http}
server {
listen 127.0.0.1:${port};
root ${join(dir, "site")};
index index.html;
${parts.server}
location / {
${parts.mainLocation}
try_files $uri $uri/ =404;
}
${parts.origin}
}
}
`;
}

interface Nginx {
	readonly port: number;
	readonly stop: () => void;
}

async function startNginx(dir: string, api: string, caFile: string): Promise<Nginx> {
	const port = await freePort();
	mkdirSync(join(dir, "tmp"), { recursive: true });
	sitePages(join(dir, "site"));
	const conf = join(dir, "nginx.conf");
	writeFileSync(conf, nginxConf(dir, port, api, caFile));
	const check = spawnSync("nginx", ["-t", "-p", dir, "-c", conf], { encoding: "utf8" });
	if (check.status !== 0) throw new Error(check.stderr);
	const started = spawnSync("nginx", ["-p", dir, "-c", conf], { encoding: "utf8" });
	if (started.status !== 0) throw new Error(started.stderr);
	await waitForPort(port);
	return { port, stop: () => spawnSync("nginx", ["-p", dir, "-c", conf, "-s", "stop"]) };
}

async function get(port: number, path: string, headers: Record<string, string> = {}) {
	const started = Date.now();
	const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers, redirect: "manual" });
	const text = await response.text();
	return { status: response.status, headers: response.headers, text, ms: Date.now() - started };
}

const canRunNginx = installed("nginx") && installed("openssl");

describe.skipIf(!canRunNginx)("nginx, for real", () => {
	const dir = mkdtempSync(join(tmpdir(), "mentazia-nginx-"));
	const hits: Hit[] = [];
	let mentazia: Server;
	let api = "";
	let trusted: Nginx;
	let untrusted: Nginx;

	beforeAll(async () => {
		chmodSync(dir, READABLE_DIR);
		const tls = selfSigned(dir, "mentazia");
		const stranger = selfSigned(dir, "stranger");
		mentazia = createHttpsServer({ cert: readFileSync(tls.cert), key: readFileSync(tls.key) }, mentaziaHandler(hits));
		const port = await freePort();
		await listenOnLoopback(mentazia, port);
		api = `https://localhost:${port}/api/edge/v1`;
		trusted = await startNginx(join(dir, "trusted"), api, tls.cert);
		untrusted = await startNginx(join(dir, "untrusted"), api, stranger.cert);
	});

	afterAll(() => {
		trusted?.stop();
		untrusted?.stop();
		mentazia?.closeAllConnections();
		mentazia?.close();
		rmSync(dir, { recursive: true, force: true });
	});

	it("serves the approved Markdown to AI crawlers, sending Mentazia the token and nothing of the visitor", async () => {
		const page = await get(trusted.port, "/", {
			"user-agent": GPTBOT,
			cookie: "session=visitor-secret",
			authorization: "Basic dmlzaXRvcg==",
		});
		expect(page.status).toBe(HTTP_OK);
		expect(page.text).toBe(MARKDOWN);
		expect(page.headers.get("content-type")).toContain("text/markdown");
		expect(page.headers.get("vary")).toContain("User-Agent");
		expect(page.headers.get("x-robots-tag")).toBeNull();
		const hit = hits.find((entry) => entry.path === "/");
		expect(hit?.headers.authorization).toBe(`Bearer ${TOKEN}`);
		expect(hit?.headers.cookie).toBeUndefined();
		expect(hit?.headers["user-agent"]).not.toContain("GPTBot");
		expect(hit?.headers["x-mentazia-path"]).toBe("/");
		expect(hit?.headers.host).toBe(new URL(api).host);
	});

	it("gives people the normal page without asking Mentazia", async () => {
		const before = hits.length;
		const page = await get(trusted.port, "/", { "user-agent": BROWSER });
		expect(page.text).toBe("<h1>Accueil normal</h1>\n");
		expect(hits.length).toBe(before);
	});

	it("caches Mentazia's answers, so repeated crawls do not reach Mentazia", async () => {
		const count = () => hits.filter((entry) => entry.path === "/" && entry.route === "page").length;
		await get(trusted.port, "/", { "user-agent": GPTBOT });
		const before = count();
		const again = await get(trusted.port, "/?utm_source=x", { "user-agent": GPTBOT });
		expect(again.text).toBe(MARKDOWN);
		expect(count()).toBe(before);
	});

	it("fails open: slow, failing or unknown pages get the normal page, every time", async () => {
		const slow = await get(trusted.port, "/slow/", { "user-agent": GPTBOT });
		expect(slow.status).toBe(HTTP_OK);
		expect(slow.text).toBe("<h1>Page normale slow</h1>\n");
		expect(slow.ms).toBeLessThan(SLOW_MS / SLOW_SHARE);
		await inTurn(["/down/", "/missing/", "/missing/"], async (path) => {
			const page = await get(trusted.port, path, { "user-agent": GPTBOT });
			expect(page.status, path).toBe(HTTP_OK);
			expect(page.text, path).toContain("Page normale");
		});
	});

	it("serves /<page>.md and /llms.txt from Mentazia, and the site's own .md files otherwise", async () => {
		expect((await get(trusted.port, "/index.md")).text).toBe(MARKDOWN);
		expect((await get(trusted.port, "/llms.txt")).text).toBe(LLMS);
		const own = await get(trusted.port, "/notes.md");
		expect(own.status).toBe(HTTP_OK);
		expect(own.text).toBe("# Notes du site\n");
	});

	it("never sends the token to a server whose certificate it cannot verify", async () => {
		const before = hits.length;
		const page = await get(untrusted.port, "/autre/", { "user-agent": GPTBOT });
		expect(page.status).toBe(HTTP_OK);
		expect(page.text).toBe("<h1>Page normale autre</h1>\n");
		expect(hits.length).toBe(before);
	});

	it("still serves the site when Mentazia is gone", async () => {
		mentazia.closeAllConnections();
		await new Promise((resolve) => mentazia.close(resolve));
		const page = await get(trusted.port, "/autre/", { "user-agent": GPTBOT });
		expect(page.status).toBe(HTTP_OK);
		expect(page.text).toBe("<h1>Page normale autre</h1>\n");
		expect(page.ms).toBeLessThan(EDGE_TIMEOUT_MS * OPEN_BUDGET);
		expect((await get(trusted.port, "/", { "user-agent": GPTBOT })).text).toBe(MARKDOWN);
	});
});

const canRunCaddy = installed("caddy") && installed("curl");

describe.skipIf(!canRunCaddy)("the sync script and Caddy, for real", () => {
	const dir = mkdtempSync(join(tmpdir(), "mentazia-caddy-"));
	const hits: Hit[] = [];
	const site = join(dir, "site");
	let mentazia: Server;
	let app: Server;
	let caddy: ChildProcess;
	let staticPort = 0;
	let proxiedPort = 0;
	let curlLog = "";
	let caddyLog = "";

	beforeAll(async () => {
		mentazia = createHttpServer(mentaziaHandler(hits));
		const port = await freePort();
		await new Promise<void>((resolve) => mentazia.listen(port, "127.0.0.1", resolve));
		sitePages(site);
		write(join(site, "about", "index.html"), "<h1>À propos normal</h1>\n");

		const bin = join(dir, "bin");
		curlLog = join(dir, "curl.log");
		const realCurl = execFileSync("sh", ["-c", "command -v curl"], { encoding: "utf8" }).trim();
		write(join(bin, "curl"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${curlLog}"\nexec "${realCurl}" "$@"\n`);
		chmodSync(join(bin, "curl"), EXECUTABLE);
		const script = join(dir, "mentazia-edge-sync.sh");
		writeFileSync(script, syncScript({ api: `http://127.0.0.1:${port}/api/edge/v1`, token: TOKEN }));
		// Asynchronous: fake Mentazia answers from this same process.
		await promisify(execFile)("sh", [script, site], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });

		app = createHttpServer((_request, response) => {
			response.writeHead(HTTP_OK, { "content-type": "text/html" });
			response.end("<h1>Application</h1>");
		});
		const appPort = await freePort();
		await new Promise<void>((resolve) => app.listen(appPort, "127.0.0.1", resolve));
		staticPort = await freePort();
		proxiedPort = await freePort();
		const snippet = join(dir, "mentazia.caddy");
		writeFileSync(snippet, caddyInterceptor({ api: "https://unused.invalid", token: TOKEN }));
		const caddyfile = join(dir, "Caddyfile");
		writeFileSync(
			caddyfile,
			`{
	admin off
	auto_https off
}
:${staticPort} {
	root * ${site}
	import ${snippet}
	file_server
}
:${proxiedPort} {
	root * ${site}
	import ${snippet}
	reverse_proxy 127.0.0.1:${appPort}
}
`,
		);
		const env = { ...process.env, HOME: dir, XDG_DATA_HOME: dir, XDG_CONFIG_HOME: dir };
		caddy = spawn("caddy", ["run", "--config", caddyfile, "--adapter", "caddyfile"], {
			env,
			stdio: ["ignore", "ignore", "pipe"],
		});
		caddy.stderr?.on("data", (chunk: Buffer) => {
			caddyLog += chunk.toString();
		});
		await Promise.all([waitForPort(staticPort), waitForPort(proxiedPort)]).catch((error: Error) => {
			throw new Error(`${error.message}\n${caddyLog}`);
		});
	});

	afterAll(() => {
		caddy?.kill();
		app?.close();
		mentazia?.close();
		rmSync(dir, { recursive: true, force: true });
	});

	it("copies the approved pages with the token in a file, never on curl's command line", () => {
		expect(readFileSync(join(site, ".mentazia", "md", "index.md"), "utf8")).toBe(MARKDOWN);
		expect(readFileSync(join(site, ".mentazia", "md", "about.md"), "utf8")).toBe(ABOUT_MARKDOWN);
		expect(readFileSync(join(site, ".mentazia", "llms.txt"), "utf8")).toBe(LLMS);
		expect(
			hits.filter((hit) => hit.route === "page").every((hit) => hit.headers.authorization === `Bearer ${TOKEN}`),
		).toBe(true);
		const commandLines = readFileSync(curlLog, "utf8");
		expect(commandLines).toContain("files.txt");
		expect(commandLines).not.toContain(TOKEN);
	});

	it.each([
		["a static site", () => staticPort],
		["an application behind reverse_proxy", () => proxiedPort],
	])("serves the Markdown with or without a trailing slash, and llms.txt, for %s", async (_name, port) => {
		await inTurn(["/about", "/about/", "/about.md"], async (path) => {
			const page = await get(port(), path, { "user-agent": GPTBOT });
			expect(page.text, path).toBe(ABOUT_MARKDOWN);
			expect(page.headers.get("content-type"), path).toContain("text/markdown");
		});
		expect((await get(port(), "/", { "user-agent": GPTBOT })).text).toBe(MARKDOWN);
		const llms = await get(port(), "/llms.txt");
		expect(llms.text).toBe(LLMS);
		expect(llms.headers.get("content-type")).toContain("text/plain");
		expect((await get(port(), "/about/", { "user-agent": BROWSER })).text).not.toBe(ABOUT_MARKDOWN);
	});
});
