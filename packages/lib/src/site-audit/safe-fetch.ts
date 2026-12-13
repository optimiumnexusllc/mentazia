import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { pipeline } from "node:stream";
import zlib from "node:zlib";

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

const BLOCKED_V4: Array<[number, number]> = (
	[
		["0.0.0.0", 8],
		["10.0.0.0", 8],
		["100.64.0.0", 10],
		["127.0.0.0", 8],
		["169.254.0.0", 16],
		["172.16.0.0", 12],
		["192.0.0.0", 24],
		["192.0.2.0", 24],
		["192.88.99.0", 24],
		["192.168.0.0", 16],
		["198.18.0.0", 15],
		["198.51.100.0", 24],
		["203.0.113.0", 24],
		["224.0.0.0", 4],
		["240.0.0.0", 4],
	] as const
).map(([base, bits]) => [bytesToInt(base.split(".").map(Number)), bits]);

function bytesToInt(bytes: number[]): number {
	return bytes.reduce((acc, part) => acc * 256 + part, 0);
}

function isPublicV4(bytes: number[]): boolean {
	const value = bytesToInt(bytes);
	return !BLOCKED_V4.some(([base, bits]) => {
		const size = 2 ** (32 - bits);
		return Math.floor(value / size) === Math.floor(base / size);
	});
}

/** The 16 bytes of an IPv6 address in any textual form (compressed, with an embedded IPv4 tail, with a zone). */
export function parseIPv6(input: string): number[] | null {
	let text = input.toLowerCase().replace(/^\[|\]$/g, "");
	const zone = text.indexOf("%");
	if (zone >= 0) text = text.slice(0, zone);
	if (isIP(text) !== 6) return null;
	const lastColon = text.lastIndexOf(":");
	const tail = text.slice(lastColon + 1);
	if (tail.includes(".")) {
		const [a = 0, b = 0, c = 0, d = 0] = tail.split(".").map(Number);
		text = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
	}
	const halves = text.split("::");
	const head = halves[0] ? halves[0].split(":") : [];
	const rest = halves.length > 1 && halves[1] ? halves[1].split(":") : [];
	const groups = halves.length > 1 ? [...head, ...Array(8 - head.length - rest.length).fill("0"), ...rest] : head;
	if (groups.length !== 8) return null;
	return groups.flatMap((group) => {
		const value = Number.parseInt(group, 16);
		return [value >> 8, value & 0xff];
	});
}

function startsWith(bytes: number[], prefix: number[]): boolean {
	return prefix.every((value, index) => bytes[index] === value);
}

const ZEROS_10 = Array(10).fill(0);

function isPublicV6(bytes: number[]): boolean {
	// ::ffff:0:0/96 maps an IPv4 address, whatever textual form it was written in.
	if (startsWith(bytes, [...ZEROS_10, 0xff, 0xff])) return isPublicV4(bytes.slice(12));
	// ::/96 holds ::, ::1 and the deprecated IPv4-compatible form.
	if (startsWith(bytes, [...ZEROS_10, 0, 0])) return false;
	// NAT64 well-known prefix: the last 32 bits are the IPv4 address it reaches.
	if (startsWith(bytes, [0, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0])) return isPublicV4(bytes.slice(12));
	// Everything public lives in 2000::/3; the rest is local, multicast, NAT64 local-use or reserved.
	const [b0 = 0, b1 = 0, b2 = 0] = bytes;
	if ((b0 & 0xe0) !== 0x20) return false;
	// 6to4 embeds the IPv4 address right after the prefix.
	if (b0 === 0x20 && b1 === 0x02) return isPublicV4(bytes.slice(2, 6));
	// 2001::/23 (Teredo, ORCHID, benchmarking…), 2001:db8::/32 documentation, 3fff::/20 documentation.
	if (b0 === 0x20 && b1 === 0x01 && b2 < 0x02) return false;
	if (startsWith(bytes, [0x20, 0x01, 0x0d, 0xb8])) return false;
	if (b0 === 0x3f && b1 === 0xff && b2 < 0x10) return false;
	return true;
}

export function isPublicAddress(address: string): boolean {
	const family = isIP(address);
	if (family === 4) return isPublicV4(address.split(".").map(Number));
	const bytes = parseIPv6(address);
	return bytes ? isPublicV6(bytes) : false;
}

export interface ResolvedAddress {
	address: string;
	family: number;
}
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

const systemResolver: Resolver = (hostname) =>
	new Promise((resolve, reject) => {
		dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) =>
			error ? reject(error) : resolve(addresses),
		);
	});

/**
 * The socket's own lookup: the address that was checked is the one connected to, so a DNS answer that changes
 * between the check and the connection (rebinding) can't reach an internal host.
 */
export function guardedLookup(resolve: Resolver, isAllowed: (address: string) => boolean = isPublicAddress) {
	const lookupFn: LookupFunction = (hostname, options, callback) => {
		resolve(hostname).then(
			(addresses) => {
				const family = typeof options.family === "number" ? options.family : 0;
				const candidates = addresses.filter((entry) => family === 0 || entry.family === family);
				if (candidates.length === 0 || !candidates.every((entry) => isAllowed(entry.address))) {
					callback(new UnsafeUrlError("address"), "", 0);
					return;
				}
				if (options.all) {
					callback(null, candidates as never, 0);
					return;
				}
				const first = candidates[0] as ResolvedAddress;
				callback(null, first.address, first.family);
			},
			(error: NodeJS.ErrnoException) => callback(error, "", 0),
		);
	};
	return lookupFn;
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

function literalHost(url: URL): string {
	return url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

export async function assertPublicUrl(url: URL, resolve: Resolver = systemResolver): Promise<void> {
	if (url.protocol !== "https:" && url.protocol !== "http:") throw new UnsafeUrlError("protocol");
	if (url.port && url.port !== "80" && url.port !== "443") throw new UnsafeUrlError("port");
	if (url.username || url.password) throw new UnsafeUrlError("credentials");
	const host = literalHost(url);
	if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
		throw new UnsafeUrlError("host");
	}
	const addresses = isIP(host) ? [{ address: host }] : await resolve(host);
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

export interface HopRequest {
	headers: Record<string, string>;
	timeoutMs: number;
	maxBytes: number;
	/** GET unless set; a body is sent with any other method. */
	method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	body?: string;
}

export interface HopResponse {
	status: number;
	headers: Headers;
	body: string;
}

export interface SafeFetchDeps {
	resolve?: Resolver;
	/** One request, without following redirects. Defaults to a connection pinned to a checked address. */
	request?: (url: URL, init: HopRequest) => Promise<HopResponse>;
}

export interface SafeFetchOptions {
	timeoutMs?: number;
	maxBytes?: number;
	accept?: string;
	userAgent?: string;
}

/**
 * GET with manual redirects so every hop passes the address check, on a connection pinned to the checked address.
 * Throws UnsafeUrlError for an unsafe hop; returns null when the site can't be reached.
 */
export async function safeFetch(
	input: URL,
	options: SafeFetchOptions = {},
	deps: SafeFetchDeps = {},
): Promise<FetchedPage | null> {
	const started = Date.now();
	const resolve = deps.resolve ?? systemResolver;
	const request = deps.request ?? ((url: URL, init: HopRequest) => pinnedRequest(url, init, { resolve }));
	const init: HopRequest = {
		headers: { "user-agent": options.userAgent ?? USER_AGENT, accept: options.accept ?? "text/html,*/*;q=0.8" },
		timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
		maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
	};
	let current = input;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		await assertPublicUrl(current, resolve);
		let response: HopResponse;
		try {
			response = await request(current, init);
		} catch (error) {
			if (error instanceof UnsafeUrlError) throw error;
			return null;
		}
		const location = response.headers.get("location");
		if (response.status >= 300 && response.status < 400 && location) {
			current = new URL(location, current);
			continue;
		}
		return {
			url: current.toString(),
			status: response.status,
			headers: response.headers,
			body: response.body,
			elapsedMs: Date.now() - started,
		};
	}
	return null;
}

function decoderFor(encoding: string | null): zlib.Gunzip | zlib.Inflate | zlib.BrotliDecompress | undefined {
	switch (encoding?.trim().toLowerCase()) {
		case "gzip":
		case "x-gzip":
			return zlib.createGunzip();
		case "deflate":
			return zlib.createInflate();
		case "br":
			return zlib.createBrotliDecompress();
		default:
			return undefined;
	}
}

function toHeaders(raw: http.IncomingHttpHeaders): Headers {
	const headers = new Headers();
	for (const [name, value] of Object.entries(raw)) {
		for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
			try {
				headers.append(name, item);
			} catch {
				// A header value fetch would reject is dropped rather than failing the page.
			}
		}
	}
	return headers;
}

// Decompressing as the bytes arrive is what lets maxBytes cap a small compressed body that would expand without limit.
function readCapped(res: http.IncomingMessage, encoding: string | null, maxBytes: number): Promise<Buffer> {
	const decoder = decoderFor(encoding);
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		let size = 0;
		let done = false;
		const settle = (error?: Error) => {
			if (done) return;
			done = true;
			if (error) reject(error);
			else resolve(Buffer.concat(chunks).subarray(0, maxBytes));
		};
		const stream = decoder ? pipeline(res, decoder, (error) => error && settle(error)) : res;
		stream.on("data", (chunk: Buffer) => {
			if (done) return;
			chunks.push(chunk);
			size += chunk.length;
			if (size >= maxBytes) {
				settle();
				res.destroy();
			}
		});
		stream.on("end", () => settle());
		stream.on("error", settle);
		res.on("aborted", () => settle(new Error("connection closed")));
	});
}

/**
 * One GET whose socket resolves the host through guardedLookup. An IP literal skips DNS, so it is checked here.
 * `isAllowed` exists for tests against a local server; production callers keep the default.
 */
export function pinnedRequest(
	url: URL,
	init: HopRequest,
	deps: { resolve?: Resolver; isAllowed?: (address: string) => boolean } = {},
): Promise<HopResponse> {
	const isAllowed = deps.isAllowed ?? isPublicAddress;
	const host = literalHost(url);
	if (isIP(host) && !isAllowed(host)) return Promise.reject(new UnsafeUrlError("address"));
	const transport = url.protocol === "https:" ? https : http;
	const signal = AbortSignal.timeout(init.timeoutMs);
	return new Promise((resolve, reject) => {
		const req = transport.request(
			url,
			{
				method: init.method ?? "GET",
				headers: { "accept-encoding": "gzip, deflate, br", ...init.headers },
				lookup: guardedLookup(deps.resolve ?? systemResolver, isAllowed),
				signal,
				agent: false,
			},
			(res) => {
				const headers = toHeaders(res.headers);
				const status = res.statusCode ?? 0;
				if (status >= 300 && status < 400) {
					res.destroy();
					resolve({ status, headers, body: "" });
					return;
				}
				readCapped(res, headers.get("content-encoding"), init.maxBytes).then(
					(bytes) => resolve({ status, headers, body: new TextDecoder().decode(bytes) }),
					reject,
				);
			},
		);
		req.on("error", reject);
		req.end(init.method && init.method !== "GET" ? init.body : undefined);
	});
}
