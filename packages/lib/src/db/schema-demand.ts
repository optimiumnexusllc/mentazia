/** Tables of the "demand" feature. Kept apart from schema.ts so features can be built side by side. */

import {
	boolean,
	index,
	integer,
	jsonb,
	numeric,
	pgTable,
	primaryKey,
	real,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { brandKeywords, brands, prompts } from "./schema";
import type { MonthlyVolume } from "./schema-content";

export type DemandConfidence = "high" | "medium" | "low" | "none";
export type DemandSourceKind = "ai-volume" | "google-volume" | "search-console" | "bing" | "llm-mentions";

/** One reading that went into an estimate, shown to the customer as is. */
export interface DemandEvidence {
	kind: DemandSourceKind;
	/** Monthly volume that source gives (before conversion to AI prompts). */
	volume: number;
	/** The keywords or queries it covers. */
	keywords: string[];
}

/** A monthly estimate of prompts asked to AI assistants: never a measure. */
export interface DemandEstimate {
	low: number;
	mid: number;
	high: number;
	confidence: DemandConfidence;
	evidence: DemandEvidence[];
	/** AI prompts per Google search used to convert search volumes, and where it comes from. */
	ratio: { value: number; calibrated: boolean; pairs: number };
}

export interface DemandPromptType {
	type: string;
	share: number;
	low: number;
	mid: number;
	high: number;
	examples: string[];
}

export interface DemandTopicPrompt {
	promptId: string;
	value: string;
}

/** A cluster of keywords and questions about one need, measured per market. */
export const demandTopics = pgTable(
	"demand_topics",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** Stable across refreshes: the cluster's two strongest stems, sorted. */
		key: text("key").notNull(),
		label: text("label").notNull(),
		/** Stems most of its members share: how new questions find their topic. */
		core: text("core").array().notNull().default([]),
		keywords: text("keywords").array().notNull().default([]),
		/** Questions people or assistants asked that fall in the topic (Search Console, PAA, fan-out…). */
		questions: text("questions").array().notNull().default([]),
		trackedPrompts: jsonb("tracked_prompts").$type<DemandTopicPrompt[]>().notNull().default([]),
		locationCode: integer("location_code").notNull(),
		languageCode: text("language_code").notNull(),
		estimate: jsonb("estimate").$type<DemandEstimate | null>(),
		promptTypes: jsonb("prompt_types").$type<DemandPromptType[]>().notNull().default([]),
		trend: jsonb("trend").$type<MonthlyVolume[]>().notNull().default([]),
		/** growing | declining | stable | null when the history is too short. */
		trendDirection: text("trend_direction"),
		trendChange: real("trend_change"),
		/** Month numbers (1-12) that stand well above the year's average. */
		peakMonths: integer("peak_months").array().notNull().default([]),
		/** Share of answers to the topic's tracked prompts that name the brand, null without tracked prompts. */
		brandShare: real("brand_share"),
		/** The brand's mentions among every brand named (it and its competitors). */
		shareOfVoice: real("share_of_voice"),
		leader: text("leader"),
		leaderShare: real("leader_share"),
		runs: integer("runs").notNull().default(0),
		computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [uniqueIndex("demand_topics_brand_key_idx").on(table.brandId, table.key)],
).enableRLS();

export type DemandOrigin =
	| "search-console"
	| "bing"
	| "people-also-ask"
	| "autocomplete"
	| "llm-mentions"
	| "fanout"
	| "expansion"
	| "competitor";

export type JourneyStage = "discovery" | "comparison" | "decision" | "post-purchase";
export type DemandIntent = "informational" | "commercial" | "transactional" | "navigational" | "support";

export interface PriorityFactors {
	volume: number;
	intent: number;
	gap: number;
	ease: number;
}

/** A prompt worth tracking, found from real questions and the brand's context, until added or dismissed. */
export const demandPrompts = pgTable(
	"demand_prompts",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** Normalized stems: the same question found twice is one row. */
		key: text("key").notNull(),
		prompt: text("prompt").notNull(),
		/** What it was found from, as people or assistants typed it. */
		query: text("query").notNull(),
		origins: text("origins").array().$type<DemandOrigin[]>().notNull().default([]),
		topicKey: text("topic_key"),
		keyword: text("keyword").notNull().default(""),
		stage: text("stage").$type<JourneyStage>().notNull(),
		intent: text("intent").$type<DemandIntent>().notNull(),
		promptType: text("prompt_type").notNull().default("other"),
		estimate: jsonb("estimate").$type<DemandEstimate | null>(),
		factors: jsonb("factors").$type<PriorityFactors>().notNull(),
		score: real("score").notNull().default(0),
		/** Competitors seen answering it (AI Overview sources, answers to the topic). */
		competitors: text("competitors").array().notNull().default([]),
		/** new | added | dismissed */
		status: text("status").notNull().default("new"),
		promptId: uuid("prompt_id").references(() => prompts.id, { onDelete: "set null" }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("demand_prompts_brand_key_idx").on(table.brandId, table.key),
		index("demand_prompts_brand_status_idx").on(table.brandId, table.status, table.score),
	],
).enableRLS();

export interface SerpReference {
	domain: string;
	url: string;
	title: string | null;
}

export interface AiModeReading {
	cited: boolean;
	references: SerpReference[];
	checkedAt: string;
}

/**
 * What Google's results page showed for a tracked keyword, read from the rank check
 * already paid for: the AI Overview's sources and the "People also ask" questions.
 */
export const demandSerpFeatures = pgTable(
	"demand_serp_features",
	{
		keywordId: uuid("keyword_id")
			.primaryKey()
			.references(() => brandKeywords.id, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		keyword: text("keyword").notNull(),
		aiOverview: boolean("ai_overview").notNull().default(false),
		overviewCited: boolean("overview_cited").notNull().default(false),
		overviewReferences: jsonb("overview_references").$type<SerpReference[]>().notNull().default([]),
		peopleAlsoAsk: text("people_also_ask").array().notNull().default([]),
		checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
		/** Google AI Mode, checked monthly for the strongest keywords within the budget. */
		aiMode: jsonb("ai_mode").$type<AiModeReading | null>(),
	},
	(table) => [index("demand_serp_features_brand_idx").on(table.brandId)],
).enableRLS();

/** DataForSEO spend per brand and UTC month, reserved under a lock before each call. */
export const demandBudget = pgTable(
	"demand_budget",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** "YYYY-MM" (UTC). */
		month: text("month").notNull(),
		reservedUsd: numeric("reserved_usd", { precision: 12, scale: 6, mode: "number" }).notNull().default(0),
		calls: integer("calls").notNull().default(0),
	},
	(table) => [primaryKey({ columns: [table.brandId, table.month] })],
).enableRLS();

/**
 * Paid answers that don't depend on the brand (autocomplete, LLM mentions, AI Mode),
 * shared by every brand for a month: one call is paid once whoever asks.
 */
export const demandApiCache = pgTable("demand_api_cache", {
	key: text("key").primaryKey().notNull(),
	payload: jsonb("payload").notNull(),
	fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
}).enableRLS();

/** When each round last ran for a brand, and what limited it. */
export const brandDemandState = pgTable("brand_demand_state", {
	brandId: text("brand_id")
		.primaryKey()
		.notNull()
		.references(() => brands.id, { onDelete: "cascade" }),
	topicsAt: timestamp("topics_at", { withTimezone: true }),
	discoveryAt: timestamp("discovery_at", { withTimezone: true }),
	/** Short codes: not-configured, budget, credentials, balance… */
	topicsNote: text("topics_note"),
	discoveryNote: text("discovery_note"),
	/** Which sources the last round could use. */
	sources: text("sources").array().notNull().default([]),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();

export type DemandTopic = typeof demandTopics.$inferSelect;
export type DemandPrompt = typeof demandPrompts.$inferSelect;
export type DemandSerpFeature = typeof demandSerpFeatures.$inferSelect;
