/**
 * The two DataForSEO products the SEO pages use, on the account the AI tracking
 * already uses (DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD, pay as you go):
 * - SERP API: organic positions on Google and Bing, with Google's AI Overview;
 * - Backlinks API: the links pointing to a site, its referring domains, gains and losses.
 */

import { getCredential } from "../secrets";

const API = "https://api.dataforseo.com/v3";
const OK = 20000;
/** "No search results": an empty page, not a failure. */
const NO_RESULTS = 40102;

export class DataForSeoError extends Error {
	constructor(
		public readonly code: number,
		message: string,
	) {
		super(message);
	}
}

export function dataForSeoConfigured(): boolean {
	return Boolean(getCredential("DATAFORSEO_LOGIN") && getCredential("DATAFORSEO_PASSWORD"));
}

interface DfsEnvelope {
	status_code?: number;
	status_message?: string;
	tasks?: { status_code?: number; status_message?: string; result?: unknown[] | null }[];
}

/** One live task; returns its first result (null when the engine had nothing, e.g. no results page). */
export async function dfsPost<T>(
	path: string,
	task: Record<string, unknown>,
	fetcher: typeof fetch = fetch,
): Promise<T | null> {
	const results = await dfsPostResults<T>(path, task, fetcher);
	return results[0] ?? null;
}

/** One live task; returns every result (Google Ads answers one result per keyword). */
export async function dfsPostResults<T>(
	path: string,
	task: Record<string, unknown>,
	fetcher: typeof fetch = fetch,
): Promise<T[]> {
	return dfsCall<T>(path, { method: "POST", body: JSON.stringify([task]) }, fetcher);
}

/** A GET endpoint, such as the account's own data (appendix/user_data), which DataForSEO does not bill. */
export async function dfsGet<T>(path: string, fetcher: typeof fetch = fetch): Promise<T[]> {
	return dfsCall<T>(path, { method: "GET" }, fetcher);
}

function authorization(): string {
	const login = getCredential("DATAFORSEO_LOGIN");
	const password = getCredential("DATAFORSEO_PASSWORD");
	if (!login || !password) throw new DataForSeoError(0, "not-configured");
	return `Basic ${Buffer.from(`${login}:${password}`).toString("base64")}`;
}

async function dfsCall<T>(
	path: string,
	init: { method: "GET" | "POST"; body?: string },
	fetcher: typeof fetch,
): Promise<T[]> {
	const response = await fetcher(`${API}${path}`, {
		...init,
		headers: { Authorization: authorization(), "Content-Type": "application/json" },
		signal: AbortSignal.timeout(120_000),
	});
	const json = (await response.json().catch(() => null)) as DfsEnvelope | null;
	if (!response.ok || !json) throw new DataForSeoError(response.status, `HTTP ${response.status}`);
	if (json.status_code !== OK) throw new DataForSeoError(json.status_code ?? 0, json.status_message ?? "error");
	const first = json.tasks?.[0];
	if (!first) throw new DataForSeoError(0, "no task");
	if (first.status_code === NO_RESULTS) return [];
	if (first.status_code !== OK) throw new DataForSeoError(first.status_code ?? 0, first.status_message ?? "error");
	return (first.result ?? []) as T[];
}

// https://docs.dataforseo.com/v3/appendix/errors/
const CREDENTIAL_CODES = new Set([401, 40100]);
const ACCESS_CODES = new Set([40104, 40201, 40204, 40207, 40208]);
const BALANCE_CODES = new Set([402, 40200, 40210]);

/**
 * Short codes the app explains: credentials, access (product not activated, account paused or unverified,
 * IP not allowed), balance, invalid (a field such as the location or language), api (anything worth retrying:
 * rate limits, the daily cost limit, an engine failure), network.
 */
export function dataForSeoErrorCode(error: unknown): string {
	if (!(error instanceof DataForSeoError)) return "network";
	if (error.message === "not-configured") return "not-configured";
	if (CREDENTIAL_CODES.has(error.code)) return "credentials";
	if (ACCESS_CODES.has(error.code)) return "access";
	if (BALANCE_CODES.has(error.code)) return "balance";
	if (error.code >= 40500 && error.code < 40600) return "invalid";
	return "api";
}
