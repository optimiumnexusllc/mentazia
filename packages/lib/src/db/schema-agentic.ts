/**
 * Agent readiness: the brand's product feed for AI shopping surfaces, its public
 * "Brand MCP" endpoint for AI agents, and the stored readiness and journey reports.
 */

import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { brands } from "./schema";

export interface AgentFaqEntry {
	question: string;
	answer: string;
}

export interface AgentLocation {
	name: string;
	address: string;
	hours: string;
	phone: string;
	url: string;
}

export interface AgentLink {
	label: string;
	url: string;
}

/** What the brand publishes to agents beyond its reference facts and feed. */
export interface AgentProfile {
	summary: string;
	email: string;
	phone: string;
	faq: AgentFaqEntry[];
	locations: AgentLocation[];
	links: AgentLink[];
}

export interface FeedRefreshStats {
	total: number;
	valid: number;
	withWarnings: number;
	rejected: number;
	source: string;
}

/** One row per brand, created on first visit to the page. */
export const agentSettings = pgTable(
	"agent_settings",
	{
		brandId: text("brand_id")
			.primaryKey()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** Public by design (submitted to merchant programs), so kept in clear to show again; rotatable. */
		feedToken: text("feed_token").notNull(),
		mcpToken: text("mcp_token").notNull(),
		mcpEnabled: boolean("mcp_enabled").notNull().default(false),
		/** auto | shopify | woocommerce | jsonld | csv */
		feedSource: text("feed_source").notNull().default("auto"),
		feedSourceUrl: text("feed_source_url").notNull().default(""),
		feedEnabled: boolean("feed_enabled").notNull().default(false),
		sellerName: text("seller_name").notNull().default(""),
		storeCountry: text("store_country").notNull().default(""),
		targetCountries: text("target_countries").array().notNull().default([]),
		defaultCurrency: text("default_currency").notNull().default(""),
		returnPolicyUrl: text("return_policy_url").notNull().default(""),
		returnDays: integer("return_days"),
		acceptsReturns: boolean("accepts_returns"),
		privacyUrl: text("privacy_url").notNull().default(""),
		termsUrl: text("terms_url").notNull().default(""),
		/** The default shipping charge, `5.00 EUR`; empty when unknown. */
		shippingPrice: text("shipping_price").notNull().default(""),
		profile: jsonb("profile").$type<AgentProfile>(),
		feedRefreshedAt: timestamp("feed_refreshed_at", { withTimezone: true }),
		feedError: text("feed_error"),
		feedStats: jsonb("feed_stats").$type<FeedRefreshStats>(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("agent_settings_feed_token_idx").on(table.feedToken),
		uniqueIndex("agent_settings_mcp_token_idx").on(table.mcpToken),
	],
).enableRLS();

/** One product of the brand's feed, as last imported, with its validation verdict. */
export const agentFeedItems = pgTable(
	"agent_feed_items",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		itemId: text("item_id").notNull(),
		/** The row in OpenAI product feed field names. */
		data: jsonb("data").$type<Record<string, unknown>>().notNull(),
		issues: jsonb("issues").$type<Array<{ field: string; level: string; code: string }>>().notNull().default([]),
		/** No blocking issue: the row is published. */
		valid: boolean("valid").notNull(),
		position: integer("position").notNull().default(0),
		updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		uniqueIndex("agent_feed_items_brand_item_idx").on(table.brandId, table.itemId),
		index("agent_feed_items_brand_position_idx").on(table.brandId, table.position),
	],
).enableRLS();

/** Readiness audits and agent journey simulations, newest kept for the page and the trend. */
export const agentReports = pgTable(
	"agent_reports",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** readiness | journey */
		kind: text("kind").notNull(),
		score: integer("score").notNull(),
		result: jsonb("result").$type<Record<string, unknown>>().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [index("agent_reports_brand_kind_idx").on(table.brandId, table.kind, table.createdAt)],
).enableRLS();
