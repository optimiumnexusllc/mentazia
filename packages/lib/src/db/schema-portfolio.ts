/** Tables of the "portfolio" feature. Kept apart from schema.ts so features can be built side by side. */

import {
	boolean,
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
import { brands, invitation, member, organization, prompts } from "./schema";

/**
 * The brands a member with the "client" role may open. A client with no row
 * sees nothing: the restriction fails closed.
 */
export const memberBrandScopes = pgTable(
	"member_brand_scopes",
	{
		memberId: text("member_id")
			.notNull()
			.references(() => member.id, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		primaryKey({ name: "member_brand_scopes_pk", columns: [table.memberId, table.brandId] }),
		index("member_brand_scopes_brand_idx").on(table.brandId),
	],
).enableRLS();

/** The brands a pending client invitation will open once accepted. */
export const invitationBrandScopes = pgTable(
	"invitation_brand_scopes",
	{
		invitationId: text("invitation_id")
			.notNull()
			.references(() => invitation.id, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [primaryKey({ name: "invitation_brand_scopes_pk", columns: [table.invitationId, table.brandId] })],
).enableRLS();

/** "converting" is held while one request turns the audit into a brand, so a second one can't. */
export type ProspectStatus = "pending" | "running" | "completed" | "failed" | "converting" | "converted";

export interface ProspectCompetitor {
	name: string;
	domain: string;
}

/** What the analysis found, computed once when it finishes. */
export interface ProspectSummary {
	answers: number;
	/** Answers naming the prospect over all answers, 0..1. */
	visibility: number | null;
	/** The prospect's and each competitor's share of all brand mentions, 0..1. */
	shareOfVoice: { name: string; mentions: number; share: number; isProspect: boolean }[];
	models: { model: string; answers: number; visibility: number | null }[];
	prompts: { prompt: string; answers: number; mentioned: number; competitors: string[] }[];
	topDomains: { domain: string; citations: number }[];
}

/**
 * A pitch audit of a company the agency doesn't track yet. It runs a handful of
 * questions once, outside any brand, so it costs no brand slot.
 */
export const prospectAudits = pgTable(
	"prospect_audits",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		website: text("website").notNull(),
		/** ISO country the answers are read from. */
		country: text("country"),
		language: text("language"),
		competitors: jsonb("competitors").$type<ProspectCompetitor[]>().notNull().default([]),
		/** The questions asked; chosen by the analysis when the agency gives none. */
		prompts: text("prompts").array().notNull().default([]),
		models: text("models").array().notNull().default([]),
		status: text("status").$type<ProspectStatus>().notNull().default("pending"),
		error: text("error"),
		summary: jsonb("summary").$type<ProspectSummary | null>(),
		shareTokenHash: text("share_token_hash"),
		shareTokenHint: text("share_token_hint"),
		shareExpiresAt: timestamp("share_expires_at", { withTimezone: true }),
		shareViewCount: integer("share_view_count").notNull().default(0),
		shareLastViewedAt: timestamp("share_last_viewed_at", { withTimezone: true }),
		/** Set on conversion; the brand keeps the audit's answers as its first history. */
		convertedBrandId: text("converted_brand_id").references(() => brands.id, { onDelete: "set null" }),
		createdByUserId: text("created_by_user_id"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		startedAt: timestamp("started_at", { withTimezone: true }),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		/** Hidden, but still counted against the month's allowance: deleting an audit doesn't give it back. */
		deletedAt: timestamp("deleted_at", { withTimezone: true }),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("prospect_audits_org_created_idx").on(table.organizationId, table.createdAt),
		uniqueIndex("prospect_audits_share_token_idx").on(table.shareTokenHash),
	],
).enableRLS();

export type ProspectAudit = typeof prospectAudits.$inferSelect;

/** One AI answer of a pitch audit, raw as the provider gave it, so a conversion can replay it into a brand's history. */
export const prospectRuns = pgTable(
	"prospect_runs",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		prospectId: uuid("prospect_id")
			.notNull()
			.references(() => prospectAudits.id, { onDelete: "cascade" }),
		prompt: text("prompt").notNull(),
		model: text("model").notNull(),
		provider: text("provider"),
		version: text("version").notNull(),
		webSearchEnabled: boolean("web_search_enabled").notNull(),
		rawOutput: jsonb("raw_output").notNull(),
		webQueries: text("web_queries").array().notNull().default([]),
		textContent: text("text_content").notNull().default(""),
		brandMentioned: boolean("brand_mentioned").notNull(),
		competitorsMentioned: text("competitors_mentioned").array().notNull().default([]),
		citedDomains: text("cited_domains").array().notNull().default([]),
		aiCountry: text("ai_country"),
		aiLanguage: text("ai_language"),
		aiLocalization: text("ai_localization"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [index("prospect_runs_prospect_idx").on(table.prospectId)],
).enableRLS();

export type ProspectRun = typeof prospectRuns.$inferSelect;

/** An organization's outgoing webhook: an HTTPS address and the events it wants. */
export const webhookEndpoints = pgTable(
	"webhook_endpoints",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		label: text("label").notNull().default(""),
		url: text("url").notNull(),
		/** The signing secret, sealed with secret-box. */
		secretSealed: text("secret_sealed").notNull(),
		secretHint: text("secret_hint").notNull(),
		events: text("events").array().notNull().default([]),
		/** Empty means every brand of the organization. */
		brandIds: text("brand_ids").array().notNull().default([]),
		enabled: boolean("enabled").notNull().default(true),
		/** Failed attempts in a row; reset by any success. */
		consecutiveFailures: integer("consecutive_failures").notNull().default(0),
		disabledAt: timestamp("disabled_at", { withTimezone: true }),
		disabledReason: text("disabled_reason"),
		lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
		lastFailureAt: timestamp("last_failure_at", { withTimezone: true }),
		createdByUserId: text("created_by_user_id"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [index("webhook_endpoints_org_idx").on(table.organizationId)],
).enableRLS();

export type WebhookEndpoint = typeof webhookEndpoints.$inferSelect;

/** Something that happened, once: the dedupe key keeps a rescan from announcing it twice. */
export const webhookEvents = pgTable(
	"webhook_events",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		brandId: text("brand_id").references(() => brands.id, { onDelete: "cascade" }),
		type: text("type").notNull(),
		dedupeKey: text("dedupe_key").notNull(),
		data: jsonb("data").$type<Record<string, unknown>>().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		uniqueIndex("webhook_events_dedupe_idx").on(table.organizationId, table.dedupeKey),
		index("webhook_events_org_created_idx").on(table.organizationId, table.createdAt),
	],
).enableRLS();

export type WebhookEventRow = typeof webhookEvents.$inferSelect;

export type WebhookDeliveryStatus = "pending" | "succeeded" | "failed" | "test";

/** One event to one endpoint, with its attempts: the delivery log. */
export const webhookDeliveries = pgTable(
	"webhook_deliveries",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		endpointId: uuid("endpoint_id")
			.notNull()
			.references(() => webhookEndpoints.id, { onDelete: "cascade" }),
		eventId: uuid("event_id").references(() => webhookEvents.id, { onDelete: "cascade" }),
		eventType: text("event_type").notNull(),
		status: text("status").$type<WebhookDeliveryStatus>().notNull().default("pending"),
		attempts: integer("attempts").notNull().default(0),
		nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
		lastStatusCode: integer("last_status_code"),
		lastError: text("last_error"),
		lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		uniqueIndex("webhook_deliveries_endpoint_event_idx").on(table.endpointId, table.eventId),
		index("webhook_deliveries_due_idx").on(table.status, table.nextAttemptAt),
		index("webhook_deliveries_endpoint_created_idx").on(table.endpointId, table.createdAt),
		// The cascade from a purged event finds its deliveries through this.
		index("webhook_deliveries_event_idx").on(table.eventId),
	],
).enableRLS();

export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;

/** How far each organization's sources have been read for new events. */
export const webhookCursors = pgTable("webhook_cursors", {
	organizationId: text("organization_id")
		.primaryKey()
		.notNull()
		.references(() => organization.id, { onDelete: "cascade" }),
	scannedUntil: timestamp("scanned_until", { withTimezone: true }).notNull(),
	/** The UTC day the daily measures (visibility drop, prompts won or lost) were last taken. */
	dailyDoneFor: text("daily_done_for"),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();

/** Whether the brand was named on a prompt over the last seven days, so a change can be announced once. */
export const webhookPromptStates = pgTable(
	"webhook_prompt_states",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		promptId: uuid("prompt_id")
			.notNull()
			.references(() => prompts.id, { onDelete: "cascade" }),
		mentioned: boolean("mentioned").notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [primaryKey({ name: "webhook_prompt_states_pk", columns: [table.brandId, table.promptId] })],
).enableRLS();
