/** Tables of the "roi" feature. Kept apart from schema.ts so features can be built side by side. */

import {
	date,
	doublePrecision,
	index,
	integer,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { brands } from "./schema";

/**
 * How a brand's orders reach Mentazia and how its revenue is reported. The Shopify webhook address carries
 * `webhookToken`; every delivery must also be signed with the store's webhook secret, sealed with secret-box.
 */
export const revenueSettings = pgTable(
	"revenue_settings",
	{
		brandId: text("brand_id")
			.primaryKey()
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		webhookToken: text("webhook_token").notNull(),
		/** The address before the key was last replaced, still accepted until `previousTokenUntil` (signed with the new key). */
		previousWebhookToken: text("previous_webhook_token"),
		previousTokenUntil: timestamp("previous_token_until", { withTimezone: true }),
		shopifySecret: text("shopify_secret"),
		shopifySecretHint: text("shopify_secret_hint"),
		/** The *.myshopify.com domain of the first valid delivery; deliveries from another store are refused. */
		shopifyShop: text("shopify_shop"),
		shopifyLastAt: timestamp("shopify_last_at", { withTimezone: true }),
		shopifyError: text("shopify_error"),
		wooLastAt: timestamp("woo_last_at", { withTimezone: true }),
		ga4LastAt: timestamp("ga4_last_at", { withTimezone: true }),
		ga4Status: text("ga4_status"),
		ga4Error: text("ga4_error"),
		ga4Currency: text("ga4_currency"),
		/** ISO 4217 code every amount is converted to, when a dated rate exists. */
		reportingCurrency: text("reporting_currency").notNull().default("EUR"),
		/** 0..100; when set, the ROI is computed on gross margin rather than on revenue. */
		grossMarginPct: doublePrecision("gross_margin_pct"),
		reportRecipients: text("report_recipients").array().notNull().default([]),
		reportLocale: text("report_locale").notNull().default("fr"),
		/** "YYYY-MM" of the last monthly report sent. */
		reportLastMonth: text("report_last_month"),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("revenue_settings_webhook_token_idx").on(table.webhookToken),
		index("revenue_settings_previous_token_idx").on(table.previousWebhookToken),
	],
).enableRLS();

/**
 * One order as one source reported it. No customer data: the order's ids are kept only as hashes scoped to the
 * brand (`orderKey`, `matchKeys`), the landing page without its query string, and the assistant it came from.
 */
export const revenueOrders = pgTable(
	"revenue_orders",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** "shopify", "woocommerce" or "ga4". */
		source: text("source").notNull(),
		orderKey: text("order_key").notNull(),
		/** Hashes of every id the order may appear under elsewhere (Shopify id and name, GA4 transaction id…). */
		matchKeys: text("match_keys").array().notNull().default([]),
		occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
		currency: text("currency").notNull(),
		amount: doublePrecision("amount").notNull(),
		/** "paid", "pending", "cancelled", "refunded" or "test". */
		status: text("status").notNull(),
		lastAssistant: text("last_assistant"),
		firstAssistant: text("first_assistant"),
		landingPath: text("landing_path"),
		/** How the assistant was recognized: referrer, utm, source-name, journey, ga4-session, ga4-first-user, woo. */
		evidence: text("evidence"),
		/** The source's own update time, so a late delivery never overwrites a newer state. */
		sourceUpdatedAt: timestamp("source_updated_at", { withTimezone: true }),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("revenue_orders_key_idx").on(table.brandId, table.source, table.orderKey),
		index("revenue_orders_brand_time_idx").on(table.brandId, table.occurredAt),
	],
).enableRLS();

/** Each refund once, whichever delivery reported it. */
export const revenueRefunds = pgTable(
	"revenue_refunds",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		source: text("source").notNull(),
		orderKey: text("order_key").notNull(),
		refundKey: text("refund_key").notNull(),
		amount: doublePrecision("amount").notNull(),
		currency: text("currency"),
		occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
	},
	(table) => [
		primaryKey({
			name: "revenue_refunds_pk",
			columns: [table.brandId, table.source, table.orderKey, table.refundKey],
		}),
	],
).enableRLS();

/** What the brand spends on GEO each month, in its reporting currency. */
export const revenueCosts = pgTable(
	"revenue_costs",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** "YYYY-MM". */
		month: text("month").notNull(),
		currency: text("currency").notNull(),
		subscription: doublePrecision("subscription").notNull().default(0),
		services: doublePrecision("services").notNull().default(0),
		content: doublePrecision("content").notNull().default(0),
	},
	(table) => [primaryKey({ name: "revenue_costs_pk", columns: [table.brandId, table.month] })],
).enableRLS();

/** Reference exchange rates shared by every brand: units of `currency` for one euro, as `source` published them. */
export const revenueFxRates = pgTable(
	"revenue_fx_rates",
	{
		day: date("day", { mode: "string" }).notNull(),
		currency: text("currency").notNull(),
		perEur: doublePrecision("per_eur").notNull(),
		source: text("source").notNull(),
	},
	(table) => [primaryKey({ name: "revenue_fx_rates_pk", columns: [table.day, table.currency, table.source] })],
).enableRLS();

/** Rates a brand entered itself: one `base` is worth `rate` of `quote` from `day` on. */
export const revenueFxManual = pgTable(
	"revenue_fx_manual",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		day: date("day", { mode: "string" }).notNull(),
		base: text("base").notNull(),
		quote: text("quote").notNull(),
		rate: doublePrecision("rate").notNull(),
	},
	(table) => [
		primaryKey({ name: "revenue_fx_manual_pk", columns: [table.brandId, table.day, table.base, table.quote] }),
	],
).enableRLS();

/** GA4 revenue of direct and organic sessions, for the "AI influence" estimate only. */
export const revenueChannelDaily = pgTable(
	"revenue_channel_daily",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		day: date("day", { mode: "string" }).notNull(),
		/** "direct" or "organic". */
		channel: text("channel").notNull(),
		currency: text("currency").notNull(),
		revenue: doublePrecision("revenue").notNull().default(0),
		sessions: integer("sessions").notNull().default(0),
	},
	(table) => [primaryKey({ name: "revenue_channel_daily_pk", columns: [table.brandId, table.day, table.channel] })],
).enableRLS();
