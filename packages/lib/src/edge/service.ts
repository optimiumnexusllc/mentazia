/**
 * Mentazia Edge for one brand: the site token, the pages that get an AI
 * version, their revisions (nothing is served until an admin approves one),
 * the manifest the interceptor reads, and what it reports back.
 */

import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { entryForUserAgent } from "../ai-bots/catalog";
import { assertApplyAdmin } from "../apply/service";
import { db } from "../db/db";
import { brandPageIndex, brands } from "../db/schema";
import {
	type BrandEdgeSite,
	brandEdgeSites,
	type EdgePage,
	type EdgePageRevision,
	type EdgePlatform,
	edgePageRevisions,
	edgePages,
	edgeServeDaily,
} from "../db/schema-edge";
import { geoKitAssets } from "../db/schema-kit";
import { listFacts } from "../facts/store";
import { kitPayloads } from "../kit/contract";
import { SEALED } from "../sealed-contexts";
import { verifiedDomain } from "../search-engines/site-ownership";
import { hostInDomain } from "../search-engines/site-verification";
import { keyPagesFrom, siteSitemap } from "../search-engines/sync";
import { openSecret, sealSecret } from "../secret-box";
import { HtmlTooComplexError } from "../site-audit/html-guard";
import { type FetchedPage, normalizeAuditUrl, safeFetch } from "../site-audit/safe-fetch";
import { composePage } from "./compose";
import { type ExtractedPage, extractPage } from "./extract";
import { buildManifest, type EdgeManifest, type ManifestAsset } from "./manifest";
import { normalizePath, pathOfUrl, staticFileName } from "./paths";
import { edgeAllowed, touchEdge } from "./state";
import { edgeTokenHint, generateEdgeToken, hashEdgeToken } from "./token";

export class EdgeError extends Error {
	constructor(
		public readonly code:
			| "not-found"
			| "unverified"
			| "off-domain"
			| "too-many-pages"
			| "unreachable"
			| "not-html"
			| "too-little-text"
			| "too-complex"
			| "no-site",
	) {
		super(code);
	}
}

export const MAX_EDGE_PAGES = 100;
const DISCOVER_DEFAULT = 25;
const MIN_WORDS = 40;
const FETCH_TIMEOUT_MS = 15_000;
const FETCH_MAX_BYTES = 3_000_000;
const HTTP_OK = 200;
const MANIFEST_CACHE_MS = 60_000;
const STATS_DAYS = 30;
const DAY_MS = 86_400_000;
const ISO_DAY = 10;
const MAX_SERVED_PER_REPORT = 50;
const MAX_LABEL = 20;
/** An honest name: the interceptor sees no AI agent here and serves the page as people get it. */
export const EDGE_FETCH_USER_AGENT = "Mozilla/5.0 (compatible; MentaziaEdge/1.0; +https://www.mentazia.com)";

/** `url` is where the redirects ended, when the fetcher follows them. */
type Fetcher = (url: URL) => Promise<(Pick<FetchedPage, "status" | "headers" | "body"> & { url?: string }) | null>;

export interface EdgeDeps {
	readonly fetchPage?: Fetcher;
	readonly now?: () => Date;
	/** Hears a refresh failure that is not a known page problem (the worker sends it to Sentry). */
	readonly onError?: (error: unknown) => void;
}

/** A known page problem is already on the page's last error; anything else would be lost without a trace. */
function refreshFailed(deps: EdgeDeps, scope: string, error: unknown): "failed" {
	if (error instanceof EdgeError) return "failed";
	console.error(`[edge-refresh] ${scope}:`, error);
	deps.onError?.(error);
	return "failed";
}

// ── The site and its token ────────────────────────────────────────────────

export async function edgeSite(brandId: string): Promise<BrandEdgeSite | null> {
	const [site] = await db.select().from(brandEdgeSites).where(eq(brandEdgeSites.brandId, brandId)).limit(1);
	return site ?? null;
}

/** Creates the site with a new token the first time; the token is returned only then. */
export async function setUpEdge(
	brandId: string,
	actorUserId: string,
): Promise<{ site: BrandEdgeSite; token: string | null }> {
	await assertApplyAdmin(actorUserId, brandId);
	const existing = await edgeSite(brandId);
	if (existing) return { site: existing, token: null };
	const token = generateEdgeToken();
	const [site] = await db
		.insert(brandEdgeSites)
		.values({
			brandId,
			tokenHash: hashEdgeToken(token),
			tokenSealed: sealSecret(token, SEALED.edgeToken),
			tokenHint: edgeTokenHint(token),
			createdByUserId: actorUserId,
		})
		.onConflictDoNothing({ target: brandEdgeSites.brandId })
		.returning();
	if (!site) return { site: (await edgeSite(brandId)) as BrandEdgeSite, token: null };
	return { site, token };
}

/** A new token: the old one stops working at once, so every interceptor must get the new one. */
export async function rotateEdgeToken(brandId: string, actorUserId: string): Promise<string> {
	await assertApplyAdmin(actorUserId, brandId);
	const token = generateEdgeToken();
	const [row] = await db
		.update(brandEdgeSites)
		.set({
			tokenHash: hashEdgeToken(token),
			tokenSealed: sealSecret(token, SEALED.edgeToken),
			tokenHint: edgeTokenHint(token),
		})
		.where(eq(brandEdgeSites.brandId, brandId))
		.returning({ brandId: brandEdgeSites.brandId });
	if (!row) throw new EdgeError("no-site");
	forgetManifest(brandId);
	return token;
}

/** The token in clear, for an admin pasting it into the interceptor. */
export async function revealEdgeToken(brandId: string, actorUserId: string): Promise<string> {
	await assertApplyAdmin(actorUserId, brandId);
	const site = await edgeSite(brandId);
	const token = site ? openSecret(site.tokenSealed, SEALED.edgeToken) : null;
	if (!token) throw new EdgeError("no-site");
	return token;
}

export interface EdgeSettings {
	readonly platform?: EdgePlatform;
	readonly active?: boolean;
	readonly markdownEnabled?: boolean;
}

export async function updateEdgeSettings(brandId: string, actorUserId: string, settings: EdgeSettings): Promise<void> {
	await assertApplyAdmin(actorUserId, brandId);
	const [row] = await db
		.update(brandEdgeSites)
		.set({ ...settings, revision: sql`${brandEdgeSites.revision} + 1` })
		.where(eq(brandEdgeSites.brandId, brandId))
		.returning({ brandId: brandEdgeSites.brandId });
	if (!row) throw new EdgeError("no-site");
	forgetManifest(brandId);
}

/** The brand a token belongs to, or null. Only the hash is compared, through the unique index. */
export async function siteForToken(token: string): Promise<BrandEdgeSite | null> {
	const [site] = await db
		.select()
		.from(brandEdgeSites)
		.where(eq(brandEdgeSites.tokenHash, hashEdgeToken(token)))
		.limit(1);
	return site ?? null;
}

// ── Pages and revisions ───────────────────────────────────────────────────

async function brandOrigin(brandId: string): Promise<{ website: string; name: string; domain: string | null }> {
	const [brand] = await db
		.select({ website: brands.website, name: brands.name })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!brand) throw new EdgeError("not-found");
	return {
		website: normalizeAuditUrl(brand.website).toString(),
		name: brand.name,
		domain: await verifiedDomain(brandId),
	};
}

function onDomain(url: string, domain: string): boolean {
	try {
		const parsed = new URL(url);
		return (parsed.protocol === "https:" || parsed.protocol === "http:") && hostInDomain(parsed.hostname, domain);
	} catch {
		return false;
	}
}

async function pageCount(brandId: string): Promise<number> {
	const [row] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(edgePages)
		.where(and(eq(edgePages.brandId, brandId), isNull(edgePages.removedAt)));
	return row?.count ?? 0;
}

/** Adds a page of the verified domain (or brings a removed one back); nothing is fetched yet. */
export async function addEdgePage(brandId: string, url: string, actorUserId: string): Promise<EdgePage> {
	await assertApplyAdmin(actorUserId, brandId);
	const { domain } = await brandOrigin(brandId);
	if (!domain) throw new EdgeError("unverified");
	if (!onDomain(url, domain)) throw new EdgeError("off-domain");
	if ((await pageCount(brandId)) >= MAX_EDGE_PAGES) throw new EdgeError("too-many-pages");
	const clean = new URL(url);
	clean.hash = "";
	clean.search = "";
	const [page] = await db
		.insert(edgePages)
		.values({ brandId, url: clean.toString(), path: pathOfUrl(clean.toString()) })
		.onConflictDoUpdate({ target: [edgePages.brandId, edgePages.path], set: { removedAt: null } })
		.returning();
	if (!page) throw new EdgeError("not-found");
	return page;
}

/** Candidates, best first: the home page, pages that draw search traffic, then the newest sitemap pages. */
async function candidateUrls(brandId: string, website: string): Promise<string[]> {
	const indexed = await db
		.select({ url: brandPageIndex.url })
		.from(brandPageIndex)
		.where(eq(brandPageIndex.brandId, brandId))
		.orderBy(desc(brandPageIndex.googleImpressions), desc(brandPageIndex.lastmod))
		.limit(MAX_EDGE_PAGES);
	const home = new URL("/", website).toString();
	if (indexed.length) return [home, ...indexed.map((row) => row.url)];
	return keyPagesFrom(website, await siteSitemap(website), MAX_EDGE_PAGES);
}

/** Proposes the brand's important pages; each still needs a refresh and an approval before anything is served. */
export async function discoverEdgePages(
	brandId: string,
	actorUserId: string,
	limit = DISCOVER_DEFAULT,
): Promise<{ added: number }> {
	await assertApplyAdmin(actorUserId, brandId);
	const { website, domain } = await brandOrigin(brandId);
	if (!domain) throw new EdgeError("unverified");
	const room = Math.max(0, Math.min(limit, MAX_EDGE_PAGES - (await pageCount(brandId))));
	const known = new Set(
		(await db.select({ path: edgePages.path }).from(edgePages).where(eq(edgePages.brandId, brandId))).map(
			(row) => row.path,
		),
	);
	const fresh = [...new Set((await candidateUrls(brandId, website)).filter((url) => onDomain(url, domain)))]
		.map((url) => ({ url, path: pathOfUrl(url) }))
		.filter((page, index, all) => !known.has(page.path) && all.findIndex((other) => other.path === page.path) === index)
		.slice(0, room);
	if (!fresh.length) return { added: 0 };
	const rows = await db
		.insert(edgePages)
		.values(fresh.map((page) => ({ brandId, ...page })))
		.onConflictDoNothing()
		.returning({ id: edgePages.id });
	return { added: rows.length };
}

async function loadPage(brandId: string, pageId: string): Promise<EdgePage> {
	const [page] = await db
		.select()
		.from(edgePages)
		.where(and(eq(edgePages.id, pageId), eq(edgePages.brandId, brandId)))
		.limit(1);
	if (!page) throw new EdgeError("not-found");
	return page;
}

async function revision(brandId: string, revisionId: string | null): Promise<EdgePageRevision | null> {
	if (!revisionId) return null;
	const [row] = await db
		.select()
		.from(edgePageRevisions)
		.where(and(eq(edgePageRevisions.id, revisionId), eq(edgePageRevisions.brandId, brandId)))
		.limit(1);
	return row ?? null;
}

/** The FAQ answers an admin approved (or applied) in the Kit for this page; site-wide ones go on the home page. */
async function approvedFaq(brandId: string, path: string): Promise<{ question: string; answer: string }[]> {
	const rows = await db
		.select({ payload: geoKitAssets.payload })
		.from(geoKitAssets)
		.where(
			and(
				eq(geoKitAssets.brandId, brandId),
				eq(geoKitAssets.kind, "faq"),
				inArray(geoKitAssets.status, ["approved", "applied"]),
			),
		)
		.orderBy(asc(geoKitAssets.createdAt));
	return rows.flatMap((row) => {
		const parsed = kitPayloads.faq.safeParse(row.payload);
		if (!parsed.success) return [];
		const faqPath = parsed.data.url ? pathOfUrl(parsed.data.url) : "/";
		return faqPath === path ? parsed.data.items : [];
	});
}

async function defaultFetch(url: URL): Promise<FetchedPage | null> {
	return safeFetch(url, {
		userAgent: EDGE_FETCH_USER_AGENT,
		accept: "text/html,application/xhtml+xml;q=0.9",
		timeoutMs: FETCH_TIMEOUT_MS,
		maxBytes: FETCH_MAX_BYTES,
	});
}

async function failRefresh(page: EdgePage, code: EdgeError["code"], now: Date): Promise<never> {
	await db.update(edgePages).set({ lastError: code, lastFetchedAt: now }).where(eq(edgePages.id, page.id));
	throw new EdgeError(code);
}

/** The page's own content, or why there is no AI version to offer for it. */
function readablePage(html: string, url: string): ExtractedPage | "too-complex" | "too-little-text" {
	try {
		const extracted = extractPage(html, url);
		return extracted.words < MIN_WORDS ? "too-little-text" : extracted;
	} catch (error) {
		if (error instanceof HtmlTooComplexError) return "too-complex";
		throw error;
	}
}

export type RefreshOutcome = "new-revision" | "unchanged";

/** Reads the page again and keeps a new revision, waiting for approval, when its Markdown changed. */
export async function refreshEdgePage(brandId: string, pageId: string, deps: EdgeDeps = {}): Promise<RefreshOutcome> {
	const now = (deps.now ?? (() => new Date()))();
	const page = await loadPage(brandId, pageId);
	if (page.removedAt) throw new EdgeError("not-found");
	const brand = await brandOrigin(brandId);
	if (!brand.domain) throw new EdgeError("unverified");
	if (!onDomain(page.url, brand.domain)) return failRefresh(page, "off-domain", now);
	const fetched = await (deps.fetchPage ?? defaultFetch)(new URL(page.url)).catch(() => null);
	if (!fetched || fetched.status !== HTTP_OK) return failRefresh(page, "unreachable", now);
	if (fetched.url && !onDomain(fetched.url, brand.domain)) return failRefresh(page, "off-domain", now);
	if (!(fetched.headers.get("content-type") ?? "").includes("html")) return failRefresh(page, "not-html", now);
	const extracted = readablePage(fetched.body, page.url);
	if (typeof extracted === "string") return failRefresh(page, extracted, now);
	const latest = await revision(brandId, page.latestRevisionId);
	const sourceChangedAt = latest?.sourceHash === extracted.sourceHash ? latest.sourceChangedAt : now;
	const [facts, faq] = await Promise.all([listFacts(brandId), approvedFaq(brandId, page.path)]);
	const composed = composePage({
		url: page.url,
		title: extracted.title,
		description: extracted.description,
		lang: extracted.lang,
		body: extracted.markdown,
		brandName: brand.name,
		facts,
		faq,
		updatedAt: sourceChangedAt,
		isHome: page.path === "/",
	});
	const base = { title: extracted.title || null, lastFetchedAt: now, lastError: null };
	if (latest?.contentHash === composed.contentHash) {
		await db.update(edgePages).set(base).where(eq(edgePages.id, page.id));
		return "unchanged";
	}
	await db.transaction(async (tx) => {
		await tx
			.update(edgePageRevisions)
			.set({ status: "superseded" })
			.where(and(eq(edgePageRevisions.pageId, page.id), eq(edgePageRevisions.status, "pending")));
		const [created] = await tx
			.insert(edgePageRevisions)
			.values({
				pageId: page.id,
				brandId,
				markdown: composed.markdown,
				contentHash: composed.contentHash,
				sourceHash: extracted.sourceHash,
				sourceChangedAt,
				words: extracted.words,
				facts: composed.facts,
				faqs: composed.faqs,
				createdAt: now,
			})
			.returning({ id: edgePageRevisions.id });
		await tx
			.update(edgePages)
			.set({ ...base, latestRevisionId: created?.id ?? null })
			.where(eq(edgePages.id, page.id));
	});
	return "new-revision";
}

/** Approves a revision: from now on it is what AI agents get for this page. */
export async function approveRevision(
	brandId: string,
	pageId: string,
	revisionId: string,
	actorUserId: string,
	now = new Date(),
): Promise<void> {
	await assertApplyAdmin(actorUserId, brandId);
	const page = await loadPage(brandId, pageId);
	const chosen = await revision(brandId, revisionId);
	if (!chosen || chosen.pageId !== page.id || page.removedAt) throw new EdgeError("not-found");
	await db.transaction(async (tx) => {
		await tx
			.update(edgePageRevisions)
			.set({ status: "superseded" })
			.where(and(eq(edgePageRevisions.pageId, page.id), eq(edgePageRevisions.status, "approved")));
		await tx
			.update(edgePageRevisions)
			.set({ status: "approved", reviewedByUserId: actorUserId, reviewedAt: now })
			.where(eq(edgePageRevisions.id, chosen.id));
		await tx.update(edgePages).set({ liveRevisionId: chosen.id }).where(eq(edgePages.id, page.id));
	});
	await touchEdge(brandId);
	forgetManifest(brandId);
}

export async function rejectRevision(
	brandId: string,
	pageId: string,
	revisionId: string,
	actorUserId: string,
	now = new Date(),
): Promise<void> {
	await assertApplyAdmin(actorUserId, brandId);
	const page = await loadPage(brandId, pageId);
	const chosen = await revision(brandId, revisionId);
	if (!chosen || chosen.pageId !== page.id || chosen.status !== "pending") throw new EdgeError("not-found");
	await db
		.update(edgePageRevisions)
		.set({ status: "rejected", reviewedByUserId: actorUserId, reviewedAt: now })
		.where(eq(edgePageRevisions.id, chosen.id));
}

/** Stops serving the page at once and keeps it out of refreshes; its history stays. */
export async function removeEdgePage(brandId: string, pageId: string, actorUserId: string): Promise<void> {
	await assertApplyAdmin(actorUserId, brandId);
	await loadPage(brandId, pageId);
	await db
		.update(edgePages)
		.set({ removedAt: new Date(), liveRevisionId: null })
		.where(and(eq(edgePages.id, pageId), eq(edgePages.brandId, brandId)));
	await touchEdge(brandId);
	forgetManifest(brandId);
}

export type EdgePageStatus = "live" | "review" | "live-update" | "new" | "error" | "removed";

export interface EdgePageView {
	readonly id: string;
	readonly url: string;
	readonly path: string;
	readonly title: string | null;
	readonly status: EdgePageStatus;
	readonly liveRevisionId: string | null;
	readonly latestRevisionId: string | null;
	readonly lastFetchedAt: string | null;
	readonly lastError: string | null;
	readonly words: number | null;
}

function pageStatus(page: EdgePage, latest: Pick<EdgePageRevision, "status"> | undefined): EdgePageStatus {
	if (page.removedAt) return "removed";
	const waiting = latest?.status === "pending";
	if (page.liveRevisionId) return waiting ? "live-update" : "live";
	if (waiting) return "review";
	return page.lastError ? "error" : "new";
}

export async function listEdgePages(brandId: string): Promise<EdgePageView[]> {
	const pages = await db.select().from(edgePages).where(eq(edgePages.brandId, brandId)).orderBy(asc(edgePages.path));
	const ids = pages.flatMap((page) => (page.latestRevisionId ? [page.latestRevisionId] : []));
	const latest = ids.length
		? await db
				.select({ id: edgePageRevisions.id, status: edgePageRevisions.status, words: edgePageRevisions.words })
				.from(edgePageRevisions)
				.where(and(eq(edgePageRevisions.brandId, brandId), inArray(edgePageRevisions.id, ids)))
		: [];
	const byId = new Map(latest.map((row) => [row.id, row]));
	return pages.map((page) => {
		const last = page.latestRevisionId ? byId.get(page.latestRevisionId) : undefined;
		return {
			id: page.id,
			url: page.url,
			path: page.path,
			title: page.title,
			status: pageStatus(page, last),
			liveRevisionId: page.liveRevisionId,
			latestRevisionId: page.latestRevisionId,
			lastFetchedAt: page.lastFetchedAt?.toISOString() ?? null,
			lastError: page.lastError,
			words: last?.words ?? null,
		};
	});
}

export interface RevisionView {
	readonly id: string;
	readonly markdown: string;
	readonly contentHash: string;
	readonly status: EdgePageRevision["status"];
	readonly words: number;
	readonly facts: number;
	readonly faqs: number;
	readonly sourceChangedAt: string;
	readonly createdAt: string;
	readonly reviewedAt: string | null;
}

function revisionView(row: EdgePageRevision | null): RevisionView | null {
	if (!row) return null;
	return {
		id: row.id,
		markdown: row.markdown,
		contentHash: row.contentHash,
		status: row.status,
		words: row.words,
		facts: row.facts,
		faqs: row.faqs,
		sourceChangedAt: row.sourceChangedAt.toISOString(),
		createdAt: row.createdAt.toISOString(),
		reviewedAt: row.reviewedAt?.toISOString() ?? null,
	};
}

/** What is served now and the newest version, for the side-by-side preview and the diff. */
export async function edgePageDetail(
	brandId: string,
	pageId: string,
): Promise<{ page: EdgePageView; live: RevisionView | null; latest: RevisionView | null }> {
	const page = await loadPage(brandId, pageId);
	const [views, live, latest] = await Promise.all([
		listEdgePages(brandId),
		revision(brandId, page.liveRevisionId),
		revision(brandId, page.latestRevisionId),
	]);
	const view = views.find((item) => item.id === page.id);
	if (!view) throw new EdgeError("not-found");
	return { page: view, live: revisionView(live), latest: revisionView(latest) };
}

/** Every page still followed, for the nightly refresh. */
export async function edgePagesToRefresh(brandId: string): Promise<string[]> {
	const rows = await db
		.select({ id: edgePages.id })
		.from(edgePages)
		.where(and(eq(edgePages.brandId, brandId), isNull(edgePages.removedAt)))
		.orderBy(asc(edgePages.lastFetchedAt));
	return rows.map((row) => row.id);
}

export async function edgeBrands(): Promise<string[]> {
	const rows = await db.select({ brandId: brandEdgeSites.brandId }).from(brandEdgeSites);
	return rows.map((row) => row.brandId);
}

// ── What the interceptor reads ────────────────────────────────────────────

const manifestCache = new Map<string, { revision: number; manifest: EdgeManifest; at: number }>();

export function forgetManifest(brandId?: string): void {
	if (brandId) manifestCache.delete(brandId);
	else manifestCache.clear();
}

/** The version each element had when it was applied through Edge (not its current, maybe edited, payload). */
function appliedPayload(revertData: Record<string, unknown> | null): unknown {
	const answer = revertData?.answer;
	return answer && typeof answer === "object" && "payload" in answer ? answer.payload : null;
}

async function edgeAssets(brandId: string): Promise<ManifestAsset[]> {
	const rows = await db
		.select({ id: geoKitAssets.id, kind: geoKitAssets.kind, revertData: geoKitAssets.revertData })
		.from(geoKitAssets)
		.where(
			and(eq(geoKitAssets.brandId, brandId), eq(geoKitAssets.status, "applied"), eq(geoKitAssets.appliedVia, "edge")),
		)
		.orderBy(asc(geoKitAssets.appliedAt));
	return rows.flatMap((row) => {
		const payload = appliedPayload(row.revertData);
		return payload ? [{ id: row.id, kind: row.kind, payload }] : [];
	});
}

async function livePages(brandId: string): Promise<{ path: string; contentHash: string }[]> {
	return db
		.select({ path: edgePages.path, contentHash: edgePageRevisions.contentHash })
		.from(edgePages)
		.innerJoin(
			edgePageRevisions,
			and(eq(edgePageRevisions.id, edgePages.liveRevisionId), eq(edgePageRevisions.brandId, edgePages.brandId)),
		)
		.where(and(eq(edgePages.brandId, brandId), isNull(edgePages.removedAt)));
}

/** Rebuilt when the site's revision moves, and at least every minute (a plan can end). */
export async function manifestFor(site: BrandEdgeSite, now = Date.now()): Promise<EdgeManifest> {
	const cached = manifestCache.get(site.brandId);
	if (cached && cached.revision === site.revision && now - cached.at < MANIFEST_CACHE_MS) return cached.manifest;
	const [domain, allowed, pages, assets] = await Promise.all([
		verifiedDomain(site.brandId),
		edgeAllowed(site.brandId),
		livePages(site.brandId),
		edgeAssets(site.brandId),
	]);
	const manifest = buildManifest({
		enabled: site.active && allowed,
		markdownEnabled: site.markdownEnabled,
		domain,
		pages,
		assets,
	});
	manifestCache.set(site.brandId, { revision: site.revision, manifest, at: now });
	return manifest;
}

/** The approved Markdown of a page, only while the manifest lists it (active, paid, verified, not removed). */
export async function servedMarkdown(
	site: BrandEdgeSite,
	path: string,
): Promise<{ markdown: string; etag: string } | null> {
	const manifest = await manifestFor(site);
	const normal = normalizePath(path);
	if (!manifest.enabled || !manifest.md[normal]) return null;
	const [row] = await db
		.select({ markdown: edgePageRevisions.markdown, contentHash: edgePageRevisions.contentHash })
		.from(edgePages)
		.innerJoin(
			edgePageRevisions,
			and(eq(edgePageRevisions.id, edgePages.liveRevisionId), eq(edgePageRevisions.brandId, edgePages.brandId)),
		)
		.where(and(eq(edgePages.brandId, site.brandId), eq(edgePages.path, normal), isNull(edgePages.removedAt)))
		.limit(1);
	return row ? { markdown: row.markdown, etag: manifest.md[normal] as string } : null;
}

export async function servedLlms(site: BrandEdgeSite): Promise<{ text: string; etag: string } | null> {
	const manifest = await manifestFor(site);
	if (!manifest.enabled || !manifest.llms) return null;
	const assets = await edgeAssets(site.brandId);
	const llms = assets.filter((asset) => asset.kind === "llms-txt").at(-1);
	const parsed = llms ? kitPayloads["llms-txt"].safeParse(llms.payload) : null;
	return parsed?.success ? { text: parsed.data.content, etag: manifest.llms } : null;
}

/** For the sync script: one line per file, "kind<TAB>file<TAB>path". Paths unsafe as file names are left out. */
export async function staticFileList(site: BrandEdgeSite): Promise<string> {
	const manifest = await manifestFor(site);
	if (!manifest.enabled) return "";
	const pages = Object.keys(manifest.md).flatMap((path) => {
		const file = staticFileName(path);
		return file ? [`md\t${file}\t${path}`] : [];
	});
	return [...pages, ...(manifest.llms ? ["llms\tllms.txt\t/llms.txt"] : [])].map((line) => `${line}\n`).join("");
}

// ── What the interceptor reports ──────────────────────────────────────────

export interface Heartbeat {
	readonly version: string;
	readonly platform: string;
	readonly syncedAt: string | null;
}

export async function recordHeartbeat(brandId: string, beat: Heartbeat, now = new Date()): Promise<void> {
	const synced = beat.syncedAt ? new Date(beat.syncedAt) : null;
	await db
		.update(brandEdgeSites)
		.set({
			heartbeatAt: now,
			heartbeatVersion: beat.version.slice(0, MAX_LABEL),
			heartbeatPlatform: beat.platform.slice(0, MAX_LABEL),
			heartbeatSyncedAt: synced && !Number.isNaN(synced.getTime()) && synced <= now ? synced : null,
		})
		.where(eq(brandEdgeSites.brandId, brandId));
}

export interface ServedReport {
	readonly ua: string;
	readonly kind: "markdown" | "html";
}

/** Counted per day and per crawler; a request for Markdown from no known crawler counts as "other". */
export async function recordServed(brandId: string, served: readonly ServedReport[], now = new Date()): Promise<void> {
	const day = now.toISOString().slice(0, ISO_DAY);
	const counts = new Map<string, number>();
	served.slice(0, MAX_SERVED_PER_REPORT).forEach((item) => {
		const bot = entryForUserAgent(item.ua)?.id ?? "other";
		const key = `${bot}\t${item.kind}`;
		counts.set(key, (counts.get(key) ?? 0) + 1);
	});
	if (!counts.size) return;
	const rows = [...counts].map(([key, count]) => {
		const [botId = "other", kind = "markdown"] = key.split("\t");
		return { brandId, day, botId, kind, count };
	});
	await db
		.insert(edgeServeDaily)
		.values(rows)
		.onConflictDoUpdate({
			target: [edgeServeDaily.brandId, edgeServeDaily.day, edgeServeDaily.botId, edgeServeDaily.kind],
			set: { count: sql`${edgeServeDaily.count} + excluded.count` },
		});
}

export interface ServeStats {
	readonly days: number;
	readonly markdown: number;
	readonly html: number;
	readonly byBot: readonly { botId: string; markdown: number; html: number }[];
}

export async function edgeStats(brandId: string, now = new Date(), days = STATS_DAYS): Promise<ServeStats> {
	const since = new Date(now.getTime() - (days - 1) * DAY_MS).toISOString().slice(0, ISO_DAY);
	const rows = await db
		.select({
			botId: edgeServeDaily.botId,
			kind: edgeServeDaily.kind,
			count: sql<number>`sum(${edgeServeDaily.count})::int`,
		})
		.from(edgeServeDaily)
		.where(and(eq(edgeServeDaily.brandId, brandId), gte(edgeServeDaily.day, since)))
		.groupBy(edgeServeDaily.botId, edgeServeDaily.kind);
	const bots = new Map<string, { botId: string; markdown: number; html: number }>();
	rows.forEach((row) => {
		const entry = bots.get(row.botId) ?? { botId: row.botId, markdown: 0, html: 0 };
		if (row.kind === "markdown") entry.markdown += row.count;
		else entry.html += row.count;
		bots.set(row.botId, entry);
	});
	const byBot = [...bots.values()].sort((a, b) => b.markdown + b.html - (a.markdown + a.html));
	return {
		days,
		markdown: byBot.reduce((sum, bot) => sum + bot.markdown, 0),
		html: byBot.reduce((sum, bot) => sum + bot.html, 0),
		byBot,
	};
}

// ── Keeping the AI versions up to date ────────────────────────────────────

export const EDGE_REFRESH_QUEUE = "edge-refresh";

export interface RefreshSummary {
	readonly pages: number;
	readonly changed: number;
	readonly failed: number;
}

/** Reads every followed page of a brand again; a page that changed waits for approval, the served one stays. */
export async function refreshEdgeBrand(brandId: string, deps: EdgeDeps = {}): Promise<RefreshSummary> {
	if (!(await verifiedDomain(brandId))) return { pages: 0, changed: 0, failed: 0 };
	const ids = await edgePagesToRefresh(brandId);
	const outcomes = await ids.reduce<Promise<(RefreshOutcome | "failed")[]>>(async (previous, id) => {
		const done = await previous;
		const outcome = await refreshEdgePage(brandId, id, deps).catch((error: unknown) =>
			refreshFailed(deps, `brand ${brandId} page ${id}`, error),
		);
		return [...done, outcome];
	}, Promise.resolve([]));
	return {
		pages: ids.length,
		changed: outcomes.filter((outcome) => outcome === "new-revision").length,
		failed: outcomes.filter((outcome) => outcome === "failed").length,
	};
}

/** The nightly pass: every brand with Edge set up and a paid plan. */
export async function refreshAllEdgeSites(deps: EdgeDeps = {}): Promise<RefreshSummary> {
	const totals = { pages: 0, changed: 0, failed: 0 };
	const brandIds = await edgeBrands();
	await brandIds.reduce(async (previous, brandId) => {
		await previous;
		if (!(await edgeAllowed(brandId))) return;
		const result = await refreshEdgeBrand(brandId, deps).catch((error: unknown) => {
			refreshFailed(deps, `brand ${brandId}`, error);
			return { pages: 0, changed: 0, failed: 1 };
		});
		totals.pages += result.pages;
		totals.changed += result.changed;
		totals.failed += result.failed;
	}, Promise.resolve());
	return totals;
}
