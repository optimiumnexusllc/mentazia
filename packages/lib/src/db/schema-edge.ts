/**
 * Tables of the "edge" feature (Mentazia Edge): the interceptor a brand
 * installs on its CDN or web server, the AI version (Markdown) of its pages
 * with every revision and who approved it, and what the interceptor served.
 */

import {
	boolean,
	date,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { brands } from "./schema";

export type EdgePlatform = "cloudflare" | "vercel" | "netlify" | "fastly" | "nginx" | "caddy" | "apache";

export interface EdgeInstallCheck {
	readonly label: string;
	readonly ok: boolean;
	readonly detail?: string;
}

export interface EdgeInstallTest {
	readonly url: string;
	readonly status: "ok" | "partial" | "missing" | "unreachable";
	readonly checks: readonly EdgeInstallCheck[];
	readonly checkedAt: string;
}

/**
 * One brand's edge site. The token the interceptor sends is random; only its
 * hash is looked up, and it is kept sealed (secret-box) so an admin can show it again.
 */
export const brandEdgeSites = pgTable(
	"brand_edge_sites",
	{
		brandId: text("brand_id")
			.primaryKey()
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		tokenHash: text("token_hash").notNull(),
		tokenSealed: text("token_sealed").notNull(),
		tokenHint: text("token_hint").notNull(),
		/** The platform the person chose for the interceptor. */
		platform: text("platform").$type<EdgePlatform>(),
		/** Off: the interceptor passes every request through untouched (kill switch). */
		active: boolean("active").notNull().default(true),
		/** Serve the approved Markdown to AI agents and on the .md addresses. */
		markdownEnabled: boolean("markdown_enabled").notNull().default(true),
		heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
		heartbeatVersion: text("heartbeat_version"),
		heartbeatPlatform: text("heartbeat_platform"),
		/** When the interceptor last loaded the manifest, as it reports it. */
		heartbeatSyncedAt: timestamp("heartbeat_synced_at", { withTimezone: true }),
		lastTest: jsonb("last_test").$type<EdgeInstallTest | null>(),
		lastTestAt: timestamp("last_test_at", { withTimezone: true }),
		/** Bumped by every change that alters what the interceptor serves. */
		revision: integer("revision").notNull().default(0),
		createdByUserId: text("created_by_user_id"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [uniqueIndex("brand_edge_sites_token_idx").on(table.tokenHash)],
).enableRLS();

export type BrandEdgeSite = typeof brandEdgeSites.$inferSelect;

/** A page of the brand's site that has (or will have) an AI version. */
export const edgePages = pgTable(
	"edge_pages",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		url: text("url").notNull(),
		/** URL path without trailing slash ("/" for the home page): what the interceptor looks up. */
		path: text("path").notNull(),
		title: text("title"),
		/** The approved revision served to AI agents; null = nothing served. */
		liveRevisionId: uuid("live_revision_id"),
		/** The newest revision, approved or waiting. */
		latestRevisionId: uuid("latest_revision_id"),
		/** Taken out by an admin: never served, never refreshed, until added again. */
		removedAt: timestamp("removed_at", { withTimezone: true }),
		lastFetchedAt: timestamp("last_fetched_at", { withTimezone: true }),
		lastError: text("last_error"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [uniqueIndex("edge_pages_brand_path_idx").on(table.brandId, table.path)],
).enableRLS();

export type EdgePage = typeof edgePages.$inferSelect;

export type EdgeRevisionStatus = "pending" | "approved" | "rejected" | "superseded";

/** One version of a page's Markdown: what it was built from, its fingerprint, and who reviewed it. */
export const edgePageRevisions = pgTable(
	"edge_page_revisions",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		pageId: uuid("page_id")
			.notNull()
			.references(() => edgePages.id, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		markdown: text("markdown").notNull(),
		/** SHA-256 of the Markdown: the ETag the interceptor caches on. */
		contentHash: text("content_hash").notNull(),
		/** SHA-256 of the text read on the page, to tell a page change from an enrichment change. */
		sourceHash: text("source_hash").notNull(),
		/** When the page's own text was first seen as it is in this revision: the date the Markdown shows. */
		sourceChangedAt: timestamp("source_changed_at", { withTimezone: true }).notNull(),
		words: integer("words").notNull().default(0),
		facts: integer("facts").notNull().default(0),
		faqs: integer("faqs").notNull().default(0),
		status: text("status").$type<EdgeRevisionStatus>().notNull().default("pending"),
		reviewedByUserId: text("reviewed_by_user_id"),
		reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [index("edge_page_revisions_page_idx").on(table.pageId, table.createdAt)],
).enableRLS();

export type EdgePageRevision = typeof edgePageRevisions.$inferSelect;

/** What the interceptor reported serving, per day and per crawler: markdown, or the page with injected data. */
export const edgeServeDaily = pgTable(
	"edge_serve_daily",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		day: date("day", { mode: "string" }).notNull(),
		/** Catalog id of the crawler, or "other" (a request asking for Markdown with no known user agent). */
		botId: text("bot_id").notNull(),
		/** markdown | html */
		kind: text("kind").notNull(),
		count: integer("count").notNull().default(0),
	},
	(table) => [primaryKey({ columns: [table.brandId, table.day, table.botId, table.kind] })],
).enableRLS();
