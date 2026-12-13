/**
 * The two DataForSEO products the SEO pages use, on the account the AI tracking
 * already uses (DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD, pay as you go):
 * - SERP API: organic positions on Google and Bing, with Google's AI Overview;
 * - Backlinks API: the links pointing to a site, its referring domains, gains and losses.
 */

import { getCredential } from "../secrets";

const API = "https://api.dataforseo.com/v3";
const OK = 20000;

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
	const login = getCredential("DATAFORSEO_LOGIN");
	const password = getCredential("DATAFORSEO_PASSWORD");
	if (!login || !password) throw new DataForSeoError(0, "not-configured");
	const response = await fetcher(`${API}${path}`, {
		method: "POST",
		headers: {
			Authorization: `Basic ${Buffer.from(`${login}:${password}`).toString("base64")}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify([task]),
		signal: AbortSignal.timeout(120_000),
	});
	const json = (await response.json().catch(() => null)) as DfsEnvelope | null;
	if (!response.ok || !json) throw new DataForSeoError(response.status, `HTTP ${response.status}`);
	if (json.status_code !== OK) throw new DataForSeoError(json.status_code ?? 0, json.status_message ?? "error");
	const first = json.tasks?.[0];
	if (!first) throw new DataForSeoError(0, "no task");
	if (first.status_code !== OK) throw new DataForSeoError(first.status_code ?? 0, first.status_message ?? "error");
	return (first.result ?? []) as T[];
}

/** Short codes the app explains. 40100/40101 = credentials, 40204 = product not activated, other 402xx = balance, 40501 = bad location or language. */
export function dataForSeoErrorCode(error: unknown): string {
	if (!(error instanceof DataForSeoError)) return "network";
	if (error.message === "not-configured") return "not-configured";
	if (error.code === 40204) return "access";
	if (error.code === 401 || (error.code >= 40100 && error.code < 40200)) return "credentials";
	if (error.code === 402 || (error.code >= 40200 && error.code < 40300)) return "balance";
	if (error.code >= 40500 && error.code < 40600) return "invalid";
	return "api";
}
