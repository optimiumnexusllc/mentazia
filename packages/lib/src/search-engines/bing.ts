/**
 * Bing Webmaster Tools, through the customer's own API key (Bing Webmaster →
 * Settings → API access). Only the JSON API is used: Microsoft retired the
 * SOAP and POX versions on 31 August 2026.
 *
 * Bing matters for GEO: ChatGPT's web answers track Bing's results closely.
 */

const API = "https://ssl.bing.com/webmaster/api.svc/json";

export class BingError extends Error {
	constructor(
		public readonly status: number,
		message: string,
	) {
		super(message);
	}
}

/** "/Date(1399100400000)/" or "/Date(1399100400000-0700)/" → Date. */
export function parseBingDate(value: unknown): Date | null {
	const match = typeof value === "string" ? value.match(/\/Date\((-?\d+)(?:[+-]\d{4})?\)\//) : null;
	if (!match?.[1]) return null;
	const date = new Date(Number(match[1]));
	// Bing uses year 1 (or 1601) for "never".
	return Number.isNaN(date.getTime()) || date.getUTCFullYear() < 1990 ? null : date;
}

async function call<T>(
	method: string,
	apiKey: string,
	params: Record<string, string>,
	fetcher: typeof fetch,
): Promise<T> {
	const query = new URLSearchParams({ ...params, apikey: apiKey });
	const response = await fetcher(`${API}/${method}?${query}`, {
		headers: { accept: "application/json" },
		signal: AbortSignal.timeout(30_000),
	});
	const json = (await response.json().catch(() => null)) as { d?: T; Message?: string } | null;
	if (!response.ok || !json || !("d" in json)) {
		throw new BingError(response.status, json?.Message ?? `HTTP ${response.status}`);
	}
	return json.d as T;
}

/** The sites the key can read, to check the customer's key and site address. */
export async function bingSites(
	apiKey: string,
	fetcher: typeof fetch = fetch,
): Promise<{ url: string; verified: boolean }[]> {
	const sites = await call<{ Url?: string; IsVerified?: boolean }[]>("GetUserSites", apiKey, {}, fetcher);
	return (sites ?? []).map((site) => ({ url: site.Url ?? "", verified: Boolean(site.IsVerified) }));
}

/** The site as registered in Bing, matched loosely (scheme, "www." and trailing slash aside). */
export function matchBingSite(sites: { url: string; verified: boolean }[], website: string): string | null {
	const bare = (value: string) =>
		value
			.toLowerCase()
			.replace(/^https?:\/\//, "")
			.replace(/^www\./, "")
			.replace(/\/+$/, "");
	const wanted = bare(website);
	return sites.find((site) => site.verified && bare(site.url) === wanted)?.url ?? null;
}

export interface BingQuery {
	query: string;
	clicks: number;
	impressions: number;
	/** Average position when shown, weighted by impressions. */
	position: number;
}

interface RawQueryStats {
	Query?: string;
	Clicks?: number;
	Impressions?: number;
	AvgImpressionPosition?: number;
	Date?: string;
}

/**
 * Bing returns weekly rows for every query since it has data; this keeps the
 * last 28 days and merges them per query.
 */
export function summarizeQueries(rows: RawQueryStats[], now = new Date(), limit = 50): BingQuery[] {
	const since = now.getTime() - 28 * 86_400_000;
	const byQuery = new Map<string, { clicks: number; impressions: number; weighted: number }>();
	for (const row of rows) {
		const date = parseBingDate(row.Date);
		if (!row.Query || (date && date.getTime() < since)) continue;
		const entry = byQuery.get(row.Query) ?? { clicks: 0, impressions: 0, weighted: 0 };
		const impressions = row.Impressions ?? 0;
		entry.clicks += row.Clicks ?? 0;
		entry.impressions += impressions;
		entry.weighted += (row.AvgImpressionPosition ?? 0) * impressions;
		byQuery.set(row.Query, entry);
	}
	return [...byQuery.entries()]
		.map(([query, entry]) => ({
			query,
			clicks: entry.clicks,
			impressions: entry.impressions,
			position: entry.impressions > 0 ? Math.round((entry.weighted / entry.impressions) * 10) / 10 : 0,
		}))
		.sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks)
		.slice(0, limit);
}

export async function bingQueries(
	apiKey: string,
	siteUrl: string,
	fetcher: typeof fetch = fetch,
): Promise<BingQuery[]> {
	return summarizeQueries(await call<RawQueryStats[]>("GetQueryStats", apiKey, { siteUrl }, fetcher));
}

export interface BingLinks {
	/** Pages of the site with the most links from other sites. */
	pages: { url: string; links: number }[];
	totalPages: number;
}

export async function bingInboundLinks(
	apiKey: string,
	siteUrl: string,
	fetcher: typeof fetch = fetch,
): Promise<BingLinks> {
	const result = await call<{ Links?: { Url?: string; Count?: number }[]; TotalPages?: number }>(
		"GetLinkCounts",
		apiKey,
		{ siteUrl, page: "0" },
		fetcher,
	);
	return {
		pages: (result?.Links ?? [])
			.map((link) => ({ url: link.Url ?? "", links: link.Count ?? 0 }))
			.filter((link) => link.url)
			.sort((a, b) => b.links - a.links),
		totalPages: result?.TotalPages ?? 0,
	};
}

export interface BingCrawl {
	url: string;
	httpStatus: number;
	lastCrawled: string | null;
	discovered: string | null;
}

/** When Bingbot last fetched each page, and what it got (Bing's API reports crawling, not index decisions). */
export async function bingCrawlInfo(
	apiKey: string,
	siteUrl: string,
	urls: readonly string[],
	fetcher: typeof fetch = fetch,
): Promise<BingCrawl[]> {
	const out: BingCrawl[] = [];
	for (const url of urls) {
		try {
			const info = await call<{ HttpStatus?: number; LastCrawledDate?: string; DiscoveryDate?: string }>(
				"GetUrlInfo",
				apiKey,
				{ siteUrl, url },
				fetcher,
			);
			out.push({
				url,
				httpStatus: info?.HttpStatus ?? 0,
				lastCrawled: parseBingDate(info?.LastCrawledDate)?.toISOString() ?? null,
				discovered: parseBingDate(info?.DiscoveryDate)?.toISOString() ?? null,
			});
		} catch (error) {
			// An unknown page answers with an error: Bing has not crawled it.
			if (error instanceof BingError && error.status >= 500) throw error;
			out.push({ url, httpStatus: 0, lastCrawled: null, discovered: null });
		}
	}
	return out;
}

export interface BingCrawlStats {
	date: string | null;
	inIndex: number;
	crawledPages: number;
	crawlErrors: number;
	blockedByRobots: number;
	code4xx: number;
	code5xx: number;
	inLinks: number;
}

interface RawCrawlStats {
	Date?: string;
	InIndex?: number;
	CrawledPages?: number;
	CrawlErrors?: number;
	BlockedByRobotsTxt?: number;
	Code4xx?: number;
	Code5xx?: number;
	InLinks?: number;
}

/** The latest day of GetCrawlStats: how many pages Bing holds in its index, and the crawl errors. */
export function latestCrawlStats(rows: readonly RawCrawlStats[]): BingCrawlStats | null {
	const dated = rows
		.map((row) => ({ row, date: parseBingDate(row.Date) }))
		.sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0));
	const latest = dated[0];
	if (!latest) return null;
	const { row } = latest;
	return {
		date: latest.date?.toISOString() ?? null,
		inIndex: row.InIndex ?? 0,
		crawledPages: row.CrawledPages ?? 0,
		crawlErrors: row.CrawlErrors ?? 0,
		blockedByRobots: row.BlockedByRobotsTxt ?? 0,
		code4xx: row.Code4xx ?? 0,
		code5xx: row.Code5xx ?? 0,
		inLinks: row.InLinks ?? 0,
	};
}

export async function bingCrawlStats(
	apiKey: string,
	siteUrl: string,
	fetcher: typeof fetch = fetch,
): Promise<BingCrawlStats | null> {
	const rows = await call<RawCrawlStats[]>("GetCrawlStats", apiKey, { siteUrl }, fetcher);
	return latestCrawlStats(rows ?? []);
}
