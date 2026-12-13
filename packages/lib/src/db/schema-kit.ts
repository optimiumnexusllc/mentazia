/**
 * Tables of the GEO kit: concrete, ready-to-use assets generated for a brand
 * (structured data, FAQ, pages, llms.txt…), which the apply channel can put on
 * the brand's site. Shared contract between the kit and the apply features.
 */

import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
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
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		brandIdx: index("geo_kit_assets_brand_idx").on(table.brandId, table.status),
	}),
).enableRLS();
