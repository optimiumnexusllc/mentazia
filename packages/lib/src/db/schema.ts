import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	bigint,
	boolean,
	check,
	doublePrecision,
	index,
	integer,
	json,
	jsonb,
	numeric,
	pgEnum,
	pgTable,
	primaryKey,
	smallint,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import type { RunMentionAssessments } from "../mentions";
import { organization, user } from "./schema-auth";

// Re-exported so `import * as schema` sees the auth tables. That file is
// generated: run `pnpm run generate:auth-schema` to refresh it.
export * from "./schema-auth";

export const reportStatusEnum = pgEnum("report_status", ["pending", "processing", "completed", "failed"]);

export const brands = pgTable(
	"brands",
	{
		id: text("id").primaryKey().notNull(),
		name: text("name").notNull(),
		slug: text("slug"),
		website: text("website").notNull(),
		additionalDomains: text("additional_domains").array().notNull().default([]),
		aliases: text("aliases").array().notNull().default([]),
		enabled: boolean("enabled").default(true).notNull(),
		onboarded: boolean("onboarded").default(false).notNull(),
		delayOverrideHours: integer("delay_override_hours"),
		enabledModels: text("enabled_models").array(),
		/** ISO country AI answers are read from; null until chosen, then `resolveAiLocale` deduces it. */
		aiCountry: text("ai_country"),
		/** "fr" or "en"; null means the market's language. */
		aiLanguage: text("ai_language"),
		/**
		 * Analysis name -> the stamp this brand's run history was last reprocessed to.
		 * Null for brands that predate stamping until the worker adopts today's stamps.
		 */
		analysisVersions: jsonb("analysis_versions").$type<Record<string, string>>().default({}),
		// The tenancy scope. Brand and organization ids are independent, so billing
		// and entitlement joins must use this key.
		organizationId: text("organization_id")
			.references(() => organization.id)
			.notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		// Also serves lookups by organization alone, so no separate index on it.
		// Postgres treats nulls as distinct here, which is what lets every
		// un-slugged brand in an organization coexist. NULLS NOT DISTINCT would
		// allow only one.
		organizationSlugIdx: uniqueIndex("brands_organization_id_slug_idx").on(table.organizationId, table.slug),
	}),
).enableRLS();

export const prompts = pgTable(
	"prompts",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.references(() => brands.id)
			.notNull(),
		value: text("value").notNull(),
		enabled: boolean("enabled").default(true).notNull(),
		/** Tracked grounded, one org premium slot per entry. */
		premiumModels: text("premium_models").array().notNull().default([]),
		tags: text("tags").array().notNull().default([]),
		systemTags: text("system_tags").array().notNull().default([]),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		brandIdEnabledIdx: index("prompts_brand_id_enabled_idx").on(table.brandId, table.enabled),
	}),
).enableRLS();

export const competitors = pgTable(
	"competitors",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.references(() => brands.id)
			.notNull(),
		name: text("name").notNull(),
		domains: text("domains").array().notNull().default([]),
		aliases: text("aliases").array().notNull().default([]),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [index("competitors_brand_id_idx").on(table.brandId)],
).enableRLS();

/**
 * Append-only: what was asked and what the provider returned, never rewritten (a
 * trigger rejects updates). Everything derived from it lives in `run_extractions`,
 * `run_mentions` and `citations`, which can be thrown away and re-derived.
 */
export const promptRuns = pgTable(
	"prompt_runs",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		promptId: uuid("prompt_id")
			.references(() => prompts.id)
			.notNull(),
		brandId: text("brand_id")
			.references(() => brands.id)
			.notNull(),
		model: text("model").notNull(),
		provider: text("provider"),
		version: text("version").notNull(),
		webSearchEnabled: boolean("web_search_enabled").notNull(),
		rawOutput: json("raw_output").notNull(),
		/**
		 * The searches the provider reported running. Kept with the raw response
		 * because nothing can re-derive it from `raw_output` yet.
		 */
		webQueries: text("web_queries").array().notNull().default([]),
		/** The market the brand asked for when this run was read; null for runs read before markets existed. */
		aiCountry: text("ai_country"),
		aiLanguage: text("ai_language"),
		/**
		 * How the provider honored that market: "native" (its own country setting),
		 * "instruction" (a neutral note on the user's location) or "none" (read unlocalized).
		 */
		aiLocalization: text("ai_localization"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		promptIdCreatedAtIdx: index("prompt_runs_prompt_id_created_at_idx").on(table.promptId, table.createdAt),
		brandIdCreatedAtIdx: index("prompt_runs_brand_id_created_at_idx").on(table.brandId, table.createdAt),
		// Migration 0003 built it with INCLUDE (brand_id), which Drizzle can't express;
		// declared here so push and generate know it exists.
		adminIdx: index("idx_prompt_runs_admin").on(table.createdAt),
	}),
).enableRLS();

/**
 * What a run's answer says, derived from `raw_output` and replaced wholesale when
 * the extractor changes (with the run's `citations`). One row per run.
 */
export const runExtractions = pgTable("run_extractions", {
	runId: uuid("run_id")
		.primaryKey()
		.references(() => promptRuns.id, { onDelete: "cascade" }),
	/** Null when the answer had no text, or the run predates stored text. */
	textContent: text("text_content"),
	/** The `extraction` stamp it was derived with; null for runs that predate stamping. */
	stamp: text("stamp"),
}).enableRLS();

/** Which tracked brands a run's answer mentions, under the brand config in `stamp`. One row per run. */
export const runMentions = pgTable("run_mentions", {
	runId: uuid("run_id")
		.primaryKey()
		.references(() => promptRuns.id, { onDelete: "cascade" }),
	brandMentioned: boolean("brand_mentioned").notNull(),
	competitorsMentioned: text("competitors_mentioned").array().notNull().default([]),
	/** The mention judge's assessments behind the columns above; null for mentions matched by name, before the judge. */
	assessments: jsonb("assessments").$type<RunMentionAssessments>(),
	/** The `mentions` stamp it was derived with; null for runs that predate stamping. */
	stamp: text("stamp"),
}).enableRLS();

export const citations = pgTable(
	"citations",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		promptRunId: uuid("prompt_run_id")
			.references(() => promptRuns.id)
			.notNull(),
		promptId: uuid("prompt_id")
			.references(() => prompts.id)
			.notNull(),
		brandId: text("brand_id")
			.references(() => brands.id)
			.notNull(),
		model: text("model").notNull(),
		url: text("url").notNull(),
		domain: text("domain").notNull(),
		title: text("title"),
		citationIndex: smallint("citation_index").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
		/** The normalized page this URL is; null only until a backfill resolves citations stored before pages were. */
		pageId: bigint("page_id", { mode: "number" }).references((): AnyPgColumn => citedPages.id),
	},
	(table) => ({
		promptCreatedIdx: index("citations_prompt_id_created_at_idx").on(table.promptId, table.createdAt),
		// Replay, run detail and rollup rebuilds all reach a run's citations by its id.
		runIdx: index("citations_prompt_run_id_idx").on(table.promptRunId),
	}),
).enableRLS();

export const reports = pgTable(
	"reports",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandName: text("brand_name").notNull(),
		// Other names the brand goes by; any of them counts as a brand mention.
		brandAliases: text("brand_aliases").array().notNull().default([]),
		brandWebsite: text("brand_website").notNull(),
		status: reportStatusEnum().notNull().default("pending"),
		progress: integer("progress").notNull().default(0),
		rawOutput: json("raw_output"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		createdAtIdx: index("reports_created_at_idx").on(table.createdAt),
	}),
).enableRLS();

// Every generation is kept; the page reads the latest row and regenerates only
// when it's stale.
export const brandOpportunities = pgTable(
	"brand_opportunities",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.references(() => brands.id)
			.notNull(),
		/** The full enriched opportunities report the page renders (OpportunitiesReport JSON). */
		report: json("report").notNull(),
		/** Model/provider that generated it, when known. */
		model: text("model"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		brandCreatedIdx: index("brand_opportunities_brand_id_created_at_idx").on(table.brandId, table.createdAt),
	}),
).enableRLS();

export type BrandOpportunity = typeof brandOpportunities.$inferSelect;
export type NewBrandOpportunity = typeof brandOpportunities.$inferInsert;

export type Brand = typeof brands.$inferSelect;
export type NewBrand = typeof brands.$inferInsert;

export type Prompt = typeof prompts.$inferSelect;
export type NewPrompt = typeof prompts.$inferInsert;

export type Competitor = typeof competitors.$inferSelect;
export type NewCompetitor = typeof competitors.$inferInsert;

export type PromptRun = typeof promptRuns.$inferSelect;
export type NewPromptRun = typeof promptRuns.$inferInsert;

export type BrandWithPrompts = Brand & {
	prompts: Prompt[];
	competitors: Competitor[];
};

export type CitationRecord = typeof citations.$inferSelect;
export type NewCitationRecord = typeof citations.$inferInsert;

export type Report = typeof reports.$inferSelect;
export type NewReport = typeof reports.$inferInsert;

export const SYSTEM_TAGS = {
	BRANDED: "branded",
	UNBRANDED: "unbranded",
} as const;

export type SystemTag = (typeof SYSTEM_TAGS)[keyof typeof SYSTEM_TAGS];

/**
 * Cloud billing state Elmo owns, beside the better-auth-managed `subscription`
 * table. An org without a row has no overrides and no add-on; unused outside cloud.
 */
export const organizationSettings = pgTable("organization_settings", {
	organizationId: text("organization_id")
		.primaryKey()
		.notNull()
		.references(() => organization.id),
	/** Sparse custom-plan overrides, shaped by `entitlementOverridesSchema`. */
	entitlementOverrides: jsonb("entitlement_overrides"),
	/** Extra premium slots, synced from Stripe subscription items by the billing webhook. */
	premiumAddonQuantity: integer("premium_addon_quantity").notNull().default(0),
	createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();

export type OrganizationSettings = typeof organizationSettings.$inferSelect;

/** One row per provider call, in every mode. Costs are estimates (src/usage/cost.ts), not ground truth. */
export const usageEvents = pgTable(
	"usage_events",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		organizationId: text("organization_id").notNull(),
		brandId: text("brand_id").notNull(),
		promptId: uuid("prompt_id"),
		eventType: text("event_type").notNull(),
		provider: text("provider"),
		model: text("model"),
		webSearchEnabled: boolean("web_search_enabled").notNull().default(false),
		units: integer("units").notNull().default(1),
		estimatedCostUsd: numeric("estimated_cost_usd", { precision: 12, scale: 6 }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		orgCreatedIdx: index("usage_events_org_created_idx").on(table.organizationId, table.createdAt),
	}),
).enableRLS();

export type UsageEvent = typeof usageEvents.$inferSelect;

// Encrypted overrides for credential environment variables, keyed by the env-var
// name they stand in for. Separate table, strictest access.
export const secrets = pgTable("secrets", {
	name: text("name").primaryKey().notNull(),
	encryptedValue: text("encrypted_value").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();

/**
 * A function so each table gets its own column builders. `provider` is '' rather
 * than null because null key parts never compare equal, which would let a bucket
 * rebuild insert duplicates. Deleting a prompt cascades here, so no read has to
 * guard against rows that outlived theirs.
 */
const rollupKeyColumns = () => ({
	brandId: text("brand_id").notNull(),
	bucket: timestamp("bucket", { withTimezone: true }).notNull(),
	promptId: uuid("prompt_id")
		.notNull()
		.references(() => prompts.id, { onDelete: "cascade" }),
	model: text("model").notNull(),
	provider: text("provider").notNull().default(""),
	webSearchEnabled: boolean("web_search_enabled").notNull(),
});

export const rollupPromptRuns = pgTable(
	"rollup_prompt_runs",
	{
		...rollupKeyColumns(),
		runs: integer("runs").notNull(),
		brandMentionedRuns: integer("brand_mentioned_runs").notNull(),
		/** Runs mentioning at least one competitor. */
		competitorRuns: integer("competitor_runs").notNull(),
		/** Total competitor mentions across the bucket's runs. */
		competitorMentions: integer("competitor_mentions").notNull(),
		/** Runs mentioning neither the brand nor any competitor. */
		noMentionRuns: integer("no_mention_runs").notNull(),
		/**
		 * Runs mentioning the brand, by the judge's sentiment toward it.
		 * No default on these: a worker still on the previous release fails its rebuild, keeping the range marked
		 * for the new one, rather than writing zeros over it.
		 */
		positiveRuns: integer("positive_runs").notNull(),
		neutralRuns: integer("neutral_runs").notNull(),
		negativeRuns: integer("negative_runs").notNull(),
		mixedRuns: integer("mixed_runs").notNull(),
		/** The brand's position summed over the runs that rank it; divide by `positionedRuns` for the average. */
		positionSum: integer("position_sum").notNull(),
		positionedRuns: integer("positioned_runs").notNull(),
		/** Runs with at least one genuine fan-out query (see `isFanoutQuery`). */
		fanoutRuns: integer("fanout_runs").notNull(),
		/** Distinct genuine fan-out queries summed over runs. */
		fanoutQueries: integer("fanout_queries").notNull(),
		firstRunAt: timestamp("first_run_at", { withTimezone: true }).notNull(),
		lastRunAt: timestamp("last_run_at", { withTimezone: true }).notNull(),
	},
	(table) => [
		primaryKey({
			name: "rollup_prompt_runs_pk",
			columns: [table.brandId, table.bucket, table.promptId, table.model, table.provider, table.webSearchEnabled],
		}),
		index("rollup_prompt_runs_prompt_id_bucket_idx").on(table.promptId, table.bucket),
	],
).enableRLS();

export const rollupCompetitorMentions = pgTable(
	"rollup_competitor_mentions",
	{
		...rollupKeyColumns(),
		/** Keyed by name, not competitor id: a bulk competitor save reinserts rows with new ids. */
		competitorName: text("competitor_name").notNull(),
		runs: integer("runs").notNull(),
		/** The same sentiment and position measures as `rollup_prompt_runs` has for the brand. */
		positiveRuns: integer("positive_runs").notNull(),
		neutralRuns: integer("neutral_runs").notNull(),
		negativeRuns: integer("negative_runs").notNull(),
		mixedRuns: integer("mixed_runs").notNull(),
		positionSum: integer("position_sum").notNull(),
		positionedRuns: integer("positioned_runs").notNull(),
	},
	(table) => [
		primaryKey({
			name: "rollup_competitor_mentions_pk",
			columns: [
				table.brandId,
				table.bucket,
				table.promptId,
				table.model,
				table.provider,
				table.webSearchEnabled,
				table.competitorName,
			],
		}),
		index("rollup_competitor_mentions_prompt_id_bucket_idx").on(table.promptId, table.bucket),
	],
).enableRLS();

/**
 * Shared by every tenant, so classification here is the tenant-independent half;
 * brand and competitor domains are applied at read time.
 */
export const citedPages = pgTable("cited_pages", {
	id: bigint("id", { mode: "number" }).generatedAlwaysAsIdentity().primaryKey().notNull(),
	url: text("url").notNull().unique(),
	domain: text("domain").notNull(),
	/** Most recently seen non-null title. */
	title: text("title"),
	pageType: text("page_type").notNull(),
	staticCategory: text("static_category").notNull(),
	classifierVersion: integer("classifier_version").notNull(),
	firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull(),
	lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
}).enableRLS();

export const rollupCitationUrls = pgTable(
	"rollup_citation_urls",
	{
		...rollupKeyColumns(),
		pageId: bigint("page_id", { mode: "number" })
			.notNull()
			.references(() => citedPages.id),
		/** Denormalized from cited_pages so domain reads need no join. */
		domain: text("domain").notNull(),
		citations: integer("citations").notNull(),
		/** Over `citations`, so the mean position can be re-aggregated across buckets. */
		positionSum: integer("position_sum").notNull(),
	},
	(table) => [
		primaryKey({
			name: "rollup_citation_urls_pk",
			columns: [
				table.brandId,
				table.bucket,
				table.promptId,
				table.model,
				table.provider,
				table.webSearchEnabled,
				table.pageId,
			],
		}),
		index("rollup_citation_urls_prompt_id_bucket_idx").on(table.promptId, table.bucket),
	],
).enableRLS();

/**
 * Copied from `cited_pages` so a brand's reads find its pages together. A page's
 * change reaches a brand when it next cites it; reclassification updates every copy.
 */
export const rollupCitationPages = pgTable(
	"rollup_citation_pages",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		pageId: bigint("page_id", { mode: "number" }).notNull(),
		url: text("url").notNull(),
		domain: text("domain").notNull(),
		title: text("title"),
		pageType: text("page_type").notNull(),
		staticCategory: text("static_category").notNull(),
	},
	(table) => [
		primaryKey({ name: "rollup_citation_pages_pk", columns: [table.brandId, table.pageId] }),
		index("rollup_citation_pages_page_id_idx").on(table.pageId),
	],
).enableRLS();

/** Genuine fan-out queries, each counted once per run that searched it. */
export const rollupWebQueries = pgTable(
	"rollup_web_queries",
	{
		...rollupKeyColumns(),
		/** Normalized; see `normalizedWebQuery`. */
		query: text("query").notNull(),
		runs: integer("runs").notNull(),
		brandMentionedRuns: integer("brand_mentioned_runs").notNull(),
	},
	(table) => [
		primaryKey({
			name: "rollup_web_queries_pk",
			columns: [
				table.brandId,
				table.bucket,
				table.promptId,
				table.model,
				table.provider,
				table.webSearchEnabled,
				table.query,
			],
		}),
		index("rollup_web_queries_prompt_id_bucket_idx").on(table.promptId, table.bucket),
	],
).enableRLS();

/**
 * For each sentiment, the run that best shows it: the one the judge is most
 * confident about, with a passage and answer text to quote from.
 */
export const rollupSentimentQuotes = pgTable(
	"rollup_sentiment_quotes",
	{
		...rollupKeyColumns(),
		sentiment: text("sentiment").notNull(),
		runId: uuid("run_id").notNull(),
		confidence: doublePrecision("confidence").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
	},
	(table) => [
		primaryKey({
			name: "rollup_sentiment_quotes_pk",
			columns: [
				table.brandId,
				table.bucket,
				table.promptId,
				table.model,
				table.provider,
				table.webSearchEnabled,
				table.sentiment,
			],
		}),
		index("rollup_sentiment_quotes_prompt_id_bucket_idx").on(table.promptId, table.bucket),
	],
).enableRLS();

/**
 * Invalidation outbox. Whoever changes raw data or interpretation marks the
 * affected buckets in the same transaction; the refresh job deletes marks in
 * the transaction that rebuilds them, so a rebuild that fails leaves its marks
 * behind and a write that lands mid-rebuild leaves a fresh one.
 */
export const rollupDirty = pgTable(
	"rollup_dirty",
	{
		brandId: text("brand_id").notNull(),
		bucket: timestamp("bucket", { withTimezone: true }).notNull(),
		firstMarkedAt: timestamp("first_marked_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		primaryKey({ name: "rollup_dirty_pk", columns: [table.brandId, table.bucket] }),
		index("rollup_dirty_bucket_idx").on(table.bucket),
	],
).enableRLS();

/**
 * Single row recording which `ROLLUP_VERSION` the stored rollups were built
 * with. The worker compares it on startup and marks everything for a rebuild
 * when the code has moved on.
 */
export const pipelineState = pgTable(
	"pipeline_state",
	{
		id: smallint("id").primaryKey().default(1),
		rollupVersion: integer("rollup_version").notNull().default(0),
	},
	() => [check("pipeline_state_singleton", sql`id = 1`)],
).enableRLS();

export type CitedPage = typeof citedPages.$inferSelect;

export type PipelineState = typeof pipelineState.$inferSelect;

/**
 * Data migrations that need application code, so they run in the worker rather
 * than as SQL migrations: one row per migration, with where it has got to so a
 * restart resumes it, and when it finished so later starts skip it.
 */
export const backgroundMigrations = pgTable("background_migrations", {
	name: text("name").primaryKey(),
	startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	finishedAt: timestamp("finished_at", { withTimezone: true }),
	/** The migration's own resume position. */
	progress: jsonb("progress"),
	rowsDone: bigint("rows_done", { mode: "number" }).notNull().default(0),
	lastError: text("last_error"),
}).enableRLS();

export type BackgroundMigration = typeof backgroundMigrations.$inferSelect;

/** People who ran the free public site audit: the marketing site's lead list. */
export const auditLeads = pgTable(
	"audit_leads",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		/** "audit" (the technical site audit) or "ai-check" (the live "do AI assistants recommend you?" test). */
		kind: text("kind").notNull().default("audit"),
		email: text("email").notNull(),
		url: text("url").notNull(),
		score: integer("score").notNull(),
		grade: text("grade").notNull(),
		locale: text("locale").notNull(),
		/** The full SiteAuditResult, so a lead can be followed up with exactly what they saw. */
		result: json("result").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		createdIdx: index("audit_leads_created_at_idx").on(table.createdAt),
		emailIdx: index("audit_leads_email_idx").on(table.email),
	}),
);

/** Per-user e-mail settings. A user without a row gets the defaults (weekly digest on, French). */
export const notificationPreferences = pgTable("notification_preferences", {
	userId: text("user_id")
		.primaryKey()
		.notNull()
		.references(() => user.id, { onDelete: "cascade" }),
	weeklyDigest: boolean("weekly_digest").notNull().default(true),
	/** The interface language last chosen, so e-mails sent from the worker match it. */
	locale: text("locale").notNull().default("fr"),
	/** Guards against a second digest when the weekly job is retried or re-run. */
	lastDigestAt: timestamp("last_digest_at", { withTimezone: true }),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();

export type NotificationPreferences = typeof notificationPreferences.$inferSelect;

/** An agency's own identity, printed on client reports in place of Mentazia's. */
export const organizationBranding = pgTable("organization_branding", {
	organizationId: text("organization_id")
		.primaryKey()
		.notNull()
		.references(() => organization.id, { onDelete: "cascade" }),
	agencyName: text("agency_name").notNull().default(""),
	/** A PNG or JPEG data URL, capped in size by the server function that writes it. */
	logoDataUrl: text("logo_data_url"),
	/** #rrggbb */
	color: text("color").notNull().default("#4338ca"),
	website: text("website").notNull().default(""),
	contactEmail: text("contact_email").notNull().default(""),
	footerNote: text("footer_note").notNull().default(""),
	hidePoweredBy: boolean("hide_powered_by").notNull().default(false),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();

export type OrganizationBranding = typeof organizationBranding.$inferSelect;

/**
 * The public "Score GEO" badge a brand can embed on its site. Off until a member
 * turns it on; the token, not the brand id, appears in the public URL.
 */
export const brandBadges = pgTable(
	"brand_badges",
	{
		brandId: text("brand_id")
			.primaryKey()
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		token: text("token").notNull(),
		enabled: boolean("enabled").notNull().default(false),
		/** The cached score, refreshed at most daily so a public hit never runs an audit inline. */
		score: integer("score"),
		grade: text("grade"),
		auditScore: integer("audit_score"),
		/** Brand mentions over the last 30 days, in percent; null without enough runs. */
		visibilityPct: integer("visibility_pct"),
		/** Visits to the verification page that came from the printed QR code. */
		qrScans: integer("qr_scans").notNull().default(0),
		computedAt: timestamp("computed_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		tokenIdx: uniqueIndex("brand_badges_token_idx").on(table.token),
	}),
).enableRLS();

export type BrandBadge = typeof brandBadges.$inferSelect;

/**
 * Platform-wide maintenance mode, a single row ("global") edited from /admin/maintenance.
 * Active when switched on by hand, or during the scheduled window [startsAt, endsAt).
 */
export const siteMaintenance = pgTable("site_maintenance", {
	id: text("id").primaryKey().notNull().default("global"),
	enabled: boolean("enabled").notNull().default(false),
	/** "app": the application only, the public site stays up. "all": every page. */
	scope: text("scope").notNull().default("app"),
	messageFr: text("message_fr").notNull().default(""),
	messageEn: text("message_en").notNull().default(""),
	startsAt: timestamp("starts_at", { withTimezone: true }),
	endsAt: timestamp("ends_at", { withTimezone: true }),
	updatedBy: text("updated_by").notNull().default(""),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();

export type SiteMaintenance = typeof siteMaintenance.$inferSelect;

/**
 * GEO services ("Accompagnement GEO"): done-for-you work sold on top of the
 * subscription. A request is a mission, from a quote asked on the public site
 * (no organization yet) or from a customer's brand in the app.
 */
export const geoServiceRequests = pgTable(
	"geo_service_requests",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		/** Set when asked from the app; null for a quote asked on the public site. */
		organizationId: text("organization_id").references(() => organization.id, { onDelete: "cascade" }),
		brandId: text("brand_id").references(() => brands.id, { onDelete: "set null" }),
		source: text("source").notNull().default("app"),
		/** Offer id from the services catalog: "essential", "growth" or "enterprise". */
		offer: text("offer").notNull(),
		/** new → proposal → active ⇄ paused → completed, or declined. */
		status: text("status").notNull().default("new"),
		contactName: text("contact_name").notNull().default(""),
		contactEmail: text("contact_email").notNull(),
		contactPhone: text("contact_phone").notNull().default(""),
		company: text("company").notNull().default(""),
		website: text("website").notNull().default(""),
		country: text("country").notNull().default(""),
		/** Deliverable kinds the customer is interested in. */
		interests: jsonb("interests").$type<string[]>().notNull().default([]),
		message: text("message").notNull().default(""),
		locale: text("locale").notNull().default("fr"),
		/** The monthly price agreed, in the currency's own unit (FCFA have no cents). */
		quoteAmount: integer("quote_amount"),
		quoteCurrency: text("quote_currency"),
		/** Team only: never sent to the customer. */
		internalNotes: text("internal_notes").notNull().default(""),
		createdBy: text("created_by"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		orgIdx: index("geo_service_requests_org_idx").on(table.organizationId),
		statusIdx: index("geo_service_requests_status_idx").on(table.status, table.createdAt),
	}),
).enableRLS();

export const geoServiceDeliverables = pgTable(
	"geo_service_deliverables",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		requestId: uuid("request_id")
			.notNull()
			.references(() => geoServiceRequests.id, { onDelete: "cascade" }),
		/** page, page-update, press, listing, review, correction, social, technical. */
		kind: text("kind").notNull(),
		title: text("title").notNull(),
		/** Where it goes: a cited site's domain, a URL, or the question it answers. */
		target: text("target").notNull().default(""),
		brief: text("brief").notNull().default(""),
		/** The text submitted to the customer for approval. */
		draft: text("draft").notNull().default(""),
		publishedUrl: text("published_url").notNull().default(""),
		/** planned → in_progress → client_review → approved → published; changes_requested; cancelled. */
		status: text("status").notNull().default("planned"),
		/** "suggested" from the brand's data, or "manual". */
		origin: text("origin").notNull().default("manual"),
		dueAt: timestamp("due_at", { withTimezone: true }),
		approvedAt: timestamp("approved_at", { withTimezone: true }),
		approvedBy: text("approved_by"),
		publishedAt: timestamp("published_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		requestIdx: index("geo_service_deliverables_request_idx").on(table.requestId, table.createdAt),
	}),
).enableRLS();

/** The mission's history: comments from either side and every status change, never edited. */
export const geoServiceEvents = pgTable(
	"geo_service_events",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		requestId: uuid("request_id")
			.notNull()
			.references(() => geoServiceRequests.id, { onDelete: "cascade" }),
		deliverableId: uuid("deliverable_id").references(() => geoServiceDeliverables.id, { onDelete: "cascade" }),
		/** "client", "team" or "system". */
		side: text("side").notNull(),
		authorId: text("author_id"),
		authorName: text("author_name").notNull().default(""),
		/** "comment" or "status". */
		kind: text("kind").notNull(),
		body: text("body").notNull().default(""),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		requestIdx: index("geo_service_events_request_idx").on(table.requestId, table.createdAt),
	}),
).enableRLS();

export type GeoServiceRequest = typeof geoServiceRequests.$inferSelect;
export type GeoServiceDeliverable = typeof geoServiceDeliverables.$inferSelect;
export type GeoServiceEvent = typeof geoServiceEvents.$inferSelect;

/**
 * A brand's links to search engines: IndexNow, Google Search Console (through
 * Mentazia's service account) and Bing Webmaster Tools (through the customer's
 * API key, stored encrypted with the secret box).
 */
export const brandSearchSettings = pgTable("brand_search_settings", {
	brandId: text("brand_id")
		.primaryKey()
		.notNull()
		.references(() => brands.id, { onDelete: "cascade" }),
	indexnowKey: text("indexnow_key"),
	indexnowEnabled: boolean("indexnow_enabled").notNull().default(false),
	indexnowHost: text("indexnow_host"),
	indexnowVerifiedAt: timestamp("indexnow_verified_at", { withTimezone: true }),
	indexnowLastAt: timestamp("indexnow_last_at", { withTimezone: true }),
	indexnowLastOutcome: text("indexnow_last_outcome"),
	indexnowLastCount: integer("indexnow_last_count").notNull().default(0),
	/** The newest sitemap <lastmod> already sent: only pages changed after it are sent next time. */
	indexnowCursor: timestamp("indexnow_cursor", { withTimezone: true }),
	googleProperty: text("google_property"),
	googleStatus: text("google_status"),
	googleError: text("google_error"),
	googleCheckedAt: timestamp("google_checked_at", { withTimezone: true }),
	bingApiKey: text("bing_api_key"),
	bingSiteUrl: text("bing_site_url"),
	bingStatus: text("bing_status"),
	bingError: text("bing_error"),
	bingCheckedAt: timestamp("bing_checked_at", { withTimezone: true }),
	/** Where positions are measured: an ISO country code ("CI", "FR"), a language and a device. */
	rankCountry: text("rank_country"),
	rankLanguage: text("rank_language"),
	rankDevice: text("rank_device").notNull().default("mobile"),
	ranksCheckedAt: timestamp("ranks_checked_at", { withTimezone: true }),
	ranksError: text("ranks_error"),
	backlinksCheckedAt: timestamp("backlinks_checked_at", { withTimezone: true }),
	backlinksError: text("backlinks_error"),
	citedSourcesCheckedAt: timestamp("cited_sources_checked_at", { withTimezone: true }),
	coverageCheckedAt: timestamp("coverage_checked_at", { withTimezone: true }),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();

/** What Search Console or Bing reported for a brand at one sync, kept for trends. */
export const brandSearchSnapshots = pgTable(
	"brand_search_snapshots",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** "google" or "bing". */
		provider: text("provider").notNull(),
		data: jsonb("data").notNull(),
		fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		brandIdx: index("brand_search_snapshots_brand_idx").on(table.brandId, table.provider, table.fetchedAt),
	}),
).enableRLS();

export type BrandSearchSettings = typeof brandSearchSettings.$inferSelect;

/**
 * Every page of a brand's sitemap and what Google and Bing say about it. Pages that
 * drew impressions are known to be indexed; the others are inspected a batch a night,
 * within Google's quota of 2,000 inspections a day per site.
 */
export const brandPageIndex = pgTable(
	"brand_page_index",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		url: text("url").notNull(),
		lastmod: timestamp("lastmod", { withTimezone: true }),
		/** indexed | not-indexed | excluded | unknown; null until Google is asked. */
		googleState: text("google_state"),
		/** "traffic" (seen in Search Console results) or "inspection". */
		googleSource: text("google_source"),
		googleCoverage: text("google_coverage"),
		googleImpressions: integer("google_impressions").notNull().default(0),
		googleClicks: integer("google_clicks").notNull().default(0),
		googleLastCrawl: timestamp("google_last_crawl", { withTimezone: true }),
		googleCheckedAt: timestamp("google_checked_at", { withTimezone: true }),
		bingHttpStatus: integer("bing_http_status"),
		bingLastCrawl: timestamp("bing_last_crawl", { withTimezone: true }),
		bingCheckedAt: timestamp("bing_checked_at", { withTimezone: true }),
		firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		pk: primaryKey({ columns: [table.brandId, table.url] }),
		stateIdx: index("brand_page_index_state_idx").on(table.brandId, table.googleState),
	}),
).enableRLS();

/** The keywords whose positions a brand follows on Google and Bing. */
export const brandKeywords = pgTable(
	"brand_keywords",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		keyword: text("keyword").notNull(),
		/** manual | search-console | bing */
		source: text("source").notNull().default("manual"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		uniqueKeyword: uniqueIndex("brand_keywords_brand_keyword_idx").on(table.brandId, sql`lower(${table.keyword})`),
	}),
).enableRLS();

export interface KeywordCompetitorRank {
	name: string;
	position: number | null;
	url: string | null;
}

export interface KeywordAiOverview {
	cited: boolean;
	citedUrl: string | null;
	/** Competitor names the overview cites. */
	competitors: string[];
	sources: number;
}

/** One position check of one keyword on one engine. */
export const brandKeywordRanks = pgTable(
	"brand_keyword_ranks",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		keywordId: uuid("keyword_id")
			.notNull()
			.references(() => brandKeywords.id, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** google | bing */
		engine: text("engine").notNull(),
		/** Organic position, null when the brand is not in the results checked. */
		position: integer("position"),
		url: text("url"),
		competitors: jsonb("competitors").$type<KeywordCompetitorRank[]>().notNull().default([]),
		/** Null when the results page had no AI Overview. */
		aiOverview: jsonb("ai_overview").$type<KeywordAiOverview | null>(),
		checkedAt: timestamp("checked_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		keywordIdx: index("brand_keyword_ranks_keyword_idx").on(table.keywordId, table.engine, table.checkedAt),
		brandIdx: index("brand_keyword_ranks_brand_idx").on(table.brandId, table.checkedAt),
	}),
).enableRLS();
