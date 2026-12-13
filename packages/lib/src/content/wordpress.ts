/**
 * Sends a draft to the customer's WordPress through the core REST API
 * (/wp-json/wp/v2/posts or /pages), authenticated with an application password
 * (Basic auth, HTTPS only). Always as a draft: a post already published on the
 * site is never overwritten.
 */

import { assertPublicUrl, normalizeAuditUrl, pinnedRequest, UnsafeUrlError } from "../site-audit/safe-fetch";

export type WordPressType = "posts" | "pages";

export interface WordPressCredentials {
	siteUrl: string;
	username: string;
	password: string;
	type: WordPressType;
}

export type WordPressErrorCode =
	| "unsafe-url"
	| "https-required"
	| "credentials"
	| "forbidden"
	| "no-rest"
	| "redirect"
	| "published"
	| "gone"
	| "network"
	| "api";

export class WordPressError extends Error {
	constructor(public readonly code: WordPressErrorCode) {
		super(code);
	}
}

export interface WordPressDeps {
	fetcher?: typeof fetch;
	/** Refuses hosts on private networks; replaced in tests, which have no DNS. */
	checkUrl?: (url: URL) => Promise<void>;
}

const TIMEOUT_MS = 20_000;
const MAX_RESPONSE_BYTES = 2_000_000;

/**
 * The default transport: one request on a connection pinned to the address that
 * was checked, so DNS can't be switched to a private address between the check
 * and the call. Redirects are never followed.
 */
const pinnedFetch: typeof fetch = async (input, init) => {
	const answer = await pinnedRequest(new URL(String(input)), {
		method: init?.method === "POST" ? "POST" : "GET",
		headers: Object.fromEntries(new Headers(init?.headers).entries()),
		body: typeof init?.body === "string" ? init.body : undefined,
		timeoutMs: TIMEOUT_MS,
		maxBytes: MAX_RESPONSE_BYTES,
	});
	const empty = [204, 205, 304].includes(answer.status);
	return new Response(empty ? null : answer.body, { status: answer.status, headers: answer.headers });
};
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_GONE = 410;
const HTTP_REDIRECTS_FROM = 300;
const HTTP_REDIRECTS_TO = 400;
/** Statuses WordPress lets an editor still change before anyone sees the post. */
const UNPUBLISHED = new Set(["draft", "pending", "auto-draft"]);
/** A post in the bin is as good as gone: the next send makes a new draft. */
const TRASHED = "trash";

/** The site's address without query, fragment or trailing slash; WordPress may live in a sub-folder. */
export function normalizeSiteUrl(input: string): string {
	let url: URL;
	try {
		url = normalizeAuditUrl(input);
	} catch {
		throw new WordPressError("unsafe-url");
	}
	if (url.protocol !== "https:") throw new WordPressError("https-required");
	const path = url.pathname.split("/").filter(Boolean).join("/");
	return path ? `${url.origin}/${path}` : url.origin;
}

export function restUrl(siteUrl: string, route: string): URL {
	return new URL(`${siteUrl}/wp-json/wp/v2/${route}`);
}

/** WordPress shows application passwords in groups of four ("abcd efgh …"); the spaces are not part of it. */
function authorization(credentials: WordPressCredentials): string {
	const password = credentials.password.split(" ").join("");
	return `Basic ${Buffer.from(`${credentials.username}:${password}`).toString("base64")}`;
}

function errorFor(status: number): WordPressError {
	if (status >= HTTP_REDIRECTS_FROM && status < HTTP_REDIRECTS_TO) return new WordPressError("redirect");
	if (status === HTTP_UNAUTHORIZED) return new WordPressError("credentials");
	if (status === HTTP_FORBIDDEN) return new WordPressError("forbidden");
	if (status === HTTP_NOT_FOUND) return new WordPressError("no-rest");
	if (status === HTTP_GONE) return new WordPressError("gone");
	return new WordPressError("api");
}

async function wpRequest(
	credentials: WordPressCredentials,
	route: string,
	init: { method: "GET" | "POST"; body?: Record<string, unknown> },
	deps: WordPressDeps,
): Promise<Record<string, unknown>> {
	const url = restUrl(normalizeSiteUrl(credentials.siteUrl), route);
	try {
		await (deps.checkUrl ?? assertPublicUrl)(url);
	} catch (error) {
		throw error instanceof UnsafeUrlError ? new WordPressError("unsafe-url") : error;
	}
	const response = await (deps.fetcher ?? pinnedFetch)(url, {
		method: init.method,
		headers: {
			Authorization: authorization(credentials),
			Accept: "application/json",
			...(init.body ? { "Content-Type": "application/json" } : {}),
		},
		body: init.body ? JSON.stringify(init.body) : undefined,
		// Credentials are never replayed to wherever a redirect points.
		redirect: "manual",
		signal: AbortSignal.timeout(TIMEOUT_MS),
	}).catch(() => {
		throw new WordPressError("network");
	});
	if (!response.ok) throw errorFor(response.status);
	const json = (await response.json().catch(() => null)) as unknown;
	// A site without the REST API answers its home page, in HTML.
	if (!json || typeof json !== "object" || Array.isArray(json)) throw new WordPressError("no-rest");
	return json as Record<string, unknown>;
}

/** Checks the credentials; returns the WordPress user's display name. */
export async function checkWordPress(credentials: WordPressCredentials, deps: WordPressDeps = {}): Promise<string> {
	const me = await wpRequest(credentials, "users/me?context=edit", { method: "GET" }, deps);
	return typeof me.name === "string" ? me.name : credentials.username;
}

export interface WordPressPost {
	title: string;
	content: string;
	excerpt: string;
	slug?: string;
}

export interface PushedPost {
	id: number;
	link: string;
	status: string;
}

function pushedFrom(json: Record<string, unknown>): PushedPost {
	if (typeof json.id !== "number") throw new WordPressError("api");
	return {
		id: json.id,
		link: typeof json.link === "string" ? json.link : "",
		status: typeof json.status === "string" ? json.status : "",
	};
}

async function existingStatus(
	credentials: WordPressCredentials,
	id: number,
	deps: WordPressDeps,
): Promise<string | null> {
	try {
		const post = await wpRequest(credentials, `${credentials.type}/${id}?context=edit`, { method: "GET" }, deps);
		return typeof post.status === "string" ? post.status : null;
	} catch (error) {
		// Not found (404, or 410 once deleted for good): the post is gone.
		if (error instanceof WordPressError && (error.code === "no-rest" || error.code === "gone")) return null;
		throw error;
	}
}

/** Creates the draft, or updates the one sent before if it is still a draft on the site. */
export async function pushToWordPress(
	credentials: WordPressCredentials,
	post: WordPressPost,
	existingId: number | null,
	deps: WordPressDeps = {},
): Promise<PushedPost> {
	const body: Record<string, unknown> = {
		title: post.title,
		content: post.content,
		status: "draft",
		...(credentials.type === "posts" && post.excerpt ? { excerpt: post.excerpt } : {}),
		...(post.slug ? { slug: post.slug } : {}),
	};
	const found = existingId ? await existingStatus(credentials, existingId, deps) : null;
	const status = found === TRASHED ? null : found;
	if (status !== null && !UNPUBLISHED.has(status)) throw new WordPressError("published");
	const route = status !== null ? `${credentials.type}/${existingId}` : credentials.type;
	return pushedFrom(await wpRequest(credentials, route, { method: "POST", body }, deps));
}
