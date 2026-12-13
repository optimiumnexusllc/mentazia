/**
 * Keeps the brand_page_index table in step with the sitemap and with what Google
 * and Bing say about each page. Runs every night, and on demand from the app.
 */

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db/db";
import { brandPageIndex } from "../db/schema";
import { type BingCrawlStats, bingCrawlInfo, bingCrawlStats } from "./bing";
import {
	type CoverageCounts,
	countCoverage,
	NIGHTLY_BING_CHECKS,
	NIGHTLY_INSPECTIONS,
	pageKey,
	planBingChecks,
	planInspections,
	stateFromInspection,
} from "./coverage";
import { GoogleError, inspectPage, pagesWithImpressions } from "./google";
import { searchConsoleRefusal } from "./site-ownership";
import {
	bingAccess,
	brandWebsite,
	googleErrorFrom,
	googleServiceAccount,
	saveSettings,
	searchSettings,
	siteSitemap,
	storeSnapshot,
} from "./sync";

type PageRow = typeof brandPageIndex.$inferSelect;

export interface CoverageSnapshot {
	counts: CoverageCounts;
	sitemapPages: number;
	inspected: number;
	bingChecked: number;
	bing: BingCrawlStats | null;
	google: "ok" | "skipped" | string;
	bingStatus: "ok" | "skipped" | string;
}

const CHUNK = 500;

/** Adds new sitemap pages, refreshes their dates, and drops pages no longer listed. */
async function mirrorSitemap(brandId: string, website: string): Promise<{ rows: PageRow[]; sitemapPages: number }> {
	const entries = await siteSitemap(website);
	const pages = entries.length > 0 ? entries : [{ url: new URL("/", website).toString(), lastmod: null }];
	for (let i = 0; i < pages.length; i += CHUNK) {
		await db
			.insert(brandPageIndex)
			.values(pages.slice(i, i + CHUNK).map((entry) => ({ brandId, url: entry.url, lastmod: entry.lastmod })))
			.onConflictDoUpdate({
				target: [brandPageIndex.brandId, brandPageIndex.url],
				set: { lastmod: sql`excluded.lastmod` },
			});
	}
	const listed = new Set(pages.map((entry) => entry.url));
	const existing = await db.select().from(brandPageIndex).where(eq(brandPageIndex.brandId, brandId));
	const gone = existing.filter((row) => !listed.has(row.url)).map((row) => row.url);
	for (let i = 0; i < gone.length; i += CHUNK) {
		await db
			.delete(brandPageIndex)
			.where(and(eq(brandPageIndex.brandId, brandId), inArray(brandPageIndex.url, gone.slice(i, i + CHUNK))));
	}
	return { rows: existing.filter((row) => listed.has(row.url)), sitemapPages: pages.length };
}

async function savePages(rows: PageRow[]): Promise<void> {
	for (let i = 0; i < rows.length; i += CHUNK) {
		await db
			.insert(brandPageIndex)
			.values(rows.slice(i, i + CHUNK))
			.onConflictDoUpdate({
				target: [brandPageIndex.brandId, brandPageIndex.url],
				set: {
					googleState: sql`excluded.google_state`,
					googleSource: sql`excluded.google_source`,
					googleCoverage: sql`excluded.google_coverage`,
					googleImpressions: sql`excluded.google_impressions`,
					googleClicks: sql`excluded.google_clicks`,
					googleLastCrawl: sql`excluded.google_last_crawl`,
					googleCheckedAt: sql`excluded.google_checked_at`,
					bingHttpStatus: sql`excluded.bing_http_status`,
					bingLastCrawl: sql`excluded.bing_last_crawl`,
					bingCheckedAt: sql`excluded.bing_checked_at`,
				},
			});
	}
}

/** Marks the pages Google showed in its results as indexed, and hands the rest back to inspection. */
function applyTraffic(rows: PageRow[], traffic: { url: string; clicks: number; impressions: number }[], now: Date) {
	const byKey = new Map(traffic.map((page) => [pageKey(page.url), page]));
	const changed: PageRow[] = [];
	for (const row of rows) {
		const seen = byKey.get(pageKey(row.url));
		if (seen && seen.impressions > 0) {
			Object.assign(row, {
				googleState: "indexed",
				googleSource: "traffic",
				googleCoverage: null,
				googleImpressions: Math.round(seen.impressions),
				googleClicks: Math.round(seen.clicks),
				googleCheckedAt: now,
			});
			changed.push(row);
		} else if (row.googleSource === "traffic") {
			// No impressions any more: still indexed as far as we know, but due for an inspection.
			Object.assign(row, { googleSource: null, googleImpressions: 0, googleClicks: 0, googleCheckedAt: null });
			changed.push(row);
		}
	}
	return changed;
}

async function coverGoogle(
	brandId: string,
	rows: PageRow[],
	locale: "fr" | "en",
	now: Date,
	budget: number,
): Promise<{ status: string; inspected: number }> {
	const account = googleServiceAccount();
	const property = (await searchSettings(brandId))?.googleProperty;
	if (!account || !property) return { status: "skipped", inspected: 0 };
	const refusal = await searchConsoleRefusal(brandId, property);
	if (refusal) return { status: refusal, inspected: 0 };
	try {
		const traffic = await pagesWithImpressions(account, property, now);
		await savePages(applyTraffic(rows, traffic, now));
	} catch (error) {
		return { status: googleErrorFrom(error), inspected: 0 };
	}
	return inspectPlanned(account, property, rows, locale, now, budget);
}

/** Inspects tonight's pages, saving as it goes; stops at the first refusal (quota or access). */
async function inspectPlanned(
	account: NonNullable<ReturnType<typeof googleServiceAccount>>,
	property: string,
	rows: PageRow[],
	locale: "fr" | "en",
	now: Date,
	budget: number,
): Promise<{ status: string; inspected: number }> {
	const byUrl = new Map(rows.map((row) => [row.url, row]));
	const done: PageRow[] = [];
	let inspected = 0;
	let status = "ok";
	for (const url of planInspections(rows, now, budget)) {
		const row = byUrl.get(url);
		if (!row) continue;
		try {
			const result = await inspectPage(account, property, url, locale);
			Object.assign(row, {
				googleState: stateFromInspection(result),
				googleSource: "inspection",
				googleCoverage: result.coverageState || null,
				googleLastCrawl: result.lastCrawlTime ? new Date(result.lastCrawlTime) : null,
				googleCheckedAt: new Date(),
			});
			done.push(row);
			inspected++;
		} catch (error) {
			status = error instanceof GoogleError && error.status === 429 ? "quota" : googleErrorFrom(error);
			break;
		}
		if (done.length >= 50) await savePages(done.splice(0));
	}
	await savePages(done);
	return { status, inspected };
}

async function coverBing(
	brandId: string,
	rows: PageRow[],
	now: Date,
	budget: number,
): Promise<{ status: string; checked: number; stats: BingCrawlStats | null }> {
	const access = await bingAccess(brandId);
	if ("code" in access) return { status: "skipped", checked: 0, stats: null };
	try {
		const stats = await bingCrawlStats(access.apiKey, access.siteUrl).catch(() => null);
		const urls = planBingChecks(rows, now, budget);
		const crawls = await bingCrawlInfo(access.apiKey, access.siteUrl, urls);
		const byUrl = new Map(rows.map((row) => [row.url, row]));
		const changed: PageRow[] = [];
		for (const crawl of crawls) {
			const row = byUrl.get(crawl.url);
			if (!row) continue;
			Object.assign(row, {
				bingHttpStatus: crawl.httpStatus || null,
				bingLastCrawl: crawl.lastCrawled ? new Date(crawl.lastCrawled) : null,
				bingCheckedAt: now,
			});
			changed.push(row);
		}
		await savePages(changed);
		return { status: "ok", checked: changed.length, stats };
	} catch {
		return { status: "api", checked: 0, stats: null };
	}
}

/** One coverage pass: sitemap, Google (traffic then inspections), Bing; then a snapshot for the trend. */
export async function syncCoverage(
	brandId: string,
	options: { locale?: "fr" | "en"; now?: Date; inspections?: number; bingChecks?: number } = {},
): Promise<CoverageSnapshot> {
	const now = options.now ?? new Date();
	const website = await brandWebsite(brandId);
	const { rows, sitemapPages } = await mirrorSitemap(brandId, website);
	// Pages new to the table were not in `rows`: read them back so they are planned too.
	const all =
		rows.length === sitemapPages
			? rows
			: await db.select().from(brandPageIndex).where(eq(brandPageIndex.brandId, brandId));
	const google = await coverGoogle(
		brandId,
		all,
		options.locale ?? "fr",
		now,
		options.inspections ?? NIGHTLY_INSPECTIONS,
	);
	const bing = await coverBing(brandId, all, now, options.bingChecks ?? NIGHTLY_BING_CHECKS);
	const snapshot: CoverageSnapshot = {
		counts: countCoverage(all),
		sitemapPages,
		inspected: google.inspected,
		bingChecked: bing.checked,
		bing: bing.stats,
		google: google.status,
		bingStatus: bing.status,
	};
	await storeSnapshot(brandId, "coverage", snapshot);
	await saveSettings(brandId, { coverageCheckedAt: now });
	return snapshot;
}

export type CoverageFilter = "problems" | "not-indexed" | "excluded" | "unknown" | "unchecked" | "indexed" | "all";

function filterWhere(brandId: string, filter: CoverageFilter) {
	const brand = eq(brandPageIndex.brandId, brandId);
	switch (filter) {
		case "problems":
			return and(
				brand,
				sql`(${brandPageIndex.googleState} in ('not-indexed','excluded','unknown') or (${brandPageIndex.bingCheckedAt} is not null and ${brandPageIndex.bingLastCrawl} is null))`,
			);
		case "unchecked":
			return and(brand, sql`${brandPageIndex.googleState} is null`);
		case "all":
			return brand;
		default:
			return and(brand, eq(brandPageIndex.googleState, filter));
	}
}

/** One page of the coverage table, newest pages first. */
export async function coveragePages(brandId: string, filter: CoverageFilter, offset = 0, limit = 50) {
	const where = filterWhere(brandId, filter);
	const [rows, [total]] = await Promise.all([
		db
			.select()
			.from(brandPageIndex)
			.where(where)
			.orderBy(
				desc(brandPageIndex.googleImpressions),
				sql`${brandPageIndex.lastmod} desc nulls last`,
				brandPageIndex.url,
			)
			.limit(limit)
			.offset(offset),
		db.select({ count: sql<number>`count(*)::int` }).from(brandPageIndex).where(where),
	]);
	return { rows, total: total?.count ?? 0 };
}

/** Live counts for the summary (the snapshot only says what they were at the last sync). */
export async function coverageCounts(brandId: string): Promise<CoverageCounts> {
	const rows = await db
		.select({
			googleState: brandPageIndex.googleState,
			googleSource: brandPageIndex.googleSource,
			bingCheckedAt: brandPageIndex.bingCheckedAt,
			bingLastCrawl: brandPageIndex.bingLastCrawl,
		})
		.from(brandPageIndex)
		.where(eq(brandPageIndex.brandId, brandId));
	return countCoverage(rows);
}

/** Pages search engines miss, for the GEO services plan: Google problems first, then pages Bing never crawled. */
export async function unindexedPages(brandId: string, limit = 10): Promise<string[]> {
	const { rows } = await coveragePages(brandId, "problems", 0, limit);
	return rows.map((row) => row.url);
}

const CSV_HEADER = [
	"url",
	"lastmod",
	"google_state",
	"google_source",
	"google_coverage",
	"google_impressions_28d",
	"google_clicks_28d",
	"google_last_crawl",
	"google_checked_at",
	"bing_http_status",
	"bing_last_crawl",
	"bing_checked_at",
];

function csvCell(value: unknown): string {
	if (value === null || value === undefined) return "";
	const text = value instanceof Date ? value.toISOString() : String(value);
	return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export async function coverageCsv(brandId: string): Promise<string> {
	const rows = await db
		.select()
		.from(brandPageIndex)
		.where(eq(brandPageIndex.brandId, brandId))
		.orderBy(brandPageIndex.url);
	const lines = rows.map((row) =>
		[
			row.url,
			row.lastmod,
			row.googleState,
			row.googleSource,
			row.googleCoverage,
			row.googleImpressions,
			row.googleClicks,
			row.googleLastCrawl,
			row.googleCheckedAt,
			row.bingHttpStatus,
			row.bingLastCrawl,
			row.bingCheckedAt,
		]
			.map(csvCell)
			.join(","),
	);
	return [CSV_HEADER.join(","), ...lines].join("\n");
}
