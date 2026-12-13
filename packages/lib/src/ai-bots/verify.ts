/**
 * Whether a request that claims to be an AI crawler comes from its owner's
 * network, checked against the IP ranges each owner publishes. Crawlers with no
 * published list (Meta, ByteDance…) stay "unverified"; so does everything when
 * a list can't be fetched. The IP address itself is never stored.
 */

import { BlockList, isIP } from "node:net";

export type Verification = "verified" | "spoofed" | "unverified";

const OPENAI = "https://openai.com";
const PERPLEXITY = "https://www.perplexity.ai";
const ANTHROPIC = "https://claude.com/crawling/bots.json";

/** Official lists, all shaped { prefixes: [{ ipv4Prefix } | { ipv6Prefix }] }. */
export const IP_RANGE_URLS: Record<string, string> = {
	gptbot: `${OPENAI}/gptbot.json`,
	"oai-searchbot": `${OPENAI}/searchbot.json`,
	"chatgpt-user": `${OPENAI}/chatgpt-user.json`,
	claudebot: ANTHROPIC,
	"claude-user": ANTHROPIC,
	"claude-searchbot": ANTHROPIC,
	perplexitybot: `${PERPLEXITY}/perplexitybot.json`,
	"perplexity-user": `${PERPLEXITY}/perplexity-user.json`,
	googlebot: "https://developers.google.com/static/crawling/ipranges/common-crawlers.json",
	bingbot: "https://www.bing.com/toolbox/bingbot.json",
	ccbot: "https://index.commoncrawl.org/ccbot.json",
};

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
const RETRY_AFTER_FAILURE_MINUTES = 10;
const RETRY_AFTER_FAILURE = RETRY_AFTER_FAILURE_MINUTES * MINUTE;
const DOWNLOAD_TIMEOUT_MS = 8_000;
const IPV6 = 6;
const IPV4 = 4;
const MAPPED_PREFIX = "::ffff:";

interface CachedList {
	list: BlockList | null;
	expiresAt: number;
	pending?: Promise<BlockList | null>;
}

const cache = new Map<string, CachedList>();

export function clearIpRangeCache(): void {
	cache.clear();
}

export function blockListFrom(json: unknown): BlockList | null {
	const prefixes = (json as { prefixes?: unknown })?.prefixes;
	if (!Array.isArray(prefixes)) return null;
	const list = new BlockList();
	const added = prefixes.filter((entry) => addPrefix(list, entry)).length;
	return added > 0 ? list : null;
}

function addPrefix(list: BlockList, entry: unknown): boolean {
	const prefix = (entry ?? {}) as { ipv4Prefix?: unknown; ipv6Prefix?: unknown };
	const cidr = typeof prefix.ipv4Prefix === "string" ? prefix.ipv4Prefix : prefix.ipv6Prefix;
	if (typeof cidr !== "string") return false;
	const [address = "", bits] = cidr.split("/");
	const family = isIP(address);
	const length = Number(bits);
	if (!family || !Number.isInteger(length)) return false;
	try {
		list.addSubnet(address, length, family === IPV6 ? "ipv6" : "ipv4");
		return true;
	} catch {
		// A malformed entry should not void the rest of the list.
		return false;
	}
}

async function download(url: string, fetcher: typeof fetch): Promise<BlockList | null> {
	try {
		const response = await fetcher(url, {
			headers: { accept: "application/json" },
			signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
		});
		if (!response.ok) return null;
		return blockListFrom(await response.json());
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

/** Strips a port, IPv6 brackets and the IPv4-mapped prefix that proxies add. */
export function cleanIp(raw: string | undefined | null): string | null {
	if (!raw) return null;
	let ip = raw.trim().split(",")[0]?.trim() ?? "";
	if (ip.startsWith("[")) ip = ip.slice(1, ip.indexOf("]"));
	// An IPv4 address with a port: "203.0.113.7:443" (not "2001:db8::1").
	else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip)) ip = ip.slice(0, ip.lastIndexOf(":"));
	const unmapped = ip.slice(MAPPED_PREFIX.length);
	if (ip.toLowerCase().startsWith(MAPPED_PREFIX) && isIP(unmapped) === IPV4) ip = unmapped;
	return isIP(ip) ? ip : null;
}

export async function verifyCrawler(
	crawlerId: string,
	rawIp: string | undefined | null,
	options: { fetcher?: typeof fetch; now?: number } = {},
): Promise<Verification> {
	const url = IP_RANGE_URLS[crawlerId];
	const ip = cleanIp(rawIp);
	if (!url || !ip) return "unverified";
	const list = await rangesFor(url, options.fetcher ?? fetch, options.now ?? Date.now());
	if (!list) return "unverified";
	return list.check(ip, isIP(ip) === IPV6 ? "ipv6" : "ipv4") ? "verified" : "spoofed";
}
