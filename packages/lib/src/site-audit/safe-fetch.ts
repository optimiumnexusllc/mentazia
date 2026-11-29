import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Fetches pages on behalf of anonymous visitors, so every hop is checked: only
 * http(s) on the default ports, and never a host that resolves to a private,
 * loopback, link-local or otherwise internal address.
 */

export class UnsafeUrlError extends Error {}

const MAX_REDIRECTS = 5;
const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_BYTES = 2_000_000;
const USER_AGENT = "MentaziaAudit/1.0 (+https://www.mentazia.com/audit)";

function ipv4ToInt(ip: string): number {
	return ip.split(".").reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const BLOCKED_V4: Array<[string, number]> = [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.168.0.0", 16],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 4],
	["240.0.0.0", 4],
];

export function isPublicAddress(address: string): boolean {
	const family = isIP(address);
	if (family === 4) {
		const value = ipv4ToInt(address);
		return !BLOCKED_V4.some(([base, bits]) => {
			const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
			return (value & mask) === (ipv4ToInt(base) & mask);
		});
	}
	if (family === 6) {
		const lower = address.toLowerCase();
		const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
		if (mapped?.[1]) return isPublicAddress(mapped[1]);
		if (lower === "::" || lower === "::1") return false;
		const first = Number.parseInt(lower.split(":")[0] || "0", 16);
		if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
		if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10 link local
		if ((first & 0xff00) === 0xff00) return false; // ff00::/8 multicast
		return true;
	}
	return false;
}

/** Turns what a visitor typed ("example.com", "https://example.com/page") into a URL to audit. */
export function normalizeAuditUrl(input: string): URL {
	const trimmed = input.trim();
	if (!trimmed) throw new UnsafeUrlError("empty");
	const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
	let url: URL;
	try {
		url = new URL(withScheme);
	} catch {
		throw new UnsafeUrlError("invalid");
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") throw new UnsafeUrlError("protocol");
	if (url.username || url.password) throw new UnsafeUrlError("credentials");
	if (!url.hostname.includes(".")) throw new UnsafeUrlError("host");
	return url;
}

export async function assertPublicUrl(url: URL): Promise<void> {
	if (url.protocol !== "https:" && url.protocol !== "http:") throw new UnsafeUrlError("protocol");
	if (url.port && url.port !== "80" && url.port !== "443") throw new UnsafeUrlError("port");
	const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
	if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
		throw new UnsafeUrlError("host");
	}
	const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true, verbatim: true });
	if (addresses.length === 0 || !addresses.every(({ address }) => isPublicAddress(address))) {
		throw new UnsafeUrlError("address");
	}
}

export interface FetchedPage {
	url: string;
	status: number;
	headers: Headers;
	body: string;
	elapsedMs: number;
}

/** GET with manual redirects so every hop passes the address check. Returns null when the site can't be reached. */
export async function safeFetch(
	input: URL,
	options: { timeoutMs?: number; maxBytes?: number; accept?: string } = {},
): Promise<FetchedPage | null> {
	const started = Date.now();
	let current = input;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		await assertPublicUrl(current);
		let response: Response;
		try {
			response = await fetch(current, {
				redirect: "manual",
				signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
				headers: { "user-agent": USER_AGENT, accept: options.accept ?? "text/html,*/*;q=0.8" },
			});
		} catch {
			return null;
		}
		const location = response.headers.get("location");
		if (response.status >= 300 && response.status < 400 && location) {
			await response.body?.cancel();
			current = new URL(location, current);
			continue;
		}
		const body = await readLimited(response, options.maxBytes ?? DEFAULT_MAX_BYTES);
		return {
			url: current.toString(),
			status: response.status,
			headers: response.headers,
			body,
			elapsedMs: Date.now() - started,
		};
	}
	return null;
}

async function readLimited(response: Response, maxBytes: number): Promise<string> {
	if (!response.body) return "";
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	while (total < maxBytes) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		total += value.byteLength;
	}
	await reader.cancel().catch(() => {});
	const merged = new Uint8Array(Math.min(total, maxBytes));
	let offset = 0;
	for (const chunk of chunks) {
		const slice = chunk.subarray(0, Math.max(0, merged.length - offset));
		merged.set(slice, offset);
		offset += slice.byteLength;
	}
	return new TextDecoder().decode(merged);
}
