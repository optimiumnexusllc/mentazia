/**
 * IndexNow (indexnow.org): tells Bing (and Yandex, Seznam, Naver…) the moment
 * a page is published or changed, instead of waiting for their crawler. Bing
 * shares submissions with the other participating engines.
 *
 * Ownership is proven by a text file named after the key, at the site's root,
 * containing the key.
 */

import { randomBytes } from "node:crypto";

export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
/** The protocol's limit per request. */
export const INDEXNOW_MAX_URLS = 10_000;

const KEY = /^[a-zA-Z0-9-]{8,128}$/;

export function isIndexNowKey(value: string): boolean {
	return KEY.test(value);
}

/** 32 hexadecimal characters, the format the search engines suggest. */
export function generateIndexNowKey(): string {
	return randomBytes(16).toString("hex");
}

export function keyFileUrl(siteUrl: string, key: string): string {
	return new URL(`/${key}.txt`, siteUrl).toString();
}

/** Whether a fetched key file proves the key: exactly the key, whitespace aside. */
export function keyFileMatches(body: string | null, key: string): boolean {
	return body !== null && body.trim() === key;
}

/**
 * The URLs on exactly this host (the protocol refuses the whole request when one
 * is not; "www.example.com" and "example.com" are different hosts), without repeats.
 */
export function urlsForHost(urls: readonly string[], host: string): string[] {
	const out = new Set<string>();
	for (const url of urls) {
		try {
			const parsed = new URL(url);
			if (/^https?:$/.test(parsed.protocol) && parsed.hostname.toLowerCase() === host.toLowerCase()) {
				parsed.hash = "";
				out.add(parsed.toString());
			}
		} catch {
			// Not a URL: skipped.
		}
	}
	return [...out];
}

export type IndexNowOutcome =
	| "accepted"
	| "pending"
	| "invalid"
	| "key-rejected"
	| "wrong-host"
	| "rate-limited"
	| "error";

/** The protocol's documented answers. */
export function indexNowOutcome(status: number): IndexNowOutcome {
	if (status === 200) return "accepted";
	if (status === 202) return "pending";
	if (status === 400) return "invalid";
	if (status === 403) return "key-rejected";
	if (status === 422) return "wrong-host";
	if (status === 429) return "rate-limited";
	return "error";
}

export interface IndexNowSubmission {
	outcome: IndexNowOutcome;
	status: number;
	submitted: number;
}

/**
 * Sends URLs of one host, 10,000 at a time. Stops at the first refusal: a bad
 * key or a rate limit would refuse the next batches too.
 */
export async function submitIndexNow(
	input: { host: string; key: string; keyLocation?: string; urls: readonly string[] },
	fetcher: typeof fetch = fetch,
): Promise<IndexNowSubmission> {
	const urls = urlsForHost(input.urls, input.host);
	if (urls.length === 0) return { outcome: "invalid", status: 0, submitted: 0 };
	let submitted = 0;
	let status = 0;
	for (let start = 0; start < urls.length; start += INDEXNOW_MAX_URLS) {
		const batch = urls.slice(start, start + INDEXNOW_MAX_URLS);
		try {
			const response = await fetcher(INDEXNOW_ENDPOINT, {
				method: "POST",
				headers: { "content-type": "application/json; charset=utf-8" },
				body: JSON.stringify({
					host: input.host,
					key: input.key,
					...(input.keyLocation ? { keyLocation: input.keyLocation } : {}),
					urlList: batch,
				}),
				signal: AbortSignal.timeout(30_000),
			});
			status = response.status;
			await response.body?.cancel().catch(() => undefined);
		} catch {
			return { outcome: "error", status: 0, submitted };
		}
		const outcome = indexNowOutcome(status);
		if (outcome !== "accepted" && outcome !== "pending") return { outcome, status, submitted };
		submitted += batch.length;
	}
	return { outcome: indexNowOutcome(status), status, submitted };
}
