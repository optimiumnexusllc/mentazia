/**
 * The analyses of the "Live" tab, as pure functions of the daily totals: per-crawler health, how fresh each page is
 * in the eyes of answer engines, pages they never read, and how the period compares with the one before.
 */

import { pagePath } from "../ai-traffic/analyze";
import { AI_CATALOG, type CrawlerKind } from "./catalog";
import { crawlerInfo, isAssetPath } from "./classify";

export interface CrawlerDailyRow {
	day: string;
	crawlerId: string;
	verification: string;
	status: number;
	hits: number;
	bytes?: number;
	signedHits?: number;
	challengedHits?: number;
	durationMs?: number;
	timedHits?: number;
}

export interface CrawlerRow {
	id: string;
	name: string;
	owner: string;
	kind: CrawlerKind;
	hits: number;
	verified: number;
	signed: number;
	spoofed: number;
	redirects: number;
	errors: number;
	/** 401, 403 and 429 answers, and firewall challenges: the crawler was turned away. */
	blocked: number;
	avgBytes: number | null;
	avgMs: number | null;
	lastDay: string;
	previousHits: number;
}

export type StatusClass = "2xx" | "3xx" | "4xx" | "5xx";

export interface CrawlerTotals {
	crawlerHits: number;
	verifiedHits: number;
	signedHits: number;
	spoofedHits: number;
	redirectHits: number;
	errorHits: number;
	blockedHits: number;
}

const REDIRECT = 300;
const CLIENT_ERROR = 400;
const SERVER_ERROR = 500;
const UPPER = 600;
const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
const TOO_MANY_REQUESTS = 429;
const BLOCK_STATUSES = new Set([UNAUTHORIZED, FORBIDDEN, TOO_MANY_REQUESTS]);
const SUCCESS = 200;
const STATUS_CLASSES: ReadonlyArray<readonly [StatusClass, number, number]> = [
	["2xx", SUCCESS, REDIRECT],
	["3xx", REDIRECT, CLIENT_ERROR],
	["4xx", CLIENT_ERROR, SERVER_ERROR],
	["5xx", SERVER_ERROR, UPPER],
];

/** Crawlers whose reading shows up in answers: everything but training. */
export const ANSWER_CRAWLER_IDS: readonly string[] = AI_CATALOG.filter((entry) => entry.kind !== "training").map(
	(entry) => entry.id,
);

/** Null for a request whose answer the collector could not see. */
export function statusClassOf(status: number): StatusClass | null {
	return STATUS_CLASSES.find(([, from, to]) => status >= from && status < to)?.[0] ?? null;
}

export function isBlockStatus(status: number): boolean {
	return BLOCK_STATUSES.has(status);
}

interface Accumulator extends CrawlerRow {
	bytesTotal: number;
	durationTotal: number;
	timed: number;
}

function emptyRow(id: string): Accumulator {
	const info = crawlerInfo(id);
	return {
		id: info.id,
		name: info.userAgent,
		owner: info.owner,
		kind: info.kind,
		hits: 0,
		verified: 0,
		signed: 0,
		spoofed: 0,
		redirects: 0,
		errors: 0,
		blocked: 0,
		avgBytes: null,
		avgMs: null,
		lastDay: "",
		previousHits: 0,
		bytesTotal: 0,
		durationTotal: 0,
		timed: 0,
	};
}

function withHits(entry: Accumulator, row: CrawlerDailyRow): Accumulator {
	const counted = (condition: boolean) => (condition ? row.hits : 0);
	return {
		...entry,
		hits: entry.hits + row.hits,
		bytesTotal: entry.bytesTotal + (row.bytes ?? 0),
		durationTotal: entry.durationTotal + (row.durationMs ?? 0),
		timed: entry.timed + (row.timedHits ?? 0),
		signed: entry.signed + (row.signedHits ?? 0),
		verified: entry.verified + counted(row.verification === "verified"),
		redirects: entry.redirects + counted(row.status >= REDIRECT && row.status < CLIENT_ERROR),
		errors: entry.errors + counted(row.status >= CLIENT_ERROR),
		blocked: entry.blocked + (isBlockStatus(row.status) ? row.hits : (row.challengedHits ?? 0)),
		lastDay: row.day > entry.lastDay ? row.day : entry.lastDay,
	};
}

function finish(entry: Accumulator): CrawlerRow {
	const { bytesTotal, durationTotal, timed, ...row } = entry;
	return {
		...row,
		avgBytes: row.hits ? Math.round(bytesTotal / row.hits) : null,
		avgMs: timed ? Math.round(durationTotal / timed) : null,
	};
}

function totalsOf(crawlers: CrawlerRow[]): CrawlerTotals {
	const sum = (pick: (row: CrawlerRow) => number) => crawlers.reduce((total, row) => total + pick(row), 0);
	return {
		crawlerHits: sum((row) => row.hits),
		verifiedHits: sum((row) => row.verified),
		signedHits: sum((row) => row.signed),
		spoofedHits: sum((row) => row.spoofed),
		redirectHits: sum((row) => row.redirects),
		errorHits: sum((row) => row.errors),
		blockedHits: sum((row) => row.blocked),
	};
}

/**
 * Per crawler, per day and per status class, impostors kept apart from every total. `previous` holds the rows of the
 * period before, for the comparison.
 */
export function summarizeCrawlers(rows: CrawlerDailyRow[], days: string[], previous: CrawlerDailyRow[] = []) {
	const byDay = new Map(days.map((day) => [day, { day, live: 0, index: 0, training: 0, agent: 0 }]));
	const crawlers = new Map<string, Accumulator>();
	const statuses = new Map<StatusClass, number>(STATUS_CLASSES.map(([name]) => [name, 0]));
	const entryFor = (id: string) => crawlers.get(id) ?? emptyRow(id);
	rows.forEach((row) => {
		const entry = entryFor(row.crawlerId);
		if (row.verification === "spoofed") {
			crawlers.set(row.crawlerId, { ...entry, spoofed: entry.spoofed + row.hits });
			return;
		}
		crawlers.set(row.crawlerId, withHits(entry, row));
		const status = statusClassOf(row.status);
		if (status) statuses.set(status, (statuses.get(status) ?? 0) + row.hits);
		const bucket = byDay.get(row.day);
		if (bucket) bucket[entry.kind] += row.hits;
	});
	previous
		.filter((row) => row.verification !== "spoofed")
		.forEach((row) => {
			const entry = entryFor(row.crawlerId);
			crawlers.set(row.crawlerId, { ...entry, previousHits: entry.previousHits + row.hits });
		});
	const list = [...crawlers.values()]
		.map(finish)
		.sort((a, b) => b.hits - a.hits || b.spoofed - a.spoofed || b.previousHits - a.previousHits);
	return {
		totals: totalsOf(list),
		previousHits: list.reduce((total, row) => total + row.previousHits, 0),
		crawlerDays: [...byDay.values()],
		statusClasses: [...statuses.entries()].map(([status, hits]) => ({ status, hits })),
		crawlers: list,
	};
}

export interface PageCrawlRow {
	path: string;
	hits: number;
	crawlers: number;
	lastDay: string;
}

export interface IndexedPage {
	url: string;
	lastmod: Date | null;
	googleClicks: number;
}

export interface PageFreshness {
	path: string;
	hits: number;
	crawlers: number;
	/** Last day an answer crawler read the page; "" when none did in the period. */
	lastCrawl: string;
	lastmod: string | null;
	/** Changed since the last time an answer crawler read it: AI still answers from the old version. */
	stale: boolean;
}

const DAY_LENGTH = 10;
const MAX_LISTED = 25;

/** The path of a sitemap URL, written as the collectors write it. */
export function pathOfUrl(url: string): string {
	try {
		return pagePath(new URL(url).pathname);
	} catch {
		return pagePath(url);
	}
}

/**
 * The pages of the sitemap set against the answer crawlers' reads: when each was last read and whether it changed
 * since, and the pages none of them read during the period. Pages outside the sitemap are listed by reads.
 */
export function pageFreshness(crawled: PageCrawlRow[], pages: IndexedPage[]) {
	const reads = new Map(crawled.filter((row) => !isAssetPath(row.path)).map((row) => [row.path, row]));
	const known = new Map(pages.map((page) => [pathOfUrl(page.url), page]));
	const rows: PageFreshness[] = [...new Set([...reads.keys(), ...known.keys()])].map((path) => {
		const read = reads.get(path);
		const lastmod = known.get(path)?.lastmod?.toISOString().slice(0, DAY_LENGTH) ?? null;
		const lastCrawl = read?.lastDay ?? "";
		return {
			path,
			hits: read?.hits ?? 0,
			crawlers: read?.crawlers ?? 0,
			lastCrawl,
			lastmod,
			stale: Boolean(lastmod && lastCrawl && lastmod > lastCrawl),
		};
	});
	const neverRead = rows.filter((row) => known.has(row.path) && !row.hits);
	return {
		pages: rows
			.filter((row) => row.hits)
			.sort((a, b) => Number(b.stale) - Number(a.stale) || b.hits - a.hits || a.path.localeCompare(b.path))
			.slice(0, MAX_LISTED),
		staleCount: rows.filter((row) => row.stale).length,
		neverRead: neverRead
			.sort((a, b) => (b.lastmod ?? "").localeCompare(a.lastmod ?? "") || a.path.localeCompare(b.path))
			.slice(0, MAX_LISTED)
			.map((row) => ({ path: row.path, lastmod: row.lastmod })),
		neverReadCount: neverRead.length,
		sitemapPages: known.size,
	};
}

/** Visits from AI against Google's clicks on the same landing page, when Search Console is linked. */
export function landingShare(landing: Array<{ path: string; visits: number }>, pages: IndexedPage[]) {
	const clicks = new Map(pages.map((page) => [pathOfUrl(page.url), page.googleClicks]));
	return landing.map((row) => {
		const google = clicks.get(row.path);
		return {
			...row,
			googleClicks: google ?? null,
			share: google === undefined || row.visits + google === 0 ? null : row.visits / (row.visits + google),
		};
	});
}

/** Relative change, or null when there was nothing to compare with. */
export function change(current: number, previous: number): number | null {
	return previous ? (current - previous) / previous : null;
}
