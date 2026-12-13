/** Tables of the "ai-bots" feature. Kept apart from schema.ts so features can be built side by side. */

import {
	bigint,
	boolean,
	date,
	doublePrecision,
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

/**
 * How a brand's site reports AI traffic: a secret collection key for server-side
 * sources (WordPress, log uploads), kept only as a SHA-256 hash, and a public site
 * id for the browser script, which may only send visits and conversions.
 */
export const aiCollectSettings = pgTable(
	"ai_collect_settings",
	{
		brandId: text("brand_id")
			.primaryKey()
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		keyHash: text("key_hash"),
		keyHint: text("key_hint"),
		keyCreatedAt: timestamp("key_created_at", { withTimezone: true }),
		siteId: text("site_id").notNull(),
		lastEventAt: timestamp("last_event_at", { withTimezone: true }),
		ga4Property: text("ga4_property"),
		ga4Status: text("ga4_status"),
		ga4Error: text("ga4_error"),
		ga4CheckedAt: timestamp("ga4_checked_at", { withTimezone: true }),
		/** HTTPS address that receives the alerts, signed with HMAC-SHA256. */
		webhookUrl: text("webhook_url"),
		/** The signing secret, sealed with secret-box. */
		webhookSecret: text("webhook_secret"),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("ai_collect_settings_key_hash_idx").on(table.keyHash),
		uniqueIndex("ai_collect_settings_site_id_idx").on(table.siteId),
	],
).enableRLS();

/**
 * Raw events, kept 30 days so a batch sent twice is counted once. No IP address
 * is stored: it is checked against the crawler's published ranges, then dropped.
 */
export const aiTrafficEvents = pgTable(
	"ai_traffic_events",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** "crawl", "visit" or "conversion". */
		type: text("type").notNull(),
		dedupeKey: text("dedupe_key").notNull(),
		occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
		crawlerId: text("crawler_id"),
		/** "verified", "spoofed" (claims a crawler, comes from elsewhere) or "unverified". */
		verification: text("verification"),
		path: text("path"),
		status: integer("status"),
		bytes: bigint("bytes", { mode: "number" }),
		/** "signature", "ip" or "dns": how a verified crawler was recognized. */
		verifiedBy: text("verified_by"),
		durationMs: integer("duration_ms"),
		/** The firewall answered with a block or a challenge page instead of the content. */
		challenged: boolean("challenged"),
		assistant: text("assistant"),
		/** A hash of the anonymous visit id the site generated, scoped to the brand. */
		visitHash: text("visit_hash"),
		name: text("name"),
		value: doublePrecision("value"),
		currency: text("currency"),
		receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		uniqueIndex("ai_traffic_events_dedupe_idx").on(table.brandId, table.dedupeKey),
		index("ai_traffic_events_visit_idx").on(table.brandId, table.visitHash),
		index("ai_traffic_events_received_idx").on(table.receivedAt),
	],
).enableRLS();

export const aiCrawlerDaily = pgTable(
	"ai_crawler_daily",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		day: date("day", { mode: "string" }).notNull(),
		crawlerId: text("crawler_id").notNull(),
		verification: text("verification").notNull(),
		path: text("path").notNull(),
		status: integer("status").notNull(),
		hits: integer("hits").notNull().default(0),
		bytes: bigint("bytes", { mode: "number" }).notNull().default(0),
		signedHits: integer("signed_hits").notNull().default(0),
		challengedHits: integer("challenged_hits").notNull().default(0),
		/** Total response time of the `timedHits` that reported one. */
		durationMs: bigint("duration_ms", { mode: "number" }).notNull().default(0),
		timedHits: integer("timed_hits").notNull().default(0),
	},
	(table) => [
		primaryKey({
			name: "ai_crawler_daily_pk",
			columns: [table.brandId, table.day, table.crawlerId, table.verification, table.path, table.status],
		}),
	],
).enableRLS();

export const aiReferralDaily = pgTable(
	"ai_referral_daily",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		day: date("day", { mode: "string" }).notNull(),
		assistant: text("assistant").notNull(),
		path: text("path").notNull(),
		visits: integer("visits").notNull().default(0),
	},
	(table) => [
		primaryKey({ name: "ai_referral_daily_pk", columns: [table.brandId, table.day, table.assistant, table.path] }),
	],
).enableRLS();

/** Conversions of visits that came from an AI assistant; `assistant` is empty when the visit was not seen. */
export const aiConversionDaily = pgTable(
	"ai_conversion_daily",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		day: date("day", { mode: "string" }).notNull(),
		assistant: text("assistant").notNull(),
		name: text("name").notNull(),
		currency: text("currency").notNull(),
		conversions: integer("conversions").notNull().default(0),
		value: doublePrecision("value").notNull().default(0),
	},
	(table) => [
		primaryKey({
			name: "ai_conversion_daily_pk",
			columns: [table.brandId, table.day, table.assistant, table.name, table.currency],
		}),
	],
).enableRLS();

/** Google Analytics 4 sessions and key events by AI source, as GA4 reported them at the last sync. */
export const aiGa4Daily = pgTable(
	"ai_ga4_daily",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		day: date("day", { mode: "string" }).notNull(),
		assistant: text("assistant").notNull(),
		sessions: integer("sessions").notNull().default(0),
		keyEvents: doublePrecision("key_events").notNull().default(0),
		revenue: doublePrecision("revenue").notNull().default(0),
	},
	(table) => [primaryKey({ name: "ai_ga4_daily_pk", columns: [table.brandId, table.day, table.assistant] })],
).enableRLS();

/**
 * One row per problem the nightly check found (an answer crawler blocked, a drop in its visits…). A problem that
 * persists keeps its row, so it is announced once; it is closed when it goes away.
 */
export const aiBotAlerts = pgTable(
	"ai_bot_alerts",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		kind: text("kind").notNull(),
		/** The crawler, assistant or status class it is about; "" when it is about the whole site. */
		subject: text("subject").notNull(),
		severity: text("severity").notNull(),
		details: jsonb("details").$type<Record<string, string | number | string[]>>().notNull(),
		firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).defaultNow().notNull(),
		lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
		resolvedAt: timestamp("resolved_at", { withTimezone: true }),
		notifiedAt: timestamp("notified_at", { withTimezone: true }),
	},
	(table) => [
		uniqueIndex("ai_bot_alerts_subject_idx").on(table.brandId, table.kind, table.subject),
		index("ai_bot_alerts_open_idx").on(table.brandId, table.resolvedAt),
	],
).enableRLS();
