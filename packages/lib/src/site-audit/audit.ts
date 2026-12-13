import { decodeEntities } from "./html";
import { markdownVersionCheck } from "./markdown-check";
import { isAllowed, parseRobots, type Robots } from "./robots";
import { type FetchedPage, normalizeAuditUrl, safeFetch } from "./safe-fetch";
import {
	brokenLinksCheck,
	canonicalCheck,
	fetchPageSpeed,
	hreflangCheck,
	internalLinks,
	type LinkStatus,
	pageSpeedCheck,
	type SeoCheckResult,
} from "./seo-checks";

export { decodeEntities } from "./html";

/**
 * A technical check of whether AI assistants can reach and read a site: which AI
 * crawlers robots.txt lets in, whether the page's text exists without running
 * JavaScript (most AI crawlers don't run it), and the signals that help an
 * answer engine understand and cite the page.
 */

import { AI_CRAWLERS, type CrawlerSpec } from "./crawlers";

export { AI_CRAWLERS, type CrawlerRole, type CrawlerSpec } from "./crawlers";

export type CheckStatus = "pass" | "warn" | "fail";

export type CheckId =
	| "reachable"
	| "https"
	| "answer-crawlers"
	| "training-crawlers"
	| "robots-txt"
	| "sitemap"
	| "llms-txt"
	| "markdown-version"
	| "server-rendered"
	| "structured-data"
	| "meta"
	| "indexable"
	| "open-graph"
	| "canonical"
	| "hreflang"
	| "broken-links"
	| "page-speed";

export interface AuditCheck {
	id: CheckId;
	status: CheckStatus;
	weight: number;
	/** Facts the page shows next to the verdict; keys depend on the check. */
	details: Record<string, string | number | boolean | string[]>;
}

export interface CrawlerAccess extends CrawlerSpec {
	allowed: boolean;
}

export interface SiteAuditResult {
	url: string;
	finalUrl: string | null;
	auditedAt: string;
	score: number;
	grade: "A" | "B" | "C" | "D" | "E";
	checks: AuditCheck[];
	crawlers: CrawlerAccess[];
}

const WEIGHTS: Record<CheckId, number> = {
	reachable: 15,
	https: 5,
	"answer-crawlers": 20,
	"training-crawlers": 5,
	"robots-txt": 3,
	sitemap: 8,
	"llms-txt": 4,
	"markdown-version": 2,
	"server-rendered": 15,
	"structured-data": 10,
	meta: 6,
	indexable: 6,
	"open-graph": 3,
	canonical: 4,
	hreflang: 2,
	"broken-links": 5,
	"page-speed": 8,
};

const FACTOR: Record<CheckStatus, number> = { pass: 1, warn: 0.5, fail: 0 };

export function scoreChecks(checks: AuditCheck[]): number {
	const total = checks.reduce((sum, check) => sum + check.weight, 0);
	if (total === 0) return 0;
	const earned = checks.reduce((sum, check) => sum + check.weight * FACTOR[check.status], 0);
	return Math.round((earned / total) * 100);
}

export function gradeFor(score: number): SiteAuditResult["grade"] {
	if (score >= 85) return "A";
	if (score >= 70) return "B";
	if (score >= 55) return "C";
	if (score >= 40) return "D";
	return "E";
}

function check(id: CheckId, status: CheckStatus, details: AuditCheck["details"] = {}): AuditCheck {
	return { id, status, weight: WEIGHTS[id], details };
}

function fromSeo(id: CheckId, result: SeoCheckResult): AuditCheck {
	return check(id, result.status, result.details);
}

/** Visible words a crawler that doesn't run JavaScript would read. */
export function visibleWordCount(html: string): number {
	const text = html
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
		.replace(/<svg[\s\S]*?<\/svg>/gi, " ")
		.replace(/<[^>]+>/g, " ")
		.replace(/&[a-z#0-9]+;/gi, " ");
	return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]{2,}/u.test(word)).length;
}

export function metaContent(html: string, attr: "name" | "property", key: string): string | undefined {
	const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
	for (const tag of tags) {
		const keyMatch = tag.match(new RegExp(`${attr}\\s*=\\s*["']([^"']+)["']`, "i"));
		if (keyMatch?.[1]?.toLowerCase() !== key) continue;
		const content = tag.match(/content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i);
		return decodeEntities(content?.[1] ?? content?.[2] ?? "").trim() || undefined;
	}
	return undefined;
}

function addTypes(types: Set<string>, type: unknown) {
	const values = Array.isArray(type) ? type : [type];
	for (const value of values) if (typeof value === "string") types.add(value);
}

function collectTypes(types: Set<string>, node: unknown) {
	if (Array.isArray(node)) {
		for (const item of node) collectTypes(types, item);
		return;
	}
	if (!node || typeof node !== "object") return;
	const record = node as Record<string, unknown>;
	addTypes(types, record["@type"]);
	if (record["@graph"]) collectTypes(types, record["@graph"]);
}

/** schema.org types declared in JSON-LD blocks. */
export function jsonLdTypes(html: string): string[] {
	const types = new Set<string>();
	const blocks = html.match(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) ?? [];
	for (const block of blocks) {
		const json = block.replace(/^<script[^>]*>/i, "").replace(/<\/script>$/i, "");
		try {
			collectTypes(types, JSON.parse(json));
		} catch {
			// A broken block still counts as an attempt; it just declares nothing we can read.
		}
	}
	return [...types].sort();
}

function serverRenderedCheck(html: string): AuditCheck {
	const words = visibleWordCount(html);
	return check("server-rendered", words >= 150 ? "pass" : words >= 50 ? "warn" : "fail", { words });
}

function structuredDataCheck(html: string): AuditCheck {
	const types = jsonLdTypes(html);
	if (types.length > 0) return check("structured-data", "pass", { types });
	return check("structured-data", /application\/ld\+json/i.test(html) ? "warn" : "fail", { types });
}

function metaCheck(html: string): AuditCheck {
	const title =
		html
			.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
			?.replace(/\s+/g, " ")
			.trim() ?? "";
	const description = metaContent(html, "name", "description") ?? "";
	const lang = html.match(/<html[^>]*\blang\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
	const present = [title, description, lang].filter(Boolean).length;
	const status: CheckStatus = present === 3 ? "pass" : title ? "warn" : "fail";
	return check("meta", status, { title, description, lang });
}

function indexableCheck(page: FetchedPage): AuditCheck {
	const robots = `${metaContent(page.body, "name", "robots") ?? ""} ${page.headers.get("x-robots-tag") ?? ""}`
		.trim()
		.toLowerCase();
	return check("indexable", robots.includes("noindex") ? "fail" : "pass", { robots });
}

function openGraphCheck(html: string): AuditCheck {
	const present = [metaContent(html, "property", "og:title"), metaContent(html, "property", "og:image")].filter(
		Boolean,
	).length;
	return check("open-graph", present === 2 ? "pass" : present === 1 ? "warn" : "fail", {});
}

export function analyzeHomepage(page: FetchedPage): AuditCheck[] {
	return [
		serverRenderedCheck(page.body),
		structuredDataCheck(page.body),
		metaCheck(page.body),
		indexableCheck(page),
		openGraphCheck(page.body),
		fromSeo("canonical", canonicalCheck(page.body, page.url)),
		fromSeo("hreflang", hreflangCheck(page.body, page.url)),
	];
}

const LINK_LIMIT = 15;
const LINK_CONCURRENCY = 5;

/** The status of each internal link of the homepage, a few at a time, reading only the first bytes. */
export async function checkLinks(urls: string[]): Promise<LinkStatus[]> {
	const out: LinkStatus[] = [];
	for (let index = 0; index < urls.length; index += LINK_CONCURRENCY) {
		const batch = urls.slice(index, index + LINK_CONCURRENCY);
		const pages = await Promise.all(
			batch.map((url) => safeFetch(new URL(url), { timeoutMs: 8_000, maxBytes: 2_048 }).catch(() => null)),
		);
		batch.forEach((url, position) => {
			out.push({ url, status: pages[position]?.status ?? 0 });
		});
	}
	return out;
}

export function crawlerAccess(robots: Robots | null): CrawlerAccess[] {
	return AI_CRAWLERS.map((crawler) => ({
		...crawler,
		allowed: robots ? isAllowed(robots, crawler.userAgent, "/") : true,
	}));
}

export function crawlerChecks(crawlers: CrawlerAccess[]): AuditCheck[] {
	const answers = crawlers.filter((crawler) => crawler.role === "answers");
	const training = crawlers.filter((crawler) => crawler.role === "training");
	const blockedAnswers = answers.filter((crawler) => !crawler.allowed).map((crawler) => crawler.userAgent);
	const blockedTraining = training.filter((crawler) => !crawler.allowed).map((crawler) => crawler.userAgent);
	return [
		check("answer-crawlers", blockedAnswers.length === 0 ? "pass" : blockedAnswers.length <= 2 ? "warn" : "fail", {
			blocked: blockedAnswers,
			total: answers.length,
		}),
		// Blocking training crawlers is a legitimate choice, so it only ever warns.
		check("training-crawlers", blockedTraining.length === 0 ? "pass" : "warn", {
			blocked: blockedTraining,
			total: training.length,
		}),
	];
}

/** A plain-text file that exists, as opposed to an HTML error page served with 200. */
function isTextFile(page: FetchedPage | null): page is FetchedPage {
	return Boolean(page && page.status === 200 && !/<html/i.test(page.body.slice(0, 500)));
}

async function findSitemap(origin: string, robots: Robots | null): Promise<string | undefined> {
	if (robots?.sitemaps[0]) return robots.sitemaps[0];
	const fallback = await safeFetch(new URL("/sitemap.xml", origin), {
		accept: "application/xml,text/xml,*/*",
		maxBytes: 50_000,
	});
	return fallback?.status === 200 && /<(urlset|sitemapindex)/i.test(fallback.body) ? fallback.url : undefined;
}

function markdownCheck(home: FetchedPage | null, origin: string, llms: FetchedPage | null): AuditCheck {
	const llmsTxt = isTextFile(llms) ? llms.body : null;
	return fromSeo("markdown-version", markdownVersionCheck(home?.body ?? null, home?.url ?? origin, llmsTxt));
}

const HOMEPAGE_CHECKS = [
	"server-rendered",
	"structured-data",
	"meta",
	"indexable",
	"open-graph",
	"canonical",
	"hreflang",
] as const;

export interface AuditOptions {
	/** PageSpeed Insights key; without one, speed is left out rather than counted as a failure. */
	pageSpeedKey?: string;
	/** Follow the homepage's internal links to find broken ones (on by default). */
	checkLinks?: boolean;
}

/** The checks that need more requests: broken links and speed, run side by side. */
async function networkChecks(home: FetchedPage, options: AuditOptions): Promise<AuditCheck[]> {
	const links = options.checkLinks === false ? [] : internalLinks(home.body, home.url, LINK_LIMIT);
	const [statuses, speed] = await Promise.all([
		links.length > 0 ? checkLinks(links) : Promise.resolve(null),
		fetchPageSpeed(home.url, options.pageSpeedKey),
	]);
	const out: AuditCheck[] = [];
	if (statuses) out.push(fromSeo("broken-links", brokenLinksCheck(statuses)));
	if (speed) out.push(fromSeo("page-speed", pageSpeedCheck(speed)));
	return out;
}

export async function auditSite(input: string, options: AuditOptions = {}): Promise<SiteAuditResult> {
	const start = normalizeAuditUrl(input);
	const home = await safeFetch(start);
	const origin = new URL(home?.url ?? start.toString()).origin;

	const live = home && home.status >= 200 && home.status < 300 ? home : null;
	const reachable = live !== null;
	const [robotsPage, llmsPage, extra] = await Promise.all([
		safeFetch(new URL("/robots.txt", origin), { accept: "text/plain,*/*" }),
		safeFetch(new URL("/llms.txt", origin), { accept: "text/plain,text/markdown,*/*", maxBytes: 200_000 }),
		live ? networkChecks(live, options) : Promise.resolve([]),
	]);
	const robots = isTextFile(robotsPage) ? parseRobots(robotsPage.body) : null;
	const sitemapUrl = await findSitemap(origin, robots);
	const crawlers = crawlerAccess(robots);

	const checks: AuditCheck[] = [
		check("reachable", reachable ? "pass" : "fail", { status: home?.status ?? 0, elapsedMs: home?.elapsedMs ?? 0 }),
		check("https", origin.startsWith("https://") ? "pass" : "fail", { origin }),
		...crawlerChecks(crawlers),
		check("robots-txt", robots ? "pass" : "warn", { found: Boolean(robots) }),
		check("sitemap", sitemapUrl ? "pass" : "fail", { url: sitemapUrl ?? "" }),
		check("llms-txt", isTextFile(llmsPage) ? "pass" : "warn", { found: isTextFile(llmsPage) }),
		markdownCheck(live, origin, llmsPage),
		...(live ? analyzeHomepage(live) : HOMEPAGE_CHECKS.map((id) => check(id, "fail"))),
		...extra,
	];

	const score = scoreChecks(checks);
	return {
		url: start.toString(),
		finalUrl: home?.url ?? null,
		auditedAt: new Date().toISOString(),
		score,
		grade: gradeFor(score),
		checks,
		crawlers,
	};
}
