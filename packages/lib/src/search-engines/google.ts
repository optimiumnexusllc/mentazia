/**
 * Google Search Console, read-only, through one service account that every
 * customer adds as a user of their property (Search Console → Settings → Users
 * and permissions). No Google sign-in for customers, and no token per customer
 * to store: the account's key stays on the Mentazia server.
 *
 * - Performance: clicks, impressions, average position per query and page.
 *   Google counts AI Overviews and AI Mode appearances in these totals.
 * - URL inspection: whether Google has actually indexed a page, and why not.
 */

import { createSign } from "node:crypto";

export const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/webmasters/v3";
const INSPECT_URL = "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect";

export interface ServiceAccount {
	clientEmail: string;
	privateKey: string;
}

/**
 * The service account from GOOGLE_SERVICE_ACCOUNT_JSON: the JSON key Google
 * gives, as is or base64-encoded (easier to keep on one line in a .env file).
 */
export function serviceAccountFrom(raw: string | undefined): ServiceAccount | null {
	if (!raw?.trim()) return null;
	const text = raw.trim().startsWith("{") ? raw.trim() : Buffer.from(raw.trim(), "base64").toString("utf8");
	try {
		const json = JSON.parse(text) as { client_email?: unknown; private_key?: unknown };
		if (typeof json.client_email !== "string" || typeof json.private_key !== "string") return null;
		return { clientEmail: json.client_email, privateKey: json.private_key.replace(/\\n/g, "\n") };
	} catch {
		return null;
	}
}

/** A signed JWT asking Google for an access token (RFC 7523). */
export function signedAssertion(account: ServiceAccount, now = Date.now(), scope = GSC_SCOPE): string {
	const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
	const issuedAt = Math.floor(now / 1000);
	const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
		iss: account.clientEmail,
		scope,
		aud: TOKEN_URL,
		iat: issuedAt,
		exp: issuedAt + 3600,
	})}`;
	const signature = createSign("RSA-SHA256").update(unsigned).sign(account.privateKey).toString("base64url");
	return `${unsigned}.${signature}`;
}

export class GoogleError extends Error {
	constructor(
		public readonly status: number,
		message: string,
	) {
		super(message);
	}
}

const cachedTokens = new Map<string, { token: string; expiresAt: number }>();

/** An access token for the service account, per scope (Search Console, Analytics…). */
export async function accessToken(account: ServiceAccount, fetcher: typeof fetch, scope = GSC_SCOPE): Promise<string> {
	const cacheKey = `${account.clientEmail} ${scope}`;
	const cachedToken = cachedTokens.get(cacheKey);
	if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
		return cachedToken.token;
	}
	const response = await fetcher(TOKEN_URL, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
			assertion: signedAssertion(account, Date.now(), scope),
		}),
		signal: AbortSignal.timeout(20_000),
	});
	const json = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
	if (!response.ok || !json.access_token) throw new GoogleError(response.status, "token");
	cachedTokens.set(cacheKey, {
		token: json.access_token,
		expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
	});
	return json.access_token;
}

export function clearGoogleTokenCache(): void {
	cachedTokens.clear();
}

async function call<T>(
	account: ServiceAccount,
	url: string,
	init: { method?: string; body?: unknown },
	fetcher: typeof fetch,
): Promise<T> {
	const token = await accessToken(account, fetcher);
	const response = await fetcher(url, {
		method: init.method ?? "GET",
		headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
		body: init.body === undefined ? undefined : JSON.stringify(init.body),
		signal: AbortSignal.timeout(30_000),
	});
	const json = (await response.json().catch(() => ({}))) as T & { error?: { message?: string } };
	if (!response.ok) throw new GoogleError(response.status, json.error?.message ?? `HTTP ${response.status}`);
	return json;
}

/**
 * The property as Search Console names it: "sc-domain:example.com" for a
 * domain property, or a URL with its trailing slash for a URL-prefix property.
 */
export function normalizeProperty(input: string): string | null {
	const value = input.trim();
	if (/^sc-domain:[a-z0-9.-]+\.[a-z]{2,}$/i.test(value)) return value.toLowerCase();
	try {
		const url = new URL(value);
		if (!/^https?:$/.test(url.protocol)) return null;
		return `${url.origin}${url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`}`;
	} catch {
		return null;
	}
}

/** Whether a page belongs to the property, as Google requires for inspection. */
export function inProperty(property: string, pageUrl: string): boolean {
	try {
		const page = new URL(pageUrl);
		if (property.startsWith("sc-domain:")) {
			const domain = property.slice("sc-domain:".length);
			return page.hostname === domain || page.hostname.endsWith(`.${domain}`);
		}
		return pageUrl.startsWith(property);
	} catch {
		return false;
	}
}

/** The access level the service account has, which proves the customer added it. */
export async function propertyAccess(
	account: ServiceAccount,
	property: string,
	fetcher: typeof fetch = fetch,
): Promise<string> {
	const site = await call<{ permissionLevel?: string }>(
		account,
		`${API}/sites/${encodeURIComponent(property)}`,
		{},
		fetcher,
	);
	return site.permissionLevel ?? "";
}

export interface SearchConsoleSite {
	siteUrl: string;
	permissionLevel: string;
}

/** Every property the service account was added to (sites.list). */
export async function listSites(account: ServiceAccount, fetcher: typeof fetch = fetch): Promise<SearchConsoleSite[]> {
	const json = await call<{ siteEntry?: { siteUrl?: string; permissionLevel?: string }[] }>(
		account,
		`${API}/sites`,
		{},
		fetcher,
	);
	return (json.siteEntry ?? [])
		.filter((entry) => typeof entry.siteUrl === "string")
		.map((entry) => ({ siteUrl: entry.siteUrl as string, permissionLevel: entry.permissionLevel ?? "" }));
}

export interface PerformanceRow {
	key: string;
	clicks: number;
	impressions: number;
	ctr: number;
	position: number;
}

interface AnalyticsResponse {
	rows?: { keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number }[];
}

function rowsFrom(response: AnalyticsResponse): PerformanceRow[] {
	return (response.rows ?? []).map((row) => ({
		key: row.keys?.[0] ?? "",
		clicks: row.clicks ?? 0,
		impressions: row.impressions ?? 0,
		ctr: row.ctr ?? 0,
		position: Math.round((row.position ?? 0) * 10) / 10,
	}));
}

function day(date: Date): string {
	return date.toISOString().slice(0, 10);
}

export interface GooglePerformance {
	startDate: string;
	endDate: string;
	totals: { clicks: number; impressions: number; ctr: number; position: number };
	queries: PerformanceRow[];
	pages: PerformanceRow[];
}

/**
 * Search Console's RE2 filter for queries worth reading as questions: those that start with a
 * question word or carry a buying cue ("comment ouvrir un compte", "best crm vs hubspot"), or run
 * to five words or more ("banque en ligne sans frais sénégal"); "crm" alone is left out.
 */
export const QUESTION_QUERY_REGEX =
	"^(comment|quel|quelle|quels|quelles|pourquoi|combien|où|ou|qui|que|qu'|est-ce|peut-on|faut-il|how|what|which|why|where|who|when|can|is|are|does|do|should) |\\?$|(^| )(meilleur|meilleure|meilleurs|best|vs|avis|prix|tarif|review|alternative|top)( |$)|^([^ ]+ ){4,}[^ ]+$";

/** Question-like queries of the last 90 days (ending three days ago), most seen first. */
export async function questionQueries(
	account: ServiceAccount,
	property: string,
	now = new Date(),
	fetcher: typeof fetch = fetch,
	rowLimit = 500,
): Promise<PerformanceRow[]> {
	const end = new Date(now.getTime() - 3 * 86_400_000);
	const start = new Date(end.getTime() - 89 * 86_400_000);
	const response = await call<AnalyticsResponse>(
		account,
		`${API}/sites/${encodeURIComponent(property)}/searchAnalytics/query`,
		{
			method: "POST",
			body: {
				startDate: day(start),
				endDate: day(end),
				type: "web",
				dimensions: ["query"],
				rowLimit,
				dimensionFilterGroups: [
					{ filters: [{ dimension: "query", operator: "includingRegex", expression: QUESTION_QUERY_REGEX }] },
				],
			},
		},
		fetcher,
	);
	return rowsFrom(response);
}

/** The last 28 days of web search, ending three days ago (the days after are not final yet). */
export async function searchPerformance(
	account: ServiceAccount,
	property: string,
	now = new Date(),
	fetcher: typeof fetch = fetch,
): Promise<GooglePerformance> {
	const end = new Date(now.getTime() - 3 * 86_400_000);
	const start = new Date(end.getTime() - 27 * 86_400_000);
	const url = `${API}/sites/${encodeURIComponent(property)}/searchAnalytics/query`;
	const base = { startDate: day(start), endDate: day(end), type: "web" };
	const [totals, queries, pages] = await Promise.all([
		call<AnalyticsResponse>(account, url, { method: "POST", body: base }, fetcher),
		call<AnalyticsResponse>(
			account,
			url,
			{ method: "POST", body: { ...base, dimensions: ["query"], rowLimit: 50 } },
			fetcher,
		),
		call<AnalyticsResponse>(
			account,
			url,
			{ method: "POST", body: { ...base, dimensions: ["page"], rowLimit: 25 } },
			fetcher,
		),
	]);
	const total = rowsFrom(totals)[0];
	return {
		startDate: base.startDate,
		endDate: base.endDate,
		totals: {
			clicks: total?.clicks ?? 0,
			impressions: total?.impressions ?? 0,
			ctr: total?.ctr ?? 0,
			position: total?.position ?? 0,
		},
		queries: rowsFrom(queries),
		pages: rowsFrom(pages),
	};
}

export type IndexVerdict = "PASS" | "FAIL" | "NEUTRAL" | "UNKNOWN";

export interface GoogleIndexStatus {
	url: string;
	verdict: IndexVerdict;
	coverageState: string;
	pageFetchState: string;
	indexingState: string;
	robotsTxtState: string;
	lastCrawlTime: string | null;
	googleCanonical: string | null;
	userCanonical: string | null;
}

interface InspectionResponse {
	inspectionResult?: {
		indexStatusResult?: {
			verdict?: string;
			coverageState?: string;
			pageFetchState?: string;
			indexingState?: string;
			robotsTxtState?: string;
			lastCrawlTime?: string;
			googleCanonical?: string;
			userCanonical?: string;
		};
	};
}

export function parseInspection(url: string, json: InspectionResponse): GoogleIndexStatus {
	const result = json.inspectionResult?.indexStatusResult ?? {};
	const verdict = ["PASS", "FAIL", "NEUTRAL"].includes(result.verdict ?? "")
		? (result.verdict as IndexVerdict)
		: "UNKNOWN";
	return {
		url,
		verdict,
		coverageState: result.coverageState ?? "",
		pageFetchState: result.pageFetchState ?? "",
		indexingState: result.indexingState ?? "",
		robotsTxtState: result.robotsTxtState ?? "",
		lastCrawlTime: result.lastCrawlTime ?? null,
		googleCanonical: result.googleCanonical ?? null,
		userCanonical: result.userCanonical ?? null,
	};
}

/** What Google's index says about each page (Google allows 2,000 inspections a day per property). */
export async function inspectPages(
	account: ServiceAccount,
	property: string,
	urls: readonly string[],
	locale: "fr" | "en",
	fetcher: typeof fetch = fetch,
): Promise<GoogleIndexStatus[]> {
	const out: GoogleIndexStatus[] = [];
	for (const url of urls.filter((page) => inProperty(property, page))) {
		const json = await call<InspectionResponse>(
			account,
			INSPECT_URL,
			{
				method: "POST",
				body: { inspectionUrl: url, siteUrl: property, languageCode: locale === "fr" ? "fr-FR" : "en-US" },
			},
			fetcher,
		);
		out.push(parseInspection(url, json));
	}
	return out;
}

export interface PageTraffic {
	url: string;
	clicks: number;
	impressions: number;
}

/**
 * Every page that appeared in Google's results over the last 28 days. Such a page is
 * indexed, so it needs no inspection: this is what lets a whole site be covered
 * within the inspection quota.
 */
export async function pagesWithImpressions(
	account: ServiceAccount,
	property: string,
	now = new Date(),
	fetcher: typeof fetch = fetch,
	maxRows = 100_000,
): Promise<PageTraffic[]> {
	const end = new Date(now.getTime() - 3 * 86_400_000);
	const start = new Date(end.getTime() - 27 * 86_400_000);
	const url = `${API}/sites/${encodeURIComponent(property)}/searchAnalytics/query`;
	const pageSize = 25_000;
	const out: PageTraffic[] = [];
	for (let startRow = 0; startRow < maxRows; startRow += pageSize) {
		const response = await call<AnalyticsResponse>(
			account,
			url,
			{
				method: "POST",
				body: {
					startDate: day(start),
					endDate: day(end),
					type: "web",
					dimensions: ["page"],
					rowLimit: pageSize,
					startRow,
				},
			},
			fetcher,
		);
		const rows = rowsFrom(response);
		for (const row of rows) out.push({ url: row.key, clicks: row.clicks, impressions: row.impressions });
		if (rows.length < pageSize) break;
	}
	return out;
}

/** Inspects one page (one unit of the 2,000-a-day quota). */
export async function inspectPage(
	account: ServiceAccount,
	property: string,
	url: string,
	locale: "fr" | "en",
	fetcher: typeof fetch = fetch,
): Promise<GoogleIndexStatus> {
	const json = await call<InspectionResponse>(
		account,
		INSPECT_URL,
		{
			method: "POST",
			body: { inspectionUrl: url, siteUrl: property, languageCode: locale === "fr" ? "fr-FR" : "en-US" },
		},
		fetcher,
	);
	return parseInspection(url, json);
}
