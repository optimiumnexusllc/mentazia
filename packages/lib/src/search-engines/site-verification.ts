/**
 * Proof that a customer controls a website, before Mentazia reads its Search
 * Console or GA4 data: every customer adds the same Google service account, so
 * Google's own permission says nothing about which customer owns the property.
 * The proof is a token, published as a file, a meta tag or a DNS TXT record.
 */

import { randomBytes } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { decodeEntities } from "../site-audit/html";
import { type FetchedPage, normalizeAuditUrl, safeFetch } from "../site-audit/safe-fetch";

export const VERIFICATION_NAME = "mentazia-site-verification";
export const VERIFICATION_FILE_PATH = "/.well-known/mentazia-verification.txt";

export type VerificationMethod = "file" | "meta" | "dns";

export interface VerificationDeps {
	fetchPage?: (url: URL) => Promise<Pick<FetchedPage, "url" | "status" | "body"> | null>;
	resolveTxt?: (host: string) => Promise<string[][]>;
}

const TOKEN_BYTES = 16;
const MAX_FILE_BYTES = 4_000;
const MAX_PAGE_BYTES = 1_000_000;
const WWW = "www.";

export function generateVerificationToken(): string {
	return randomBytes(TOKEN_BYTES).toString("hex");
}

export function tokenFilePath(token: string): string {
	return `/mentazia-${token}.txt`;
}

export function dnsRecord(token: string): string {
	return `${VERIFICATION_NAME}=${token}`;
}

export function metaTag(token: string): string {
	return `<meta name="${VERIFICATION_NAME}" content="${token}">`;
}

function withoutWww(host: string): string {
	const lower = host.toLowerCase().endsWith(".") ? host.toLowerCase().slice(0, -1) : host.toLowerCase();
	return lower.startsWith(WWW) ? lower.slice(WWW.length) : lower;
}

/** The domain a brand's website stands for: its host, lowercased, without "www.". */
export function siteDomain(website: string): string | null {
	try {
		return withoutWww(normalizeAuditUrl(website).hostname);
	} catch {
		return null;
	}
}

/** The host is the domain itself, its www, or one of its subdomains. */
export function hostInDomain(host: string, domain: string): boolean {
	const bare = withoutWww(host);
	return bare === domain || bare.endsWith(`.${domain}`);
}

/**
 * A Search Console property on the verified domain: "sc-domain:x" when x is the
 * domain or one of its subdomains (a parent domain would cover other people's
 * sites), and a URL-prefix property on the same host, www or not.
 */
export function searchConsoleOnDomain(property: string, domain: string): boolean {
	if (property.startsWith("sc-domain:")) return hostInDomain(property.slice("sc-domain:".length), domain);
	try {
		return withoutWww(new URL(property).hostname) === domain;
	} catch {
		return false;
	}
}

/** The host of a GA4 web stream's default URI, which Google may give with or without a scheme. */
export function streamHost(defaultUri: string): string | null {
	const value = defaultUri.trim();
	if (!value) return null;
	try {
		return new URL(value.includes("://") ? value : `https://${value}`).hostname.toLowerCase();
	} catch {
		return null;
	}
}

/**
 * A whole line must be the token: a page that echoes the requested path back
 * (a "not found" page, say) would otherwise contain it.
 */
export function fileProves(body: string, token: string): boolean {
	return body
		.split("\n")
		.map((line) => line.trim())
		.some((line) => line === token || line === dnsRecord(token));
}

// A meta tag: matches '<meta name="a" content="b">', rejects '<metadata>'.
const META_TAG = /<meta\b[^>]*>/gi;
// One attribute, quoted or not: matches 'name="x"', "content='y'" and 'name=x'.
const ATTRIBUTE = /([a-z_:][-a-z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
// Where the head ends: matches '</head>' and '<body class="x">', rejects '<bodyguard>'.
const HEAD_END = /<\/head\s*>|<body[\s>]/i;

function attributes(tag: string): Map<string, string> {
	return [...tag.matchAll(ATTRIBUTE)].reduce((out, match) => {
		const name = match[1]?.toLowerCase();
		if (name && !out.has(name)) out.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? "").trim());
		return out;
	}, new Map<string, string>());
}

/** Only the <head> counts, so a comment or review posted on the page can't carry the tag. */
export function metaProves(html: string, token: string): boolean {
	const headEnd = html.search(HEAD_END);
	const head = headEnd === -1 ? html : html.slice(0, headEnd);
	return (head.match(META_TAG) ?? []).some((tag) => {
		const attrs = attributes(tag);
		return attrs.get("name")?.toLowerCase() === VERIFICATION_NAME && attrs.get("content") === token;
	});
}

export function dnsProves(records: readonly (readonly string[])[], token: string): boolean {
	return records.some((chunks) => chunks.join("").trim() === dnsRecord(token));
}

const HTTP_OK = 200;

async function defaultFetch(url: URL): Promise<FetchedPage | null> {
	const text = url.pathname.endsWith(".txt");
	try {
		return await safeFetch(url, {
			accept: text ? "text/plain,*/*;q=0.5" : "text/html,*/*;q=0.8",
			maxBytes: text ? MAX_FILE_BYTES : MAX_PAGE_BYTES,
		});
	} catch {
		return null;
	}
}

async function fetchOnDomain(
	url: URL,
	domain: string,
	fetchPage: NonNullable<VerificationDeps["fetchPage"]>,
): Promise<string | null> {
	const page = await fetchPage(url);
	if (!page || page.status !== HTTP_OK) return null;
	// A redirect to someone else's site proves nothing about this one.
	try {
		if (!hostInDomain(new URL(page.url).hostname, domain)) return null;
	} catch {
		return null;
	}
	return page.body;
}

async function fileProof(origin: string, domain: string, token: string, deps: VerificationDeps): Promise<boolean> {
	const fetchPage = deps.fetchPage ?? defaultFetch;
	const proves = async (path: string) => {
		const body = await fetchOnDomain(new URL(path, origin), domain, fetchPage);
		return body !== null && fileProves(body, token);
	};
	return (await proves(VERIFICATION_FILE_PATH)) || (await proves(tokenFilePath(token)));
}

async function metaProof(origin: string, domain: string, token: string, deps: VerificationDeps): Promise<boolean> {
	const body = await fetchOnDomain(new URL("/", origin), domain, deps.fetchPage ?? defaultFetch);
	return body !== null && metaProves(body, token);
}

async function dnsProof(domain: string, token: string, deps: VerificationDeps): Promise<boolean> {
	try {
		return dnsProves(await (deps.resolveTxt ?? resolveTxt)(domain), token);
	} catch {
		return false;
	}
}

/** The first method that shows the token for the website's domain, or null. */
export async function findProof(
	website: string,
	token: string,
	deps: VerificationDeps = {},
): Promise<{ domain: string; method: VerificationMethod } | null> {
	const domain = siteDomain(website);
	if (!domain) return null;
	const origin = normalizeAuditUrl(website).origin;
	if (await dnsProof(domain, token, deps)) return { domain, method: "dns" };
	if (await fileProof(origin, domain, token, deps)) return { domain, method: "file" };
	if (await metaProof(origin, domain, token, deps)) return { domain, method: "meta" };
	return null;
}
