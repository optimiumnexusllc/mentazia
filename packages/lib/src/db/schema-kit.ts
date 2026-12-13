/**
 * Tables of the GEO kit: concrete, ready-to-use assets generated for a brand
 * (structured data, FAQ, pages, llms.txt…), which the apply channel can put on
 * the brand's site. Shared contract between the kit and the apply features.
 */

import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { brands } from "./schema";

/** What an asset is; the shape of `payload` for each kind is in packages/lib/src/kit/contract.ts. */
export type KitAssetKind =
	| "jsonld"
	| "faq"
	| "page"
	| "page-update"
	| "meta"
	| "llms-txt"
	| "robots-rules"
	| "redirect"
	| "local-business"
	| "product-feed"
	| "file";

/** proposed → approved → applied, or dismissed / failed; reverted after an undo. */
export type KitAssetStatus = "proposed" | "approved" | "applied" | "dismissed" | "failed" | "reverted";

export const geoKitAssets = pgTable(
	"geo_kit_assets",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** The recommendation this asset carries out. */
		recommendationKey: text("recommendation_key").notNull(),
		kind: text("kind").$type<KitAssetKind>().notNull(),
		title: text("title").notNull(),
		/** Page URL the asset is for, or null when site-wide. */
		target: text("target"),
		payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
		status: text("status").$type<KitAssetStatus>().notNull().default("proposed"),
		/** wordpress | hosted | manual */
		appliedVia: text("applied_via"),
		appliedAt: timestamp("applied_at", { withTimezone: true }),
		/** What the apply channel needs to undo the change. */
		revertData: jsonb("revert_data").$type<Record<string, unknown> | null>(),
		error: text("error"),
		/** What the customer must check or complete before using the asset ("à compléter"), one per line. */
		notes: text("notes"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		brandIdx: index("geo_kit_assets_brand_idx").on(table.brandId, table.status),
	}),
).enableRLS();

/** done by the customer, or already in place on the site ("ok" is computed, never stored). */
export type KitItemStatus = "todo" | "in_progress" | "done" | "dismissed";

/** The visibility measured on an item's questions over a window: answers and those naming the brand. */
export interface KitVisibilityWindow {
	from: string;
	to: string;
	runs: number;
	brandRuns: number;
}

/** One recommendation of a brand's plan, as the checklist the customer ticks. */
export const geoKitItems = pgTable(
	"geo_kit_items",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		recommendationKey: text("recommendation_key").notNull(),
		status: text("status").$type<KitItemStatus>().notNull().default("todo"),
		/** Prompts whose visibility measures the item's effect; empty means every tracked prompt. */
		promptIds: text("prompt_ids").array().notNull().default([]),
		/** Visibility on those prompts over the 28 days before it was done. */
		baseline: jsonb("baseline").$type<KitVisibilityWindow | null>(),
		doneAt: timestamp("done_at", { withTimezone: true }),
		doneBy: text("done_by"),
		/** GEO services mission the customer handed the item to. */
		delegatedTo: uuid("delegated_to"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [uniqueIndex("geo_kit_items_brand_key_idx").on(table.brandId, table.recommendationKey)],
).enableRLS();

/** The brand's latest evaluation: the signals read from its data and site, and what the customer declared. */
export const geoKitState = pgTable("geo_kit_state", {
	brandId: text("brand_id")
		.primaryKey()
		.references(() => brands.id, { onDelete: "cascade" }),
	signals: jsonb("signals").$type<Record<string, unknown> | null>(),
	/** Answers the data can't give (Google Business Profile, reviews, Wikidata…): see KitProfile. */
	profile: jsonb("profile").$type<Record<string, unknown>>().notNull().default({}),
	evaluatedAt: timestamp("evaluated_at", { withTimezone: true }),
	/** Pages read on the site at the last evaluation. */
	pagesScanned: integer("pages_scanned").notNull().default(0),
	error: text("error"),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();
