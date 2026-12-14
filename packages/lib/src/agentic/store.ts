/** Reads and writes behind the "Agents IA" page, the public feed and MCP routes, and the nightly refresh. */

import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { db } from "../db/db";
import { brands } from "../db/schema";
import {
	type AgentProfile,
	agentFeedItems,
	agentReports,
	agentSettings,
	type FeedRefreshStats,
} from "../db/schema-agentic";
import { brandFacts } from "../db/schema-facts";
import { runProducts } from "../db/schema-shopping";
import { marketFor } from "../markets";
import { buildFeed, type FeedDefaults } from "./feed-build";
import { type FeedSourceKind, type Fetcher, loadSourceProducts } from "./feed-sources";
import type { FeedIssue, FeedItem } from "./feed-spec";
import { type BrandKnowledge, EMPTY_PROFILE } from "./knowledge";
import { matchScore, queryTokens } from "./text-match";

export type AgentSettingsRow = typeof agentSettings.$inferSelect;
export type TokenKind = "feed" | "mcp";

const TOKEN_PREFIX: Record<TokenKind, string> = { feed: "mzp_", mcp: "mzm_" };
const TOKEN_BYTES = 24;
// A public agent token: matches "mzm_" or "mzp_" and 32 base64url characters, nothing else reaches a query.
const TOKEN_SHAPE = /^mz[pm]_[A-Za-z0-9_-]{32}$/;
const FEED_SOURCES = ["auto", "shopify", "woocommerce", "jsonld", "csv"] as const;
export type FeedSourceSetting = (typeof FEED_SOURCES)[number];
const DEFAULT_CURRENCY = "EUR";
const MATCH_THRESHOLD = 0.75;
const DAY_MS = 86_400_000;
const MAX_ANSWER_ROWS = 20_000;
const INSERT_CHUNK = 500;
const MAX_ERROR_CHARS = 300;
// A leading "www.": matches "www.acme.sn", so it and "acme.sn" compare equal.
const WWW = /^www\./;

export function newAgentToken(kind: TokenKind): string {
	return `${TOKEN_PREFIX[kind]}${randomBytes(TOKEN_BYTES).toString("base64url")}`;
}

export function isAgentToken(token: string, kind: TokenKind): boolean {
	return TOKEN_SHAPE.test(token) && token.startsWith(TOKEN_PREFIX[kind]);
}

export function isFeedSource(value: string): value is FeedSourceSetting {
	return (FEED_SOURCES as readonly string[]).includes(value);
}

/** The brand's row, created with fresh tokens and its market's country and currency on first use. */
/** A read only: the row is created by the first write, never by someone opening the page. */
export async function readAgentSettings(brandId: string): Promise<AgentSettingsRow | null> {
	const [row] = await db.select().from(agentSettings).where(eq(agentSettings.brandId, brandId)).limit(1);
	return row ?? null;
}

export async function ensureAgentSettings(brandId: string): Promise<AgentSettingsRow> {
	const [existing] = await db.select().from(agentSettings).where(eq(agentSettings.brandId, brandId)).limit(1);
	if (existing) return existing;
	const [brand] = await db
		.select({ name: brands.name, aiCountry: brands.aiCountry })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!brand) throw new Error("Brand not found");
	const market = marketFor(brand.aiCountry);
	await db
		.insert(agentSettings)
		.values({
			brandId,
			feedToken: newAgentToken("feed"),
			mcpToken: newAgentToken("mcp"),
			sellerName: brand.name,
			storeCountry: market?.code ?? "",
			targetCountries: market ? [market.code] : [],
			defaultCurrency: market?.currency ?? DEFAULT_CURRENCY,
		})
		.onConflictDoNothing();
	const [row] = await db.select().from(agentSettings).where(eq(agentSettings.brandId, brandId)).limit(1);
	if (!row) throw new Error("Agent settings missing");
	return row;
}

export type AgentSettingsPatch = Partial<
	Pick<
		AgentSettingsRow,
		| "mcpEnabled"
		| "feedEnabled"
		| "feedSource"
		| "feedSourceUrl"
		| "sellerName"
		| "storeCountry"
		| "targetCountries"
		| "defaultCurrency"
		| "returnPolicyUrl"
		| "returnDays"
		| "acceptsReturns"
		| "privacyUrl"
		| "termsUrl"
		| "shippingPrice"
		| "profile"
	>
>;

export async function updateAgentSettings(brandId: string, patch: AgentSettingsPatch): Promise<AgentSettingsRow> {
	await ensureAgentSettings(brandId);
	const [row] = await db.update(agentSettings).set(patch).where(eq(agentSettings.brandId, brandId)).returning();
	if (!row) throw new Error("Agent settings missing");
	return row;
}

/** A new public address: the old one stops answering at once. */
export async function rotateAgentToken(brandId: string, kind: TokenKind): Promise<AgentSettingsRow> {
	await ensureAgentSettings(brandId);
	const set = kind === "feed" ? { feedToken: newAgentToken("feed") } : { mcpToken: newAgentToken("mcp") };
	const [row] = await db.update(agentSettings).set(set).where(eq(agentSettings.brandId, brandId)).returning();
	if (!row) throw new Error("Agent settings missing");
	return row;
}

/* Feed -------------------------------------------------------------------- */

function defaultsFrom(settings: AgentSettingsRow, brand: { name: string; website: string }): FeedDefaults {
	return {
		brandName: brand.name,
		sellerName: settings.sellerName || brand.name,
		website: brand.website,
		storeCountry: settings.storeCountry,
		targetCountries: settings.targetCountries,
		currency: settings.defaultCurrency || DEFAULT_CURRENCY,
		shippingPrice: settings.shippingPrice,
		acceptsReturns: settings.acceptsReturns,
		returnDays: settings.returnDays,
		returnPolicyUrl: settings.returnPolicyUrl,
		privacyUrl: settings.privacyUrl,
		termsUrl: settings.termsUrl,
	};
}

export interface RefreshOptions {
	/** The uploaded file, for the CSV source. */
	csv?: string;
	fetcher?: Fetcher;
}

async function brandOf(brandId: string): Promise<{ name: string; website: string }> {
	const [brand] = await db
		.select({ name: brands.name, website: brands.website })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!brand) throw new Error("Brand not found");
	return brand;
}

async function replaceItems(
	brandId: string,
	rows: ReadonlyArray<{ item: FeedItem; issues: FeedIssue[]; valid: boolean }>,
): Promise<void> {
	const values = rows.map((row, position) => ({
		brandId,
		itemId: row.item.item_id,
		data: row.item as unknown as Record<string, unknown>,
		issues: row.issues,
		valid: row.valid,
		position,
	}));
	const unique = values.filter((value, index) => values.findIndex((other) => other.itemId === value.itemId) === index);
	const chunks = Array.from({ length: Math.ceil(unique.length / INSERT_CHUNK) }, (_, index) =>
		unique.slice(index * INSERT_CHUNK, (index + 1) * INSERT_CHUNK),
	);
	await db.transaction(async (tx) => {
		await tx.delete(agentFeedItems).where(eq(agentFeedItems.brandId, brandId));
		await chunks.reduce(async (previous, chunk) => {
			await previous;
			await tx.insert(agentFeedItems).values(chunk);
		}, Promise.resolve());
	});
}

/**
 * Imports the products again and replaces the feed. A source that answers nothing keeps the
 * previous feed and records the error, so a site briefly down never empties a published feed.
 */
export async function refreshBrandFeed(brandId: string, options: RefreshOptions = {}): Promise<FeedRefreshStats> {
	const settings = await ensureAgentSettings(brandId);
	const brand = await brandOf(brandId);
	const source = isFeedSource(settings.feedSource) ? settings.feedSource : "auto";
	try {
		const loaded = await loadSourceProducts({
			source: source as "auto" | FeedSourceKind,
			website: brand.website,
			sourceUrl: settings.feedSourceUrl || undefined,
			csv: options.csv,
			currency: settings.defaultCurrency || null,
			fetcher: options.fetcher,
		});
		if (loaded.products.length === 0) throw new Error(`no-products:${loaded.source}`);
		const rows = buildFeed(loaded.products, defaultsFrom(settings, brand));
		await replaceItems(brandId, rows);
		const stats: FeedRefreshStats = {
			total: rows.length,
			valid: rows.filter((row) => row.valid).length,
			withWarnings: rows.filter((row) => row.valid && row.issues.length > 0).length,
			rejected: rows.filter((row) => !row.valid).length,
			source: loaded.source,
		};
		await db
			.update(agentSettings)
			.set({ feedRefreshedAt: new Date(), feedError: null, feedStats: stats })
			.where(eq(agentSettings.brandId, brandId));
		return stats;
	} catch (cause) {
		const message = cause instanceof Error ? cause.message : String(cause);
		await db
			.update(agentSettings)
			.set({ feedRefreshedAt: new Date(), feedError: message.slice(0, MAX_ERROR_CHARS) })
			.where(eq(agentSettings.brandId, brandId));
		throw cause;
	}
}

export interface FeedRowView {
	itemId: string;
	item: FeedItem;
	issues: FeedIssue[];
	valid: boolean;
}

export async function listFeedRows(
	brandId: string,
	options: { validOnly?: boolean; limit?: number } = {},
): Promise<FeedRowView[]> {
	const rows = await db
		.select()
		.from(agentFeedItems)
		.where(
			options.validOnly
				? and(eq(agentFeedItems.brandId, brandId), eq(agentFeedItems.valid, true))
				: eq(agentFeedItems.brandId, brandId),
		)
		.orderBy(asc(agentFeedItems.position))
		.limit(options.limit ?? MAX_ANSWER_ROWS);
	return rows.map((row) => ({
		itemId: row.itemId,
		item: row.data as unknown as FeedItem,
		issues: row.issues as FeedIssue[],
		valid: row.valid,
	}));
}

/** The brand behind a public feed address, only while the feed is switched on. */
export async function resolveFeedToken(
	token: string,
): Promise<{ brandId: string; brandName: string; website: string } | null> {
	if (!isAgentToken(token, "feed")) return null;
	const [row] = await db
		.select({
			brandId: agentSettings.brandId,
			enabled: agentSettings.feedEnabled,
			name: brands.name,
			website: brands.website,
		})
		.from(agentSettings)
		.innerJoin(brands, eq(brands.id, agentSettings.brandId))
		.where(eq(agentSettings.feedToken, token))
		.limit(1);
	return row?.enabled ? { brandId: row.brandId, brandName: row.name, website: row.website } : null;
}

export type McpResolution =
	| { status: "ok"; brandId: string; brandName: string; website: string }
	| { status: "not-found" | "disabled" };

export async function resolveMcpToken(token: string): Promise<McpResolution> {
	if (!isAgentToken(token, "mcp")) return { status: "not-found" };
	const [row] = await db
		.select({
			brandId: agentSettings.brandId,
			enabled: agentSettings.mcpEnabled,
			name: brands.name,
			website: brands.website,
		})
		.from(agentSettings)
		.innerJoin(brands, eq(brands.id, agentSettings.brandId))
		.where(eq(agentSettings.mcpToken, token))
		.limit(1);
	if (!row) return { status: "not-found" };
	if (!row.enabled) return { status: "disabled" };
	return { status: "ok", brandId: row.brandId, brandName: row.name, website: row.website };
}

/** Everything the Brand MCP may say, read for one brand only. */
export async function loadBrandKnowledge(brandId: string): Promise<BrandKnowledge> {
	const [settings, brand, facts, rows] = await Promise.all([
		ensureAgentSettings(brandId),
		brandOf(brandId),
		db.select().from(brandFacts).where(eq(brandFacts.brandId, brandId)).orderBy(asc(brandFacts.position)),
		listFeedRows(brandId, { validOnly: true }),
	]);
	const profile: AgentProfile = { ...EMPTY_PROFILE, ...(settings.profile ?? {}) };
	const dates = [settings.updatedAt, ...facts.map((fact) => fact.updatedAt)];
	return {
		brand,
		profile,
		facts: facts.map((fact) => ({
			category: fact.category,
			label: fact.label,
			value: fact.value,
			evidence: fact.evidence,
			updatedAt: fact.updatedAt.toISOString(),
		})),
		products: settings.feedEnabled ? rows.map((row) => row.item) : [],
		updatedAt: new Date(Math.max(...dates.map((date) => date.getTime()))).toISOString(),
	};
}

/* Reports ----------------------------------------------------------------- */

export type ReportKind = "readiness" | "journey";

export async function saveAgentReport(brandId: string, kind: ReportKind, score: number, result: object): Promise<void> {
	await db.insert(agentReports).values({ brandId, kind, score, result: result as Record<string, unknown> });
}

export async function latestAgentReport<T>(
	brandId: string,
	kind: ReportKind,
): Promise<{ result: T; createdAt: string } | null> {
	const [row] = await db
		.select()
		.from(agentReports)
		.where(and(eq(agentReports.brandId, brandId), eq(agentReports.kind, kind)))
		.orderBy(desc(agentReports.createdAt))
		.limit(1);
	return row ? { result: row.result as T, createdAt: row.createdAt.toISOString() } : null;
}

/* Feed products in AI answers --------------------------------------------- */

export interface RecommendedFeedProduct {
	itemId: string;
	title: string;
	url: string;
	answers: number;
	models: string[];
	bestPosition: number;
	lastSeen: string;
}

function samePage(a: string | null, b: string): boolean {
	if (!a) return false;
	try {
		const left = new URL(a);
		const right = new URL(b);
		return left.hostname.replace(WWW, "") === right.hostname.replace(WWW, "") && left.pathname === right.pathname;
	} catch {
		return false;
	}
}

interface AnswerProduct {
	runId: string;
	model: string;
	runAt: Date;
	position: number;
	name: string;
	url: string | null;
}

/** Whether an AI answer's product is this feed row: the same page, or nearly all of the row's title words. */
export function isSameProduct(
	answer: Pick<AnswerProduct, "name" | "url">,
	item: Pick<FeedItem, "title" | "url">,
): boolean {
	if (samePage(answer.url, item.url)) return true;
	const titleTokens = queryTokens(item.title);
	const nameTokens = queryTokens(answer.name);
	return (
		matchScore(titleTokens, answer.name) >= MATCH_THRESHOLD || matchScore(nameTokens, item.title) >= MATCH_THRESHOLD
	);
}

/** Which feed products the tracked AI answers recommended, read from the AI shopping data. */
export async function recommendedFeedProducts(
	brandId: string,
	days: number,
	now = new Date(),
): Promise<RecommendedFeedProduct[]> {
	const since = new Date(now.getTime() - days * DAY_MS);
	const [rows, feed] = await Promise.all([
		db
			.select({
				runId: runProducts.runId,
				model: runProducts.model,
				runAt: runProducts.runAt,
				position: runProducts.position,
				name: runProducts.name,
				url: runProducts.url,
			})
			.from(runProducts)
			.where(
				and(
					eq(runProducts.brandId, brandId),
					gte(runProducts.runAt, since),
					inArray(runProducts.owner, ["brand", "other"]),
				),
			)
			.limit(MAX_ANSWER_ROWS),
		listFeedRows(brandId),
	]);
	return feed
		.map((row) => ({ row, matches: rows.filter((answer) => isSameProduct(answer, row.item)) }))
		.filter(({ matches }) => matches.length > 0)
		.map(({ row, matches }) => ({
			itemId: row.itemId,
			title: row.item.title,
			url: row.item.url,
			answers: new Set(matches.map((match) => match.runId)).size,
			models: [...new Set(matches.map((match) => match.model))].sort(),
			bestPosition: Math.min(...matches.map((match) => match.position)),
			lastSeen: new Date(Math.max(...matches.map((match) => match.runAt.getTime()))).toISOString(),
		}))
		.sort((a, b) => b.answers - a.answers);
}

/* Nightly refresh --------------------------------------------------------- */

/** Brands whose feed is published from a site (an uploaded CSV only changes when uploaded again). */
export async function brandsWithScheduledFeeds(): Promise<string[]> {
	const rows = await db
		.select({ brandId: agentSettings.brandId, source: agentSettings.feedSource })
		.from(agentSettings)
		.innerJoin(brands, eq(brands.id, agentSettings.brandId))
		.where(and(eq(agentSettings.feedEnabled, true), eq(brands.enabled, true)));
	return rows.filter((row) => row.source !== "csv").map((row) => row.brandId);
}

export async function refreshAllFeeds(): Promise<{ refreshed: number; failed: number }> {
	const brandIds = await brandsWithScheduledFeeds();
	const outcomes = await brandIds.reduce<Promise<boolean[]>>(async (previous, brandId) => {
		const done = await previous;
		const okay = await refreshBrandFeed(brandId).then(
			() => true,
			() => false,
		);
		return [...done, okay];
	}, Promise.resolve([]));
	return { refreshed: outcomes.filter(Boolean).length, failed: outcomes.filter((okay) => !okay).length };
}
