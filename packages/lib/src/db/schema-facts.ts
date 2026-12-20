/**
 * Brand accuracy ("Exactitude"): the facts a customer vouches for, what AI
 * answers claim about them, and the recurring wrong claims followed as errors.
 */

import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { brands, promptRuns } from "./schema";

/** One reference fact of a brand, as the customer validated it. */
export const brandFacts = pgTable(
	"brand_facts",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** One of FACT_CATEGORIES (legal-name, founded, headquarters, phone, price, custom…). */
		category: text("category").notNull(),
		/** What the fact is about, e.g. "Prix de l'offre Pro"; the key of a free fact. */
		label: text("label").notNull(),
		value: text("value").notNull(),
		/** A URL or a note backing the value. */
		evidence: text("evidence").notNull().default(""),
		/** high | medium | low: how much a wrong answer on it hurts. */
		importance: text("importance").notNull().default("medium"),
		position: integer("position").notNull().default(0),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [index("brand_facts_brand_idx").on(table.brandId, table.position)],
).enableRLS();

export interface CheckedClaim {
	excerpt: string;
	/** The brand fact it is about; null when the answer states something no fact covers. */
	factId: string | null;
	factLabel: string;
	verdict: "supported" | "contradicted" | "unverifiable";
	stated: string;
	expected: string;
}

/** The one verification of one answer: never repeated, whatever the outcome. */
export const factChecks = pgTable(
	"fact_checks",
	{
		runId: uuid("run_id")
			.primaryKey()
			.references(() => promptRuns.id, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		model: text("model").notNull(),
		/** When the answer was given. */
		runAt: timestamp("run_at", { withTimezone: true }).notNull(),
		checkedAt: timestamp("checked_at", { withTimezone: true }).defaultNow().notNull(),
		supported: integer("supported").notNull().default(0),
		contradicted: integer("contradicted").notNull().default(0),
		unverifiable: integer("unverifiable").notNull().default(0),
		claims: jsonb("claims").$type<CheckedClaim[]>().notNull().default([]),
		/** The model that did the checking. */
		checker: text("checker").notNull().default(""),
	},
	(table) => [
		index("fact_checks_brand_checked_idx").on(table.brandId, table.checkedAt),
		index("fact_checks_brand_run_idx").on(table.brandId, table.runAt),
	],
).enableRLS();

/** Checks granted per brand and UTC day, taken under a lock before any is made, so parallel jobs share one budget. */
export const factCheckBudget = pgTable(
	"fact_check_budget",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** "YYYY-MM-DD" (UTC). */
		day: text("day").notNull(),
		reserved: integer("reserved").notNull().default(0),
	},
	(table) => [primaryKey({ columns: [table.brandId, table.day] })],
).enableRLS();

/** A wrong claim, grouped across every answer that repeats it. */
export const accuracyErrors = pgTable(
	"accuracy_errors",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** The fact and the wrong value, normalized: the same error from two answers shares it. */
		fingerprint: text("fingerprint").notNull(),
		factId: uuid("fact_id").references(() => brandFacts.id, { onDelete: "set null" }),
		factLabel: text("fact_label").notNull(),
		category: text("category").notNull(),
		importance: text("importance").notNull().default("medium"),
		expected: text("expected").notNull(),
		stated: text("stated").notNull(),
		/** new | fixing | fixed | ignored | false_positive */
		status: text("status").notNull().default("new"),
		firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull(),
		lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
		occurrences: integer("occurrences").notNull().default(0),
		models: text("models").array().notNull().default([]),
		/** Where it was seen, as "promptId|model": only answers to these questions from these models count as clean. */
		seenIn: text("seen_in").array().notNull().default([]),
		/** Days with checked answers where it was seen and no repeat since `lastSeenAt`. */
		cleanDays: integer("clean_days").notNull().default(0),
		/** The last day counted in `cleanDays`, "YYYY-MM-DD" (UTC). */
		lastCleanDay: text("last_clean_day"),
		statusChangedAt: timestamp("status_changed_at", { withTimezone: true }).defaultNow().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("accuracy_errors_brand_fingerprint_idx").on(table.brandId, table.fingerprint),
		index("accuracy_errors_brand_status_idx").on(table.brandId, table.status, table.lastSeenAt),
		index("accuracy_errors_brand_first_seen_idx").on(table.brandId, sql`${table.firstSeenAt} DESC`),
	],
).enableRLS();

/** Each answer an error appeared in, with its words and the pages it cited. */
export const accuracyErrorOccurrences = pgTable(
	"accuracy_error_occurrences",
	{
		errorId: uuid("error_id")
			.notNull()
			.references(() => accuracyErrors.id, { onDelete: "cascade" }),
		runId: uuid("run_id")
			.notNull()
			.references(() => promptRuns.id, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		model: text("model").notNull(),
		excerpt: text("excerpt").notNull(),
		/** URLs the answer cited. */
		sources: text("sources").array().notNull().default([]),
		seenAt: timestamp("seen_at", { withTimezone: true }).notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.errorId, table.runId] }),
		index("accuracy_error_occurrences_error_idx").on(table.errorId, table.seenAt),
		// Deleting a run cascades here by run_id.
		index("accuracy_error_occurrences_run_idx").on(table.runId),
	],
).enableRLS();

export type BrandFact = typeof brandFacts.$inferSelect;
export type FactCheck = typeof factChecks.$inferSelect;
export type AccuracyError = typeof accuracyErrors.$inferSelect;
export type AccuracyErrorOccurrence = typeof accuracyErrorOccurrences.$inferSelect;
