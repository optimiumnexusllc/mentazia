import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseBatch } from "./batch";
import { signatureAgents, userAgentPattern, userAgentTokens } from "./catalog";
import {
	buildCrawlEvent,
	type CollectedRequest,
	cloudflareWorkerSnippet,
	eventBuilderJs,
	logpushFilter,
	logpushJob,
	netlifySnippet,
	nextSnippet,
	nodeSnippet,
	phpSnippet,
	pythonSnippet,
} from "./collectors";

const OPTIONS = { endpoint: "https://app.mentazia.com/api/collect/v1", key: "VOTRE_CLE" };
const NOW = new Date("2026-12-10T12:00:00Z");
const TS = "2026-12-10T11:59:00.000Z";
const OK = 200;
const FORBIDDEN = 403;
const BYTES = 512;
const MS = 41.6;
const SIGNED = {
	signature: "sig1=:AAAA:",
	"signature-input": 'sig1=("@authority" "signature-agent" "content-digest");created=1;keyid="k";tag="web-bot-auth"',
	"signature-agent": '"https://chatgpt.com"',
	"content-digest": "sha-256=:x:",
	cookie: "session=secret",
};

const REQUESTS: Array<{ name: string; request: CollectedRequest; crawler: boolean }> = [
	{
		name: "a crawler, keeping only the path",
		request: {
			userAgent: "Mozilla/5.0 (compatible; OAI-SearchBot/1.4; +https://openai.com/searchbot)",
			url: "https://shop.example/produits?email=someone@example.com",
			status: FORBIDDEN,
			ip: "20.171.206.12",
			bytes: BYTES,
			ms: MS,
			challenge: true,
		},
		crawler: true,
	},
	{
		name: "a signing agent with a browser user agent, forwarding only what the signature covers",
		request: {
			userAgent: "Mozilla/5.0 Chrome/141 Safari/537.36",
			url: "/panier?step=2",
			status: OK,
			method: "GET",
			host: "shop.example",
			headers: SIGNED,
		},
		crawler: true,
	},
	{
		name: "nothing for a person",
		request: { userAgent: "Mozilla/5.0 Chrome/141", url: "/", status: OK },
		crawler: false,
	},
	{
		name: "nothing for an unknown signing agent",
		request: {
			userAgent: "Mozilla/5.0 Chrome/141",
			url: "/",
			status: OK,
			headers: { ...SIGNED, "signature-agent": '"https://unknown.example"' },
		},
		crawler: false,
	},
];

type Builder = (request: CollectedRequest) => unknown;
const snippetBuilder = new Function(`${eventBuilderJs()}\nreturn mentaziaEvent;`)() as Builder;

describe("collector events", () => {
	it.each(REQUESTS)("builds $name", ({ request, crawler }) => {
		const fixed = { ...request, id: "evt-1", ts: TS };
		const event = buildCrawlEvent(fixed);
		expect(Boolean(event)).toBe(crawler);
		expect(JSON.parse(JSON.stringify(snippetBuilder(fixed)))).toEqual(JSON.parse(JSON.stringify(event)));
		if (!event) return;
		expect(event.url).not.toContain("?");
		const batch = parseBatch({ events: [event] }, { now: NOW });
		expect(batch?.events).toHaveLength(1);
		expect(batch?.rejected).toEqual({});
	});

	it("forwards the signed request's target and covered headers, never the others", () => {
		const event = buildCrawlEvent({ ...(REQUESTS[1]?.request as CollectedRequest), ts: TS });
		expect(event?.sig).toMatchObject({
			target: "/panier?step=2",
			authority: "shop.example",
			agent: '"https://chatgpt.com"',
		});
		expect(event?.sig?.headers).toEqual({ "content-digest": "sha-256=:x:" });
		const stored = parseBatch({ events: [event] }, { now: NOW })?.events[0];
		expect(stored).toMatchObject({ type: "crawl", crawlerId: "chatgpt-agent", durationMs: null });
	});

	it("accepts an event without status from a collector that can't see the response", () => {
		const event = buildCrawlEvent({ userAgent: "GPTBot/1.4", url: "/", ts: TS });
		expect(parseBatch({ events: [event] }, { now: NOW })?.events[0]).toMatchObject({ status: 0 });
	});
});

describe("snippets", () => {
	const snippets = {
		node: nodeSnippet(OPTIONS),
		next: nextSnippet(OPTIONS),
		cloudflare: cloudflareWorkerSnippet(OPTIONS),
		netlify: netlifySnippet(OPTIONS),
		php: phpSnippet(OPTIONS),
		python: pythonSnippet(OPTIONS),
	};

	it.each(Object.entries(snippets))("%s recognizes every crawler of the catalog and the signing agents", (_, code) => {
		const pattern = userAgentPattern();
		expect(code.includes(pattern) || code.includes(pattern.replaceAll("\\/", "/"))).toBe(true);
		expect(signatureAgents().every((agent) => code.includes(agent))).toBe(true);
		expect(code).toContain(`${OPTIONS.endpoint}/events`);
	});

	it.each(["php", "python"] as const)("%s sends the fields the endpoint expects", (name) => {
		const code = snippets[name];
		expect(
			["'type'", "'crawl'", "'ua'", "'url'", "'status'", "'sig'", "'signature'", "'input'", "'agent'"].every((field) =>
				code.replaceAll('"', "'").includes(field),
			),
		).toBe(true);
	});

	it("JavaScript snippets are valid modules", () => {
		const scripts = [snippets.node, snippets.cloudflare, snippets.netlify].map((code) =>
			code
				.replace("export default ", "const handler = ")
				.replaceAll("export const ", "const ")
				.replace("module.exports", "const exportsObject"),
		);
		expect(scripts.every((code) => typeof new Function(code) === "function")).toBe(true);
	});

	it.each([
		["php", "php", ["-l"], "mentazia.php"],
		["python", "python3", ["-m", "py_compile"], "mentazia_ai.py"],
	] as const)("%s snippet compiles when the interpreter is installed", (name, binary, args, file) => {
		const dir = mkdtempSync(join(tmpdir(), "mentazia-snippet-"));
		const path = join(dir, file);
		writeFileSync(path, snippets[name]);
		try {
			execFileSync(binary, ["--version"], { stdio: "ignore" });
		} catch {
			return;
		}
		expect(() => execFileSync(binary, [...args, path], { stdio: "pipe" })).not.toThrow();
	});

	it("PHP and Python use the same crawler pattern as the server", () => {
		expect(snippets.php).toContain(`'/${userAgentPattern()}/i'`);
		expect(snippets.python).toContain(userAgentPattern().replaceAll("\\/", "/"));
	});

	it("Logpush sends the fields the log reader understands, filtered to AI traffic", () => {
		const job = JSON.parse(logpushJob(OPTIONS));
		expect(job.destination_conf).toBe(`${OPTIONS.endpoint}/logs?header_Authorization=Bearer%20VOTRE_CLE`);
		expect(job.output_options.field_names).toEqual(
			expect.arrayContaining(["ClientRequestUserAgent", "EdgeResponseStatus", "EdgeStartTimestamp", "SecurityAction"]),
		);
		const values = JSON.parse(logpushFilter()).where.or.map((clause: { value: string }) => clause.value);
		expect(values).toEqual(expect.arrayContaining(["GPTBot", "gptbot", "chatgpt.com"]));
	});
});

describe("WordPress plugin", () => {
	const plugin = readFileSync(
		join(__dirname, "../../../../integrations/wordpress/mentazia-geo/includes/class-ai-traffic.php"),
		"utf8",
	);

	it("lists every crawler token and signing agent of the catalog", () => {
		expect(userAgentTokens().filter((token) => !plugin.includes(`'${token}'`))).toEqual([]);
		expect(signatureAgents().filter((agent) => !plugin.includes(`'${agent}'`))).toEqual([]);
	});
});
