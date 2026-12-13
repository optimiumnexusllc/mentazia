/** Tables of the "apply" feature. Kept apart from schema.ts so features can be built side by side. */

import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { brands } from "./schema";
import { geoKitAssets } from "./schema-kit";

export interface WordPressCapabilities {
	pluginVersion: string;
	homeUrl: string;
	yoast: boolean;
	rankMath: boolean;
	woocommerce: boolean;
	/** The site admin lets Mentazia apply changes at all (the extension's master switch). */
	applyEnabled: boolean;
	/** The site admin lets Mentazia publish content, not only save drafts. */
	publishAllowed: boolean;
}

/**
 * The link between a brand and the Mentazia GEO extension on its WordPress site.
 * The shared secret signs every request (HMAC); it is sealed by secret-box, and
 * only its first characters are kept in clear so a person can recognize it.
 */
export const brandWordPressLinks = pgTable("brand_wordpress_links", {
	brandId: text("brand_id")
		.primaryKey()
		.notNull()
		.references(() => brands.id, { onDelete: "cascade" }),
	secretSealed: text("secret_sealed").notNull(),
	secretHint: text("secret_hint").notNull(),
	/** The REST address that answered, "…/wp-json/" or "…/?rest_route=". */
	restBase: text("rest_base"),
	/** pending (code made, not yet seen), connected, error. */
	status: text("status").notNull().default("pending"),
	capabilities: jsonb("capabilities").$type<WordPressCapabilities | null>(),
	lastError: text("last_error"),
	checkedAt: timestamp("checked_at", { withTimezone: true }),
	createdByUserId: text("created_by_user_id"),
	createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();

export type BrandWordPressLink = typeof brandWordPressLinks.$inferSelect;

/**
 * Every apply, undo and check, with who did it and the state before and after.
 * Kept when the asset is deleted, so the history stays complete.
 */
export const applyEvents = pgTable(
	"apply_events",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		assetId: uuid("asset_id").references(() => geoKitAssets.id, { onDelete: "set null" }),
		assetKind: text("asset_kind").notNull(),
		assetTitle: text("asset_title").notNull(),
		target: text("target"),
		/** apply | revert | verify */
		action: text("action").notNull(),
		/** wordpress | hosted | manual */
		channel: text("channel").notNull(),
		/** draft | publish | null for technical changes */
		mode: text("mode"),
		/** ok | failed | unchanged */
		outcome: text("outcome").notNull(),
		actorUserId: text("actor_user_id"),
		/** SHA-256 of the payload that was sent, to tell a repeat from a new version. */
		payloadHash: text("payload_hash"),
		before: jsonb("before").$type<unknown>(),
		after: jsonb("after").$type<unknown>(),
		detail: text("detail"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		index("apply_events_brand_idx").on(table.brandId, table.createdAt),
		index("apply_events_asset_idx").on(table.assetId, table.createdAt),
	],
).enableRLS();

export type ApplyEvent = typeof applyEvents.$inferSelect;

/**
 * Files Mentazia serves for a brand's site at a stable address
 * (/api/hosted/<token>/<path>). The token is random so brands cannot be listed.
 */
export const brandHostedSites = pgTable(
	"brand_hosted_sites",
	{
		brandId: text("brand_id")
			.primaryKey()
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		token: text("token").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [uniqueIndex("brand_hosted_sites_token_idx").on(table.token)],
).enableRLS();

export const brandHostedFiles = pgTable(
	"brand_hosted_files",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** llms.txt, schema.json, products.json, files/<name>… */
		path: text("path").notNull(),
		contentType: text("content_type").notNull(),
		body: text("body").notNull(),
		assetId: uuid("asset_id").references(() => geoKitAssets.id, { onDelete: "set null" }),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [uniqueIndex("brand_hosted_files_path_idx").on(table.brandId, table.path)],
).enableRLS();

export type BrandHostedFile = typeof brandHostedFiles.$inferSelect;
