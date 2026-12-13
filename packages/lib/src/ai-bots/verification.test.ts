import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
	AI_CATALOG,
	entryForSignatureAgent,
	entryForUserAgent,
	ROBOTS_ONLY_TOKENS,
	userAgentPattern,
	userAgentTokens,
} from "./catalog";
import { classifyCrawler } from "./classify";
import { blockListFromText, clearIpRangeCache, verifyByDns, verifyRequest } from "./verify";
import {
	checkSignature,
	clearSignatureKeyCache,
	jwkThumbprint,
	parseSignatureInput,
	type SignatureEvidence,
	signatureBase,
} from "./web-bot-auth";

const AT = new Date("2026-12-10T12:00:00Z");
const MS_PER_S = 1_000;
const SIGNED_AGO_S = 5;
const LIFETIME_S = 60;
const AN_HOUR_MS = 3_600_000;
const ED25519_SIGNATURE_BYTES = 64;
const HTTP_OK = 200;
const HTTP_UNAVAILABLE = 503;
const CREATED = Math.floor(AT.getTime() / MS_PER_S) - SIGNED_AGO_S;
// An https address: "https://openai.com/gptbot.json" matches; "http://x.test" does not.
// https://regex101.com/?flavor=javascript&regex=%5Ehttps%3A%5C%2F%5C%2F&flags=gm&testString=https%3A%2F%2Fopenai.com%2Fgptbot.json%0Ahttp%3A%2F%2Fx.test
const HTTPS = /^https:\/\//;
const isHttps = (url: string): boolean => HTTPS.test(url);

describe("AI catalog", () => {
	it("gives every crawler a unique id, a kind and an https source", () => {
		const ids = AI_CATALOG.map((entry) => entry.id);
		expect(new Set(ids).size).toBe(ids.length);
		expect(AI_CATALOG.every((entry) => isHttps(entry.source))).toBe(true);
		expect(AI_CATALOG.every((entry) => ["live", "index", "training", "agent"].includes(entry.kind))).toBe(true);
		expect(AI_CATALOG.every((entry) => entry.tokens.length || entry.signatureAgent)).toBe(true);
		expect(AI_CATALOG.flatMap((entry) => entry.ipRanges ?? []).every(isHttps)).toBe(true);
	});

	it("never trusts an undocumented crawler with a verification method", () => {
		const undocumented = AI_CATALOG.filter((entry) => !entry.documented);
		expect(undocumented.every((entry) => !entry.ipRanges && !entry.reverseDns && !entry.signatureAgent)).toBe(true);
	});

	it.each([
		["Mozilla/5.0 (compatible; Claude-SearchBot/1.0; +claude.ai)", "claude-searchbot", "index"],
		["Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)", "claudebot", "training"],
		["Mozilla/5.0 AppleWebKit/537.36 Chrome/141 Safari/537.36 Claude-Agent/1.0", "claude-agent", "agent"],
		[
			"Mozilla/5.0 (compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)",
			"perplexity-user",
			"live",
		],
		["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "googlebot", "index"],
		["Mozilla/5.0 (compatible; Google-CloudVertexBot/1.0)", "google-cloudvertexbot", "index"],
		["Mozilla/5.0 Chrome/141 Safari/537.36 (compatible; Google-Agent)", "google-agent", "agent"],
		["Mozilla/5.0 (compatible; Applebot/0.1; +http://www.apple.com/go/applebot)", "applebot", "index"],
		[
			"meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
			"meta-webindexer",
			"index",
		],
		["Mozilla/5.0 (compatible; Amzn-User/0.1)", "amzn-user", "live"],
		["Mozilla/5.0 (compatible; MistralAI-Index/1.0; +https://docs.mistral.ai/robots)", "mistralai-index", "index"],
		["DuckAssistBot/1.2; (+http://duckduckgo.com/duckassistbot.html)", "duckassistbot", "live"],
		["Mozilla/5.0 (compatible) AI2Bot (+https://www.allenai.org/crawler)", "ai2bot", "training"],
		["Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)", "yandexbot", "index"],
	])("recognizes %s", (ua, id, kind) => {
		expect(classifyCrawler(ua)).toMatchObject({ id, kind });
	});

	it("knows that robots.txt-only tokens and Chrome are not crawlers", () => {
		const names = ROBOTS_ONLY_TOKENS.map(({ token }) => [token, entryForUserAgent(`Mozilla/5.0 ${token}`)?.name]);
		expect(names.every(([token, name]) => token !== name)).toBe(true);
		expect(entryForUserAgent("Mozilla/5.0 Chrome/141 Safari/537.36")).toBeNull();
	});

	it("names a signing agent by its Signature-Agent, in string or dictionary form", () => {
		expect(entryForSignatureAgent('"https://chatgpt.com"')?.id).toBe("chatgpt-agent");
		expect(entryForSignatureAgent('g="https://agent.bot.goog"')?.id).toBe("google-agent");
		expect(entryForSignatureAgent('"https://evil.test"')).toBeNull();
		expect(classifyCrawler("Mozilla/5.0 Chrome/141", '"https://chatgpt.com"')).toMatchObject({ kind: "agent" });
	});

	it("builds a pattern collectors can use, matching every token", () => {
		// The catalog's tokens joined by "|": "x GPTBOT y" matches; "Mozilla/5.0 Chrome/141" does not.
		// https://regex101.com/?flavor=javascript&regex=gptbot%7Cclaudebot&flags=gim&testString=x%20GPTBOT%20y%0AMozilla%2F5.0%20Chrome%2F141
		const pattern = new RegExp(userAgentPattern(), "i");
		expect(userAgentTokens().every((token) => pattern.test(`x ${token.toUpperCase()} y`))).toBe(true);
		expect(pattern.test("Mozilla/5.0 Chrome/141")).toBe(false);
	});
});

interface Signer {
	jwk: { kty: string; crv: string; x: string };
	keyid: string;
	privateKey: KeyObject;
}

function signer(): Signer {
	const { publicKey, privateKey } = generateKeyPairSync("ed25519");
	const jwk = publicKey.export({ format: "jwk" }) as { kty: string; crv: string; x: string };
	return { jwk, keyid: jwkThumbprint(jwk), privateKey };
}

function signedRequest(key: Signer, agent: string, label = "sig1", overrides: Partial<SignatureEvidence> = {}) {
	const component = agent.startsWith('"') ? '"signature-agent"' : `"signature-agent";key="${label}"`;
	const raw = `("@authority" ${component});created=${CREATED};expires=${CREATED + LIFETIME_S};keyid="${key.keyid}";alg="ed25519";tag="web-bot-auth"`;
	const evidence: SignatureEvidence = { signature: "", input: `${label}=${raw}`, agent, authority: "www.example.com" };
	const [params] = parseSignatureInput(evidence.input);
	const base = signatureBase(params as never, evidence) as string;
	const value = sign(null, Buffer.from(base), key.privateKey).toString("base64");
	return { ...evidence, signature: `${label}=:${value}:`, ...overrides };
}

function directoryFetch(keys: Signer["jwk"][]) {
	const calls: string[] = [];
	const fetcher = (async (input: string | URL) => {
		calls.push(String(input));
		return new Response(JSON.stringify({ keys }), { status: HTTP_OK });
	}) as typeof fetch;
	return { fetcher, calls };
}

describe("Web Bot Auth signatures", () => {
	afterEach(() => {
		clearSignatureKeyCache();
		clearIpRangeCache();
	});

	it("builds the RFC 9421 signature base, with a dictionary member when the component names a key", () => {
		const [params] = parseSignatureInput(
			'g=("@authority" "signature-agent";key="g");created=1;keyid="k";tag="web-bot-auth"',
		);
		expect(params?.components.map((c) => c.name)).toEqual(["@authority", "signature-agent"]);
		expect(
			signatureBase(params as never, {
				signature: "",
				input: "",
				agent: 'g="https://agent.bot.goog"',
				authority: "Shop.Example",
			}),
		).toBe(
			'"@authority": shop.example\n"signature-agent";key="g": "https://agent.bot.goog"\n"@signature-params": ("@authority" "signature-agent";key="g");created=1;keyid="k";tag="web-bot-auth"',
		);
	});

	it("accepts ChatGPT agent's signature made with a key of its directory", async () => {
		const key = signer();
		const { fetcher, calls } = directoryFetch([key.jwk]);
		const request = signedRequest(key, '"https://chatgpt.com"');
		expect(await checkSignature(request, { at: AT, fetcher })).toBe("valid");
		expect(calls).toEqual(["https://chatgpt.com/.well-known/http-message-signatures-directory"]);
	});

	it("accepts Google-Agent's labelled signature", async () => {
		const key = signer();
		const { fetcher, calls } = directoryFetch([key.jwk]);
		expect(await checkSignature(signedRequest(key, 'g="https://agent.bot.goog"', "g"), { at: AT, fetcher })).toBe(
			"valid",
		);
		expect(calls[0]).toBe("https://agent.bot.goog/.well-known/http-message-signatures-directory");
	});

	it("refuses a signature for another site, or used after it expired", async () => {
		const key = signer();
		const { fetcher } = directoryFetch([key.jwk]);
		const agent = '"https://chatgpt.com"';
		expect(
			await checkSignature(signedRequest(key, agent, "sig1", { authority: "other.example" }), { at: AT, fetcher }),
		).toBe("invalid");
		const later = new Date(AT.getTime() + AN_HOUR_MS);
		expect(await checkSignature(signedRequest(key, agent), { at: later, fetcher })).toBe("invalid");
	});

	it("reads the directory again for a key rotated in since it was cached", async () => {
		const old = signer();
		const rotated = signer();
		const published = [old.jwk];
		const calls: string[] = [];
		const fetcher = (async (input: string | URL) => {
			calls.push(String(input));
			return new Response(JSON.stringify({ keys: published }), { status: HTTP_OK });
		}) as typeof fetch;
		const agent = '"https://chatgpt.com"';
		const now = AT.getTime();
		expect(await checkSignature(signedRequest(old, agent), { at: AT, fetcher, now })).toBe("valid");
		published.push(rotated.jwk);
		expect(await checkSignature(signedRequest(rotated, agent), { at: AT, fetcher, now })).toBe("valid");
		expect(calls).toHaveLength(2);
	});

	it("leaves a key still unknown unchecked, and reads the directory again at most once a minute", async () => {
		const { fetcher, calls } = directoryFetch([signer().jwk]);
		const agent = '"https://chatgpt.com"';
		const now = AT.getTime();
		expect(await checkSignature(signedRequest(signer(), agent), { at: AT, fetcher, now })).toBe("unchecked");
		expect(calls).toHaveLength(2);
		expect(await checkSignature(signedRequest(signer(), agent), { at: AT, fetcher, now: now + 1_000 })).toBe(
			"unchecked",
		);
		expect(calls).toHaveLength(2);
		const minuteLater = now + 61_000;
		expect(await checkSignature(signedRequest(signer(), agent), { at: AT, fetcher, now: minuteLater })).toBe(
			"unchecked",
		);
		expect(calls).toHaveLength(3);
	});

	it("checks the address of an agent signing with an unknown key instead of calling it an impostor", async () => {
		const directory = JSON.stringify({ keys: [signer().jwk] });
		const ranges = JSON.stringify({ prefixes: [{ ipv4Prefix: "203.0.113.0/24" }] });
		const fetcher = (async (input: string | URL) =>
			new Response(String(input).includes("signatures-directory") ? directory : ranges, {
				status: HTTP_OK,
			})) as typeof fetch;
		const unknown = signedRequest(signer(), 'g="https://agent.bot.goog"', "g");
		expect(await verifyRequest("google-agent", "203.0.113.9", { at: AT, fetcher, signature: unknown })).toEqual({
			verification: "verified",
			by: "ip",
		});
	});

	it("does not let another agent's valid signature vouch for the crawler the user agent claims", async () => {
		const key = signer();
		const ranges = JSON.stringify({ prefixes: [{ ipv4Prefix: "203.0.113.0/24" }] });
		const fetcher = (async (input: string | URL) =>
			new Response(String(input).includes("signatures-directory") ? JSON.stringify({ keys: [key.jwk] }) : ranges, {
				status: HTTP_OK,
			})) as typeof fetch;
		const chatgpt = signedRequest(key, '"https://chatgpt.com"');
		expect(await verifyRequest("google-agent", "198.51.100.7", { at: AT, fetcher, signature: chatgpt })).toEqual({
			verification: "spoofed",
			by: "ip",
		});
	});

	it("does not accept a signature that never expires", async () => {
		const key = signer();
		const { fetcher } = directoryFetch([key.jwk]);
		const agent = '"https://chatgpt.com"';
		const raw = `("@authority" "signature-agent");created=${CREATED};keyid="${key.keyid}";alg="ed25519";tag="web-bot-auth"`;
		const evidence: SignatureEvidence = { signature: "", input: `sig1=${raw}`, agent, authority: "www.example.com" };
		const [params] = parseSignatureInput(evidence.input);
		const base = signatureBase(params as never, evidence) as string;
		const value = sign(null, Buffer.from(base), key.privateKey).toString("base64");
		const years = new Date(AT.getTime() + 3 * 365 * 86_400_000);
		expect(await checkSignature({ ...evidence, signature: `sig1=:${value}:` }, { at: years, fetcher })).toBe(
			"unchecked",
		);
	});

	it("never fetches the directory of an agent outside the catalog", async () => {
		const key = signer();
		const { fetcher, calls } = directoryFetch([key.jwk]);
		expect(await checkSignature(signedRequest(key, '"https://evil.test"'), { at: AT, fetcher })).toBe("unchecked");
		expect(calls).toEqual([]);
	});

	it("verifies a signed agent first, and calls a bad signature an impostor", async () => {
		const key = signer();
		const { fetcher } = directoryFetch([key.jwk]);
		const good = signedRequest(key, '"https://chatgpt.com"');
		expect(await verifyRequest("chatgpt-agent", null, { at: AT, fetcher, signature: good })).toEqual({
			verification: "verified",
			by: "signature",
		});
		const forged = { ...good, signature: `sig1=:${Buffer.alloc(ED25519_SIGNATURE_BYTES).toString("base64")}:` };
		expect(await verifyRequest("chatgpt-agent", null, { at: AT, fetcher, signature: forged })).toEqual({
			verification: "spoofed",
			by: "signature",
		});
	});
});

describe("IP lists and reverse DNS", () => {
	afterEach(() => clearIpRangeCache());

	it("reads the owners' list formats, including JSON shown in an HTML page", () => {
		const html = `<pre>{ &quot;prefixes&quot;: [ { &quot;ipv4Prefix&quot;: &quot;3.81.245.78&quot; } ] }</pre>`;
		expect(blockListFromText(html)?.check("3.81.245.78")).toBe(true);
		expect(blockListFromText(html)?.check("3.81.245.79")).toBe(false);
		const json = JSON.stringify({ agents: { "Claude-Agent": { ips: ["160.79.104.0/23"] } } });
		expect(blockListFromText(json)?.check("160.79.105.1")).toBe(true);
	});

	const resolver = (ptr: Record<string, string[]>, forward: Record<string, string[]>) => ({
		reverse: async (ip: string) => {
			if (!ptr[ip]) throw Object.assign(new Error("no PTR"), { code: "ENOTFOUND" });
			return ptr[ip];
		},
		lookup: async (host: string) => forward[host] ?? [],
	});

	it("confirms a reverse DNS name with a forward lookup", async () => {
		const dns = resolver(
			{ "66.249.66.1": ["crawl-66-249-66-1.googlebot.com"], "198.51.100.7": ["crawl-1.googlebot.com.evil.test"] },
			{ "crawl-66-249-66-1.googlebot.com": ["66.249.66.1"] },
		);
		expect(await verifyByDns("66.249.66.1", ["googlebot.com"], dns)).toBe("verified");
		expect(await verifyByDns("198.51.100.7", ["googlebot.com"], dns)).toBe("spoofed");
		expect(await verifyByDns("198.51.100.8", ["googlebot.com"], dns)).toBe("spoofed");
	});

	it("falls back to reverse DNS when the list says no, and caches the answer", async () => {
		const failing = (async () => new Response("", { status: HTTP_UNAVAILABLE })) as unknown as typeof fetch;
		let lookups = 0;
		const dns = {
			reverse: async () => {
				lookups += 1;
				return ["msnbot-40-77-167-1.search.msn.com"];
			},
			lookup: async () => ["40.77.167.1"],
		};
		const options = { fetcher: failing, resolver: dns };
		expect(await verifyRequest("bingbot", "40.77.167.1", options)).toEqual({ verification: "verified", by: "dns" });
		expect(await verifyRequest("bingbot", "40.77.167.1", options)).toEqual({ verification: "verified", by: "dns" });
		expect(lookups).toBe(1);
	});
});
