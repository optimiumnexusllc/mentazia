/** Tables of the "shopping" feature. Kept apart from schema.ts so features can be built side by side. */

import { doublePrecision, index, integer, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { brands, promptRuns } from "./schema";

/**
 * Whether one tracked answer recommended products to buy, derived from its stored payload (or its
 * text when the provider returns no product data). One row per analysed run, with or without
 * products, so the share of answers that recommend products can be counted. Replaced wholesale
 * when the extractor or the brand's competitors change (`stamp`).
 */
export const runShopping = pgTable(
	"run_shopping",
	{
		runId: uuid("run_id")
			.primaryKey()
			.references(() => promptRuns.id, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		promptId: uuid("prompt_id").notNull(),
		model: text("model").notNull(),
		runAt: timestamp("run_at", { withTimezone: true }).notNull(),
		productCount: integer("product_count").notNull().default(0),
		/** structured (the provider's product cards) | text (read from the answer) | none */
		source: text("source").notNull(),
		stamp: text("stamp").notNull(),
		derivedAt: timestamp("derived_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [index("run_shopping_brand_run_at_idx").on(table.brandId, table.runAt)],
).enableRLS();

/** One product an answer recommended, in the order shown. */
export const runProducts = pgTable(
	"run_products",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		runId: uuid("run_id")
			.notNull()
			.references(() => runShopping.runId, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		promptId: uuid("prompt_id").notNull(),
		model: text("model").notNull(),
		runAt: timestamp("run_at", { withTimezone: true }).notNull(),
		position: smallint("position").notNull(),
		name: text("name").notNull(),
		/** The product's maker when the provider gives it. */
		productBrand: text("product_brand"),
		price: doublePrecision("price"),
		/** An ISO code when known ("EUR", "XOF"), else the symbol shown. */
		currency: text("currency"),
		priceText: text("price_text"),
		merchant: text("merchant"),
		url: text("url"),
		rating: doublePrecision("rating"),
		/** brand (the tracked brand's product) | competitor | other */
		owner: text("owner").notNull(),
		competitorName: text("competitor_name"),
		/** structured | text */
		source: text("source").notNull(),
		/** 0 to 1: 1 for the provider's product cards, lower for products read from the text. */
		confidence: doublePrecision("confidence").notNull(),
	},
	(table) => [
		index("run_products_brand_run_at_idx").on(table.brandId, table.runAt),
		index("run_products_run_idx").on(table.runId),
	],
).enableRLS();

export type RunShopping = typeof runShopping.$inferSelect;
export type RunProduct = typeof runProducts.$inferSelect;
export type NewRunProduct = typeof runProducts.$inferInsert;
