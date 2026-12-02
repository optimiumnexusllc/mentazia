/**
 * Runs a brand's search-engine links and stores what they return: IndexNow
 * submissions, Search Console performance and index status, Bing queries,
 * inbound links and crawl dates. Used by the app ("Synchronize now") and by
 * the worker every night. Errors are stored as short codes the app explains.
 */

import { and, desc, eq, inArray, isNotNull, or } from "drizzle-orm";
import { db } from "../db/db";
import { brandSearchSettings, brandSearchSnapshots, brands } from "../db/schema";
import { openSecret } from "../secret-box";
import { parseRobots } from "../site-audit/robots";
import { normalizeAuditUrl, safeFetch } from "../site-audit/safe-fetch";
import {
	type BingCrawl,
	BingError,
	type BingLinks,
	type BingQuery,
	bingCrawlInfo,
	bingInboundLinks,
	bingQueries,
} from "./bing";
import {
	GoogleError,
	type GoogleIndexStatus,
	type GooglePerformance,
	inspectPages,
	propertyAccess,
	searchPerformance,
	serviceAccountFrom,
} from "./google";
import { type IndexNowOutcome, keyFileMatches, keyFileUrl, submitIndexNow } from "./indexnow";
import { readSitemap, type SitemapEntry } from "./sitemap";

/** How many of a site's pages are checked for indexing at each sync. */
export const KEY_PAGES = 10;
/** Snapshots kept per brand and engine (one a night is two months). */
const KEPT_SNAPSHOTS = 60;

export function googleServiceAccount() {
	return serviceAccountFrom(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
}

export async function searchSettings(brandId: string) {
	const [row] = await db.select().from(brandSearchSettings).where(eq(brandSearchSettings.brandId, brandId)).limit(1);
	return row ?? null;
}

async function saveSettings(brandId: string, values: Partial<typeof brandSearchSettings.$inferInsert>): Promise<void> {
	await db
		.insert(brandSearchSettings)
		.values({ brandId, ...values })
		.onConflictDoUpdate({ target: brandSearchSettings.brandId, set: { ...values, updatedAt: new Date() } });
}

async function brandWebsite(brandId: string): Promise<string> {
	const [brand] = await db.select({ website: brands.website }).from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!brand) throw new Error("brand");
	return normalizeAuditUrl(brand.website).toString();
}

/** The sitemap robots.txt announces, else /sitemap.xml. */
export async function siteSitemap(website: string): Promise<SitemapEntry[]> {
	const origin = new URL(website).origin;
	const robots = await safeFetch(new URL("/robots.txt", origin), { accept: "text/plain,*/*" }).catch(() => null);
	const announced = robots?.status === 200 ? parseRobots(robots.body).sitemaps[0] : undefined;
	return readSitemap(announced ?? new URL("/sitemap.xml", origin).toString()).catch(() => []);
}

/** The homepage, then the most recently changed pages of the sitemap. */
export function keyPagesFrom(website: string, entries: readonly SitemapEntry[], limit = KEY_PAGES): string[] {
	const home = new URL("/", website).toString();
	const recent = [...entries]
		.sort((a, b) => (b.lastmod?.getTime() ?? 0) - (a.lastmod?.getTime() ?? 0))
		.map((entry) => entry.url);
	return [...new Set([home, ...recent])].slice(0, limit);
}

async function storeSnapshot(brandId: string, provider: "google" | "bing", data: unknown): Promise<void> {
	await db.insert(brandSearchSnapshots).values({ brandId, provider, data });
	const old = await db
		.select({ id: brandSearchSnapshots.id })
		.from(brandSearchSnapshots)
		.where(and(eq(brandSearchSnapshots.brandId, brandId), eq(brandSearchSnapshots.provider, provider)))
		.orderBy(desc(brandSearchSnapshots.fetchedAt))
		.offset(KEPT_SNAPSHOTS);
	if (old.length > 0) {
		await db.delete(brandSearchSnapshots).where(
			inArray(
				brandSearchSnapshots.id,
				old.map((row) => row.id),
			),
		);
	}
}

export async function latestSnapshot<T>(
	brandId: string,
	provider: "google" | "bing",
): Promise<{ data: T; fetchedAt: Date } | null> {
	const [row] = await db
		.select()
		.from(brandSearchSnapshots)
		.where(and(eq(brandSearchSnapshots.brandId, brandId), eq(brandSearchSnapshots.provider, provider)))
		.orderBy(desc(brandSearchSnapshots.fetchedAt))
		.limit(1);
	return row ? { data: row.data as T, fetchedAt: row.fetchedAt } : null;
}

// ── IndexNow ───────────────────────────────────────────────────────────────

export type IndexNowRunResult =
	| { ok: true; outcome: IndexNowOutcome; submitted: number }
	| { ok: false; reason: "no-key" | "key-file" | "no-sitemap" | "nothing-new" | IndexNowOutcome };

/**
 * Sends the pages changed since the last run (all of them the first time, or
 * when forced). The key file must be on the site first: without it the engines
 * refuse every submission.
 */
export async function runIndexNow(brandId: string, options: { all?: boolean } = {}): Promise<IndexNowRunResult> {
	const settings = await searchSettings(brandId);
	if (!settings?.indexnowKey) return { ok: false, reason: "no-key" };
	const website = await brandWebsite(brandId);
	const entries = await siteSitemap(website);
	const firstUrl = entries[0]?.url;
	if (!firstUrl) {
		await saveSettings(brandId, {
			indexnowLastAt: new Date(),
			indexnowLastOutcome: "no-sitemap",
			indexnowLastCount: 0,
		});
		return { ok: false, reason: "no-sitemap" };
	}
	const host = new URL(firstUrl).hostname;
	const keyFile = keyFileUrl(`https://${host}/`, settings.indexnowKey);
	const file = await safeFetch(new URL(keyFile), { accept: "text/plain,*/*", maxBytes: 1_000 }).catch(() => null);
	if (!keyFileMatches(file?.status === 200 ? file.body : null, settings.indexnowKey)) {
		await saveSettings(brandId, { indexnowHost: host, indexnowVerifiedAt: null, indexnowLastOutcome: "key-file" });
		return { ok: false, reason: "key-file" };
	}
	const cursor = options.all ? null : settings.indexnowCursor;
	// Pages without a date are sent the first time only, since we can't tell when they change.
	const changed = entries.filter((entry) => (cursor ? (entry.lastmod?.getTime() ?? 0) > cursor.getTime() : true));
	if (changed.length === 0) {
		await saveSettings(brandId, {
			indexnowHost: host,
			indexnowVerifiedAt: new Date(),
			indexnowLastOutcome: "nothing-new",
			indexnowLastCount: 0,
		});
		return { ok: false, reason: "nothing-new" };
	}
	const result = await submitIndexNow({ host, key: settings.indexnowKey, urls: changed.map((entry) => entry.url) });
	const newest = entries.reduce<Date | null>(
		(max, entry) => (entry.lastmod && (!max || entry.lastmod > max) ? entry.lastmod : max),
		cursor,
	);
	const accepted = result.outcome === "accepted" || result.outcome === "pending";
	await saveSettings(brandId, {
		indexnowHost: host,
		indexnowVerifiedAt: new Date(),
		indexnowLastAt: new Date(),
		indexnowLastOutcome: result.outcome,
		indexnowLastCount: result.submitted,
		...(accepted ? { indexnowCursor: newest ?? new Date() } : {}),
	});
	return accepted
		? { ok: true, outcome: result.outcome, submitted: result.submitted }
		: { ok: false, reason: result.outcome };
}

// ── Google Search Console ──────────────────────────────────────────────────

export interface GoogleSnapshot {
	property: string;
	performance: GooglePerformance;
	pages: GoogleIndexStatus[];
}

function googleErrorCode(error: unknown): string {
	if (error instanceof GoogleError) {
		if (error.message === "token") return "token";
		if (error.status === 403 || error.status === 404) return "no-access";
		if (error.status === 429) return "quota";
		return "api";
	}
	return "network";
}

export async function syncGoogle(brandId: string, locale: "fr" | "en" = "fr"): Promise<{ ok: boolean; code?: string }> {
	const account = googleServiceAccount();
	const settings = await searchSettings(brandId);
	if (!account) return { ok: false, code: "not-configured" };
	if (!settings?.googleProperty) return { ok: false, code: "no-property" };
	try {
		await propertyAccess(account, settings.googleProperty);
		const website = await brandWebsite(brandId);
		const performance = await searchPerformance(account, settings.googleProperty);
		const pages = await inspectPages(
			account,
			settings.googleProperty,
			keyPagesFrom(website, await siteSitemap(website)),
			locale,
		);
		await storeSnapshot(brandId, "google", {
			property: settings.googleProperty,
			performance,
			pages,
		} satisfies GoogleSnapshot);
		await saveSettings(brandId, { googleStatus: "ok", googleError: null, googleCheckedAt: new Date() });
		return { ok: true };
	} catch (error) {
		const code = googleErrorCode(error);
		await saveSettings(brandId, { googleStatus: "error", googleError: code, googleCheckedAt: new Date() });
		return { ok: false, code };
	}
}

// ── Bing Webmaster Tools ───────────────────────────────────────────────────

export interface BingSnapshot {
	siteUrl: string;
	queries: BingQuery[];
	links: BingLinks;
	pages: BingCrawl[];
}

export async function syncBing(brandId: string): Promise<{ ok: boolean; code?: string }> {
	const settings = await searchSettings(brandId);
	const apiKey = settings?.bingApiKey ? openSecret(settings.bingApiKey) : null;
	if (!settings?.bingApiKey) return { ok: false, code: "no-key" };
	if (!apiKey) {
		// Sealed with another server secret: the customer has to enter the key again.
		await saveSettings(brandId, { bingStatus: "error", bingError: "key-unreadable", bingCheckedAt: new Date() });
		return { ok: false, code: "key-unreadable" };
	}
	if (!settings.bingSiteUrl) return { ok: false, code: "no-site" };
	try {
		const website = await brandWebsite(brandId);
		const [queries, links] = await Promise.all([
			bingQueries(apiKey, settings.bingSiteUrl),
			bingInboundLinks(apiKey, settings.bingSiteUrl),
		]);
		const pages = await bingCrawlInfo(apiKey, settings.bingSiteUrl, keyPagesFrom(website, await siteSitemap(website)));
		await storeSnapshot(brandId, "bing", {
			siteUrl: settings.bingSiteUrl,
			queries,
			links,
			pages,
		} satisfies BingSnapshot);
		await saveSettings(brandId, { bingStatus: "ok", bingError: null, bingCheckedAt: new Date() });
		return { ok: true };
	} catch (error) {
		const code =
			error instanceof BingError ? (error.status === 401 || error.status === 403 ? "no-access" : "api") : "network";
		await saveSettings(brandId, { bingStatus: "error", bingError: code, bingCheckedAt: new Date() });
		return { ok: false, code };
	}
}

// ── Nightly ────────────────────────────────────────────────────────────────

export interface NightlyResult {
	brands: number;
	indexnow: number;
	google: number;
	bing: number;
	failed: number;
}

/** Every linked brand not synced in the last 20 hours, one after the other (quotas are per site). */
export async function syncAllSearchEngines(now = new Date()): Promise<NightlyResult> {
	const stale = new Date(now.getTime() - 20 * 3_600_000);
	const rows = await db
		.select()
		.from(brandSearchSettings)
		.where(
			or(
				and(eq(brandSearchSettings.indexnowEnabled, true), isNotNull(brandSearchSettings.indexnowKey)),
				isNotNull(brandSearchSettings.googleProperty),
				isNotNull(brandSearchSettings.bingApiKey),
			),
		);
	const result: NightlyResult = { brands: rows.length, indexnow: 0, google: 0, bing: 0, failed: 0 };
	const due = (at: Date | null) => !at || at < stale;
	for (const row of rows) {
		try {
			if (row.indexnowEnabled && row.indexnowKey && due(row.indexnowLastAt)) {
				const run = await runIndexNow(row.brandId);
				if (run.ok) result.indexnow++;
			}
			if (row.googleProperty && due(row.googleCheckedAt) && (await syncGoogle(row.brandId)).ok) result.google++;
			if (row.bingApiKey && due(row.bingCheckedAt) && (await syncBing(row.brandId)).ok) result.bing++;
		} catch (error) {
			result.failed++;
			console.error("[search-engines]", row.brandId, error);
		}
	}
	return result;
}
