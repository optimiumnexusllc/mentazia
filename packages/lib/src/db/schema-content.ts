/** Tables of the "content" feature. Kept apart from schema.ts so features can be built side by side. */

import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { brands, geoServiceDeliverables, organization, prompts } from "./schema";

export interface MonthlyVolume {
	year: number;
	month: number;
	volume: number | null;
}

/**
 * Search volumes per keyword and market, shared by every brand: one DataForSEO
 * row is paid for once a month whichever brand asks for it.
 */
export const keywordVolumes = pgTable(
	"keyword_volumes",
	{
		keyword: text("keyword").notNull(),
		locationCode: integer("location_code").notNull(),
		languageCode: text("language_code").notNull(),
		/** Monthly questions asked to AI assistants (DataForSEO AI Keyword Data), null when unknown. */
		aiVolume: integer("ai_volume"),
		aiTrend: jsonb("ai_trend").$type<MonthlyVolume[]>().notNull().default([]),
		/** Monthly Google searches (Google Ads through DataForSEO), null when unknown. */
		googleVolume: integer("google_volume"),
		googleTrend: jsonb("google_trend").$type<MonthlyVolume[]>().notNull().default([]),
		fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
		/** When each source last answered for this keyword: one failing leaves the other's volumes and date alone. */
		aiFetchedAt: timestamp("ai_fetched_at", { withTimezone: true }),
		googleFetchedAt: timestamp("google_fetched_at", { withTimezone: true }),
	},
	(table) => ({
		pk: primaryKey({ columns: [table.keyword, table.locationCode, table.languageCode] }),
	}),
).enableRLS();

/** The keywords that stand for a tracked prompt, and the demand they carry. */
export const promptDemand = pgTable(
	"prompt_demand",
	{
		promptId: uuid("prompt_id")
			.primaryKey()
			.references(() => prompts.id, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** The prompt text the keywords were extracted from: a different text means extracting again. */
		promptValue: text("prompt_value").notNull(),
		keywords: text("keywords").array().notNull().default([]),
		locationCode: integer("location_code").notNull(),
		languageCode: text("language_code").notNull(),
		aiVolume: integer("ai_volume"),
		googleVolume: integer("google_volume"),
		/** The trend of the keyword that carries the most demand. */
		trend: jsonb("trend").$type<MonthlyVolume[]>().notNull().default([]),
		/** "ai" or "google": which volume the trend is. */
		trendSource: text("trend_source"),
		checkedAt: timestamp("checked_at", { withTimezone: true }),
	},
	(table) => ({
		brandIdx: index("prompt_demand_brand_idx").on(table.brandId),
	}),
).enableRLS();

/** Prompts proposed from Search Console, Bing and fan-out queries, until added or dismissed. */
export const promptIdeas = pgTable(
	"prompt_ideas",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		prompt: text("prompt").notNull(),
		/** The query it comes from, as people or assistants typed it. */
		query: text("query").notNull(),
		/** google | bing | fanout */
		source: text("source").notNull(),
		/** Impressions (Search Console, Bing) or times an assistant searched it (fan-out). */
		signal: integer("signal").notNull().default(0),
		keyword: text("keyword").notNull(),
		aiVolume: integer("ai_volume"),
		googleVolume: integer("google_volume"),
		/** new | added | dismissed */
		status: text("status").notNull().default("new"),
		promptId: uuid("prompt_id").references(() => prompts.id, { onDelete: "set null" }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		brandIdx: index("prompt_ideas_brand_idx").on(table.brandId, table.status),
	}),
).enableRLS();

/** A brand's writing context and its WordPress link (credentials sealed with the secret box). */
export const brandContentSettings = pgTable("brand_content_settings", {
	brandId: text("brand_id")
		.primaryKey()
		.notNull()
		.references(() => brands.id, { onDelete: "cascade" }),
	description: text("description").notNull().default(""),
	tone: text("tone").notNull().default(""),
	wordpressUrl: text("wordpress_url"),
	wordpressUser: text("wordpress_user"),
	wordpressPassword: text("wordpress_password"),
	/** posts | pages */
	wordpressType: text("wordpress_type").notNull().default("posts"),
	wordpressStatus: text("wordpress_status"),
	wordpressCheckedAt: timestamp("wordpress_checked_at", { withTimezone: true }),
	demandCheckedAt: timestamp("demand_checked_at", { withTimezone: true }),
	demandError: text("demand_error"),
	ideasCheckedAt: timestamp("ideas_checked_at", { withTimezone: true }),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();

export type ContentKind = "faq" | "answer" | "comparison" | "update";
export type ContentStatus = "draft" | "review" | "published";

export interface ContentSource {
	key: string;
	reason: string;
	questions: string[];
	promptIds: string[];
	competitors: string[];
	targetUrl: string | null;
}

export const contentDrafts = pgTable(
	"content_drafts",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		kind: text("kind").$type<ContentKind>().notNull(),
		status: text("status").$type<ContentStatus>().notNull().default("draft"),
		title: text("title").notNull(),
		metaDescription: text("meta_description").notNull().default(""),
		markdown: text("markdown").notNull(),
		factsToCheck: jsonb("facts_to_check").$type<string[]>().notNull().default([]),
		language: text("language").notNull().default("fr"),
		source: jsonb("source").$type<ContentSource>().notNull(),
		model: text("model"),
		wordpressPostId: integer("wordpress_post_id"),
		/** The site the post id belongs to: an id from another site is never reused. */
		wordpressSiteUrl: text("wordpress_site_url"),
		wordpressLink: text("wordpress_link"),
		wordpressPushedAt: timestamp("wordpress_pushed_at", { withTimezone: true }),
		deliverableId: uuid("deliverable_id").references(() => geoServiceDeliverables.id, { onDelete: "set null" }),
		createdBy: text("created_by"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		brandIdx: index("content_drafts_brand_idx").on(table.brandId, table.updatedAt),
	}),
).enableRLS();

/** One row per generation, kept when the draft is deleted: the monthly allowance counts these. */
export const contentGenerations = pgTable(
	"content_generations",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		orgIdx: index("content_generations_org_idx").on(table.organizationId, table.createdAt),
	}),
).enableRLS();

export type ContentDraft = typeof contentDrafts.$inferSelect;
export type PromptIdea = typeof promptIdeas.$inferSelect;
