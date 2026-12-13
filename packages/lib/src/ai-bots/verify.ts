/**
 * Whether a request that claims to be an AI crawler really comes from its owner, by the strongest proof the owner
 * offers: a valid HTTP message signature, then the IP ranges it publishes, then a reverse DNS lookup confirmed by a
 * forward one. Crawlers whose owner offers none (Meta, ByteDance…) stay "unverified"; so does everything when the
 * proof can't be fetched. The IP address itself is never stored.
 */

import { promises as dns } from "node:dns";
import { BlockList, isIP } from "node:net";
import { AI_CATALOG, type CatalogEntry, catalogEntry, entryForSignatureAgent } from "./catalog";
import { checkSignature, type SignatureEvidence } from "./web-bot-auth";

export type Verification = "verified" | "spoofed" | "unverified";
export type VerifiedBy = "signature" | "ip" | "dns";

export interface VerifyResult {
	verification: Verification;
	by: VerifiedBy | null;
}

export interface DnsResolver {
	reverse(ip: string): Promise<string[]>;
	lookup(host: string): Promise<string[]>;
}

export interface VerifyOptions {
	fetcher?: typeof fetch;
	resolver?: DnsResolver;
	now?: number;
	/** When the request was made, to judge a signature's validity window. */
	at?: Date;
	signature?: SignatureEvidence | null;
}

/** Every official list, by crawler id. */
export const IP_RANGE_URLS: Record<string, string[]> = Object.fromEntries(
	AI_CATALOG.flatMap((entry) => (entry.ipRanges ? [[entry.id, entry.ipRanges]] : [])),
);

const DAY = 86_400_000;
const RETRY_AFTER_FAILURE = 600_000;
const DOWNLOAD_TIMEOUT_MS = 8_000;
const DNS_TIMEOUT_MS = 3_000;
const MAX_DNS_CACHE = 10_000;
const MAX_LIST_BYTES = 5_000_000;
const MAX_WALK_DEPTH = 6;
const IPV6 = 6;
const IPV4 = 4;
const IPV4_BITS = 32;
const IPV6_BITS = 128;
const MAPPED_PREFIX = "::ffff:";
const NO_RECORD_CODES = new Set(["ENOTFOUND", "ENODATA"]);

interface CachedList {
	list: BlockList | null;
	expiresAt: number;
	pending?: Promise<BlockList | null>;
}

const cache = new Map<string, CachedList>();
const dnsCache = new Map<string, { result: Verification; expiresAt: number }>();

export function clearIpRangeCache(): void {
	cache.clear();
	dnsCache.clear();
}

function addCidr(list: BlockList, cidr: string): boolean {
	const [address = "", bits] = cidr.trim().split("/");
	const family = isIP(address);
	if (!family) return false;
	const fullLength = family === IPV6 ? IPV6_BITS : IPV4_BITS;
	const length = bits === undefined ? fullLength : Number(bits);
	if (!Number.isInteger(length)) return false;
	try {
		list.addSubnet(address, length, family === IPV6 ? "ipv6" : "ipv4");
		return true;
	} catch {
		// A malformed entry should not void the rest of the list.
		return false;
	}
}

/** Every string that is an address or a CIDR range, wherever it sits in the document (owners' formats differ). */
function collectRanges(value: unknown, depth = 0): string[] {
	if (typeof value === "string") return isIP(value.split("/")[0] ?? "") ? [value] : [];
	if (depth > MAX_WALK_DEPTH || value === null || typeof value !== "object") return [];
	return Object.values(value as Record<string, unknown>).flatMap((item) => collectRanges(item, depth + 1));
}

// Prefixes in a JSON document shown inside an HTML page, as Amazon publishes them:
// `"ipv4Prefix": "3.81.245.78"` → "3.81.245.78"; `"name": "x"` is skipped.
// https://regex101.com/?flavor=javascript&regex=%22ipv%5B46%5DPrefix%22%5Cs*%3A%5Cs*%22(%5B%5E%22%5D%2B)%22&flags=g&testString=%22ipv4Prefix%22%3A%20%223.81.245.78%22%0A%22name%22%3A%20%22x%22
const EMBEDDED_PREFIX = /"ipv[46]Prefix"\s*:\s*"([^"]+)"/g;

export function blockListFrom(json: unknown): BlockList | null {
	const list = new BlockList();
	const added = collectRanges(json).filter((cidr) => addCidr(list, cidr)).length;
	return added > 0 ? list : null;
}

/** A list from a JSON body, or from a JSON block shown inside an HTML page. */
export function blockListFromText(text: string): BlockList | null {
	try {
		return blockListFrom(JSON.parse(text));
	} catch {
		const unescaped = text.replaceAll("&quot;", '"').replaceAll("&#34;", '"');
		return blockListFrom([...unescaped.matchAll(EMBEDDED_PREFIX)].map((match) => match[1]));
	}
}

/** The addresses and ranges a published list holds, read as the verifier reads it. */
export function ipRangesIn(text: string): string[] {
	try {
		return collectRanges(JSON.parse(text));
	} catch {
		const unescaped = text.replaceAll("&quot;", '"').replaceAll("&#34;", '"');
		return collectRanges([...unescaped.matchAll(EMBEDDED_PREFIX)].map((match) => match[1]));
	}
}

async function download(url: string, fetcher: typeof fetch): Promise<BlockList | null> {
	try {
		const response = await fetcher(url, {
			headers: { accept: "application/json, text/html;q=0.5" },
			signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
		});
		if (!response.ok) return null;
		const text = await response.text();
		return text.length > MAX_LIST_BYTES ? null : blockListFromText(text);
	} catch {
		return null;
	}
}

async function rangesFor(url: string, fetcher: typeof fetch, now: number): Promise<BlockList | null> {
	const cached = cache.get(url);
	if (cached?.pending) return cached.pending;
	if (cached && cached.expiresAt > now) return cached.list;
	const pending = download(url, fetcher);
	cache.set(url, { list: cached?.list ?? null, expiresAt: 0, pending });
	const list = await pending;
	// A failed refresh keeps yesterday's list rather than leaving every crawler unverified.
	const kept = list ?? cached?.list ?? null;
	cache.set(url, { list: kept, expiresAt: now + (list ? DAY : RETRY_AFTER_FAILURE) });
	return kept;
}

// An IPv4 address followed by a port: "203.0.113.7:443" → strip the port; "2001:db8::1" is left alone.
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%2B%5C.%5Cd%2B%5C.%5Cd%2B%5C.%5Cd%2B%3A%5Cd%2B%24&flags=gm&testString=203.0.113.7%3A443%0A2001%3Adb8%3A%3A1
const IPV4_WITH_PORT = /^\d+\.\d+\.\d+\.\d+:\d+$/;

/** Strips a port, IPv6 brackets and the IPv4-mapped prefix that proxies add. */
export function cleanIp(raw: string | undefined | null): string | null {
	if (!raw) return null;
	let ip = raw.trim().split(",")[0]?.trim() ?? "";
	if (ip.startsWith("[")) ip = ip.slice(1, ip.indexOf("]"));
	else if (IPV4_WITH_PORT.test(ip)) ip = ip.slice(0, ip.lastIndexOf(":"));
	const unmapped = ip.slice(MAPPED_PREFIX.length);
	if (ip.toLowerCase().startsWith(MAPPED_PREFIX) && isIP(unmapped) === IPV4) ip = unmapped;
	return isIP(ip) ? ip : null;
}

const systemResolver: DnsResolver = {
	reverse: (ip) => dns.reverse(ip),
	lookup: async (host) => (await dns.lookup(host, { all: true, verbatim: true })).map((entry) => entry.address),
};

function withTimeout<T>(promise: Promise<T>): Promise<T> {
	return Promise.race([
		promise,
		new Promise<T>((_, reject) => setTimeout(() => reject(new Error("dns timeout")), DNS_TIMEOUT_MS).unref?.()),
	]);
}

// The root dot ending a DNS name: "crawl-1.googlebot.com." → "crawl-1.googlebot.com"; "a.b" is unchanged.
// https://regex101.com/?flavor=javascript&regex=%5C.%24&flags=gm&testString=crawl-1.googlebot.com.%0Aa.b
const ROOT_DOT = /\.$/;

function hostMatches(host: string, suffixes: string[]): boolean {
	const name = host.toLowerCase().replace(ROOT_DOT, "");
	return suffixes.some((suffix) => name === suffix || name.endsWith(`.${suffix}`));
}

/** Reverse lookup, then a forward lookup of the name found, which must lead back to the same address. */
export async function verifyByDns(ip: string, suffixes: string[], resolver: DnsResolver): Promise<Verification> {
	let hosts: string[];
	try {
		hosts = await withTimeout(resolver.reverse(ip));
	} catch (error) {
		return NO_RECORD_CODES.has((error as NodeJS.ErrnoException).code ?? "") ? "spoofed" : "unverified";
	}
	const candidates = hosts.filter((host) => hostMatches(host, suffixes));
	if (candidates.length === 0) return "spoofed";
	const forward = await Promise.all(
		candidates.map((host) => withTimeout(resolver.lookup(host)).catch(() => null as string[] | null)),
	);
	if (forward.some((addresses) => addresses?.includes(ip))) return "verified";
	return forward.every((addresses) => addresses === null) ? "unverified" : "spoofed";
}

async function cachedDns(ip: string, entry: CatalogEntry, resolver: DnsResolver, now: number): Promise<Verification> {
	const key = `${entry.id}|${ip}`;
	const hit = dnsCache.get(key);
	if (hit && hit.expiresAt > now) return hit.result;
	const result = await verifyByDns(ip, entry.reverseDns ?? [], resolver);
	if (dnsCache.size >= MAX_DNS_CACHE) dnsCache.delete(dnsCache.keys().next().value as string);
	dnsCache.set(key, { result, expiresAt: now + (result === "unverified" ? RETRY_AFTER_FAILURE : DAY) });
	return result;
}

async function verifyByRanges(entry: CatalogEntry, ip: string, fetcher: typeof fetch, now: number) {
	const lists = await Promise.all((entry.ipRanges ?? []).map((url) => rangesFor(url, fetcher, now)));
	const loaded = lists.filter((list): list is BlockList => list !== null);
	if (loaded.length === 0) return "unverified" as const;
	const family = isIP(ip) === IPV6 ? "ipv6" : "ipv4";
	return loaded.some((list) => list.check(ip, family)) ? ("verified" as const) : ("spoofed" as const);
}

const UNVERIFIED: VerifyResult = { verification: "unverified", by: null };

async function bySignature(entry: CatalogEntry, options: VerifyOptions, now: number): Promise<VerifyResult | null> {
	if (!options.signature || !entry.signatureAgent) return null;
	// A valid signature proves only the agent it names: another agent's signature says nothing about this crawler.
	if (entryForSignatureAgent(options.signature.agent)?.id !== entry.id) return null;
	const check = await checkSignature(options.signature, { at: options.at, fetcher: options.fetcher, now });
	if (check === "valid") return { verification: "verified", by: "signature" };
	if (check === "invalid") return { verification: "spoofed", by: "signature" };
	return null;
}

async function byAddress(entry: CatalogEntry, ip: string, options: VerifyOptions, now: number): Promise<VerifyResult> {
	const byRanges = entry.ipRanges ? await verifyByRanges(entry, ip, options.fetcher ?? fetch, now) : "unverified";
	if (byRanges === "verified") return { verification: "verified", by: "ip" };
	if (entry.reverseDns) {
		const byDns = await cachedDns(ip, entry, options.resolver ?? systemResolver, now);
		if (byDns !== "unverified") return { verification: byDns, by: "dns" };
	}
	return byRanges === "spoofed" ? { verification: "spoofed", by: "ip" } : UNVERIFIED;
}

export async function verifyRequest(
	crawlerId: string,
	rawIp: string | undefined | null,
	options: VerifyOptions = {},
): Promise<VerifyResult> {
	const entry = catalogEntry(crawlerId);
	if (!entry?.documented) return UNVERIFIED;
	const now = options.now ?? Date.now();
	const signed = await bySignature(entry, options, now);
	if (signed) return signed;
	const ip = cleanIp(rawIp);
	return ip ? byAddress(entry, ip, options, now) : UNVERIFIED;
}

/** The verdict alone, for callers that don't care how it was reached. */
export async function verifyCrawler(
	crawlerId: string,
	rawIp: string | undefined | null,
	options: VerifyOptions = {},
): Promise<Verification> {
	return (await verifyRequest(crawlerId, rawIp, options)).verification;
}
