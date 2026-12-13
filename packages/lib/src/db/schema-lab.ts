/** Tables of the "lab" feature. Kept apart from schema.ts so features can be built side by side. */

import type { ModelConfig } from "@workspace/config/scrape-targets";
import { boolean, index, integer, jsonb, pgTable, real, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { brands, organization, prompts } from "./schema";

/** A profile a question can be asked as: passed to the model as a neutral note about who is asking. */
export const labPersonas = pgTable(
	"lab_personas",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		description: text("description").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [index("lab_personas_brand_idx").on(table.brandId)],
).enableRLS();

/** The personas a tracked prompt is also asked as, and the follow-ups asked after it in the same conversation. */
export const promptConversations = pgTable(
	"prompt_conversations",
	{
		promptId: uuid("prompt_id")
			.primaryKey()
			.references(() => prompts.id, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		personaIds: uuid("persona_ids").array().notNull().default([]),
		followUps: text("follow_ups").array().notNull().default([]),
		lastRunAt: timestamp("last_run_at", { withTimezone: true }),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [index("prompt_conversations_brand_idx").on(table.brandId)],
).enableRLS();

export interface ConversationTurnResult {
	question: string;
	answer: string;
	citations: { url: string; title: string | null; domain: string }[];
	brandMentioned: boolean;
	position: number | null;
	sentiment: string | null;
	competitors: string[];
	/** The sentence the brand is named in, when it is. */
	excerpt: string | null;
}

/** One conversation (question, then follow-ups) with one model, as one persona or none. Kept apart from prompt_runs so it never moves the main figures. */
export const conversationRuns = pgTable(
	"conversation_runs",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		promptId: uuid("prompt_id")
			.notNull()
			.references(() => prompts.id, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		personaId: uuid("persona_id").references(() => labPersonas.id, { onDelete: "set null" }),
		/** The persona's name when it was asked, kept if the persona is deleted. */
		personaName: text("persona_name"),
		model: text("model").notNull(),
		provider: text("provider").notNull(),
		version: text("version").notNull(),
		webSearchEnabled: boolean("web_search_enabled").notNull(),
		turns: jsonb("turns").$type<ConversationTurnResult[]>().notNull(),
		error: text("error"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [index("conversation_runs_prompt_idx").on(table.promptId, table.createdAt)],
).enableRLS();

export type LabTestStatus = "pending" | "running" | "done" | "failed";

export interface LabPageInput {
	title: string;
	url: string | null;
	text: string;
}

/** A citation-lab test: a page tried against tracked questions before it is published. */
export const labTests = pgTable(
	"lab_tests",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		status: text("status").$type<LabTestStatus>().notNull().default("pending"),
		page: jsonb("page").$type<LabPageInput>().notNull(),
		/** The version online today, for the before/after comparison. */
		baseline: jsonb("baseline").$type<LabPageInput | null>(),
		draftId: uuid("draft_id"),
		questions: jsonb("questions").$type<{ text: string; promptId: string | null }[]>().notNull(),
		trials: integer("trials").notNull(),
		/** Model calls reserved from the monthly allowance. */
		calls: integer("calls").notNull(),
		/** The models the reservation was counted for; the test asks these and no others. */
		targets: jsonb("targets").$type<ModelConfig[]>(),
		/** Calls made so far, so a test that dies gives back only what it did not use. */
		callsMade: integer("calls_made").notNull().default(0),
		startedAt: timestamp("started_at", { withTimezone: true }),
		result: jsonb("result"),
		error: text("error"),
		createdBy: text("created_by"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
	},
	(table) => [index("lab_tests_brand_idx").on(table.brandId, table.createdAt)],
).enableRLS();

/** One row per lab reservation, kept when the test is deleted: the monthly allowance sums `calls`. */
export const labUsage = pgTable(
	"lab_usage",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		calls: integer("calls").notNull(),
		/** No foreign key: the reservation outlives its test, and is given back only when the test fails. */
		testId: uuid("test_id"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [index("lab_usage_org_idx").on(table.organizationId, table.createdAt)],
).enableRLS();

export type AlertChannelKind = "email" | "slack" | "teams" | "webhook";

/** Where alerts go. `target` (addresses or URL) and `secret` (the webhook signing key) are sealed with the secret box. */
export const alertChannels = pgTable(
	"alert_channels",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		kind: text("kind").$type<AlertChannelKind>().notNull(),
		label: text("label").notNull(),
		target: text("target").notNull(),
		secret: text("secret"),
		enabled: boolean("enabled").notNull().default(true),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [index("alert_channels_brand_idx").on(table.brandId)],
).enableRLS();

/** One day: an alert rule repeats on a channel at most daily unless set otherwise. */
export const DEFAULT_ALERT_INTERVAL_HOURS = 24;

export type AlertRuleKind = "visibility-drop" | "competitor-ahead" | "accuracy-error" | "new-source" | "anomaly";

export const alertRules = pgTable(
	"alert_rules",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		kind: text("kind").$type<AlertRuleKind>().notNull(),
		/** Points of visibility for a drop; unused by the other kinds. */
		threshold: real("threshold"),
		channelIds: uuid("channel_ids").array().notNull().default([]),
		/** At most one sending per channel in this many hours. */
		minIntervalHours: integer("min_interval_hours").notNull().default(DEFAULT_ALERT_INTERVAL_HOURS),
		enabled: boolean("enabled").notNull().default(true),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [index("alert_rules_brand_idx").on(table.brandId)],
).enableRLS();

export type AlertEventStatus = "sent" | "failed" | "test";

/** The alert log, and the memory deduplication reads: one row per alert and channel. */
export const alertEvents = pgTable(
	"alert_events",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		ruleId: uuid("rule_id").references(() => alertRules.id, { onDelete: "set null" }),
		channelId: uuid("channel_id").references(() => alertChannels.id, { onDelete: "set null" }),
		dedupeKey: text("dedupe_key").notNull(),
		status: text("status").$type<AlertEventStatus>().notNull(),
		title: text("title").notNull(),
		message: text("message").notNull(),
		error: text("error"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		index("alert_events_brand_idx").on(table.brandId, table.createdAt),
		uniqueIndex("alert_events_dedupe_idx").on(table.ruleId, table.channelId, table.dedupeKey),
	],
).enableRLS();

/** The communities view, rebuilt on demand: reading the cited threads costs requests. */
export const communitySnapshots = pgTable("community_snapshots", {
	brandId: text("brand_id")
		.primaryKey()
		.notNull()
		.references(() => brands.id, { onDelete: "cascade" }),
	data: jsonb("data").notNull(),
	checkedAt: timestamp("checked_at", { withTimezone: true }).defaultNow().notNull(),
}).enableRLS();

export type LabPersona = typeof labPersonas.$inferSelect;
export type AlertChannel = typeof alertChannels.$inferSelect;
export type AlertRule = typeof alertRules.$inferSelect;
export type LabTest = typeof labTests.$inferSelect;
