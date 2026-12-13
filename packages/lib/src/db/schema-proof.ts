/** Tables of the "proof" feature. Kept apart from schema.ts so features can be built side by side. */

import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { brands } from "./schema";

/** One run of the integration bench (operator command, daily task or admin page), with every probe's result. */
export const integrationCheckRuns = pgTable(
	"integration_check_runs",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		/** cli | worker | admin */
		source: text("source").notNull(),
		startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
		finishedAt: timestamp("finished_at", { withTimezone: true }).notNull(),
		/** Counts per status: ok, warn, ko, not-configured. */
		summary: jsonb("summary").$type<Record<string, number>>().notNull(),
		/** CheckResult[], messages already stripped of secrets. */
		results: jsonb("results").$type<unknown[]>().notNull(),
		/** When the operator was e-mailed about a regression this run found. */
		alertedAt: timestamp("alerted_at", { withTimezone: true }),
	},
	(table) => [index("integration_check_runs_started_idx").on(table.startedAt)],
).enableRLS();

export type CaseStudyNaming = "named" | "anonymized";

/**
 * A brand's consent to a public case study, given by one of its administrators. Withdrawing it takes every
 * published study of the brand offline at once.
 */
export const caseStudyConsents = pgTable(
	"case_study_consents",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		naming: text("naming").$type<CaseStudyNaming>().notNull(),
		/** How an anonymized study names the brand, e.g. "Une banque d’Afrique de l’Ouest". */
		anonymizedLabel: text("anonymized_label"),
		/** The exact wording the administrator agreed to. */
		consentText: text("consent_text").notNull(),
		grantedBy: text("granted_by").notNull(),
		grantedByEmail: text("granted_by_email").notNull(),
		grantedAt: timestamp("granted_at", { withTimezone: true }).defaultNow().notNull(),
		withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
		withdrawnBy: text("withdrawn_by"),
	},
	(table) => [uniqueIndex("case_study_consents_brand_idx").on(table.brandId)],
).enableRLS();

export type CaseStudyStatus = "draft" | "published" | "unpublished";

export const caseStudies = pgTable(
	"case_studies",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** Public address; ends with a random part so unpublished studies cannot be guessed. */
		slug: text("slug").notNull(),
		status: text("status").$type<CaseStudyStatus>().notNull().default("draft"),
		/** The naming the consent allowed when the study was generated. */
		naming: text("naming").$type<CaseStudyNaming>().notNull(),
		displayName: text("display_name").notNull(),
		/** Figures frozen at generation (CaseStudyData), each with its source and period. */
		data: jsonb("data").$type<unknown>().notNull(),
		generatedBy: text("generated_by").notNull(),
		generatedAt: timestamp("generated_at", { withTimezone: true }).defaultNow().notNull(),
		publishedAt: timestamp("published_at", { withTimezone: true }),
		publishedBy: text("published_by"),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("case_studies_slug_idx").on(table.slug),
		index("case_studies_brand_idx").on(table.brandId, table.generatedAt),
	],
).enableRLS();

/**
 * A public AI-visibility barometer for one sector and country: public questions and the brands to look for,
 * set by the operator. Never built from customers' private data.
 */
export const barometerPanels = pgTable(
	"barometer_panels",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		slug: text("slug").notNull(),
		sectorFr: text("sector_fr").notNull(),
		sectorEn: text("sector_en").notNull(),
		/** ISO 3166 country and language the answers are read in. */
		country: text("country").notNull(),
		language: text("language").notNull(),
		prompts: text("prompts").array().notNull(),
		/** Brands looked for in answers: a name and its variants. */
		brands: jsonb("brands").$type<Array<{ name: string; aliases: string[] }>>().notNull(),
		enabled: boolean("enabled").notNull().default(true),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [uniqueIndex("barometer_panels_slug_idx").on(table.slug)],
).enableRLS();

/** One answer read for a barometer, kept so every published figure can be traced back to its answers. */
export const barometerAnswers = pgTable(
	"barometer_answers",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		panelId: uuid("panel_id")
			.notNull()
			.references(() => barometerPanels.id, { onDelete: "cascade" }),
		/** YYYY-MM */
		month: text("month").notNull(),
		model: text("model").notNull(),
		provider: text("provider").notNull(),
		prompt: text("prompt").notNull(),
		text: text("text"),
		mentioned: text("mentioned").array().notNull(),
		/** How the country was honored: native | instruction | none. */
		localization: text("localization"),
		error: text("error"),
		/** Paid calls spent on this answer: a failed read is asked again on a later day, in the same row. */
		attempts: integer("attempts").notNull().default(1),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		index("barometer_answers_panel_month_idx").on(table.panelId, table.month),
		uniqueIndex("barometer_answers_read_idx").on(table.panelId, table.month, table.provider, table.model, table.prompt),
	],
).enableRLS();

/** A month's published figures for a panel (BarometerSnapshot). */
export const barometerSnapshots = pgTable(
	"barometer_snapshots",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		panelId: uuid("panel_id")
			.notNull()
			.references(() => barometerPanels.id, { onDelete: "cascade" }),
		month: text("month").notNull(),
		data: jsonb("data").$type<unknown>().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [uniqueIndex("barometer_snapshots_panel_month_idx").on(table.panelId, table.month)],
).enableRLS();
