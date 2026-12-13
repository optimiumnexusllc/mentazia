/** Tables of the "agency" feature. Kept apart from schema.ts so features can be built side by side. */

import { sql } from "drizzle-orm";
import { boolean, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { brands, organization } from "./schema";

/**
 * A read-only way into one brand's data without an account: a shared dashboard
 * or a CSV/JSON feed. Only the SHA-256 of the token is stored, so a database
 * leak gives no working link.
 */
export const brandAccessLinks = pgTable(
	"brand_access_links",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** "dashboard" or "feed". */
		kind: text("kind").notNull(),
		label: text("label").notNull().default(""),
		tokenHash: text("token_hash").notNull(),
		/** The first characters, so a person can tell links apart without the secret. */
		tokenHint: text("token_hint").notNull(),
		/**
		 * The token itself, sealed by secret-box, only for the link that
		 * scheduled report e-mails carry: those are written long after it was made.
		 */
		tokenSealed: text("token_sealed"),
		expiresAt: timestamp("expires_at", { withTimezone: true }),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
		viewCount: integer("view_count").notNull().default(0),
		lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }),
		createdByUserId: text("created_by_user_id"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		uniqueIndex("brand_access_links_token_hash_idx").on(table.tokenHash),
		index("brand_access_links_brand_idx").on(table.brandId, table.kind),
	],
).enableRLS();

export type BrandAccessLink = typeof brandAccessLinks.$inferSelect;

export const clientReportSchedules = pgTable(
	"client_report_schedules",
	{
		brandId: text("brand_id")
			.primaryKey()
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		enabled: boolean("enabled").notNull().default(true),
		/** "monthly" or "weekly". */
		frequency: text("frequency").notNull().default("monthly"),
		locale: text("locale").notNull().default("fr"),
		recipients: text("recipients").array().notNull().default(sql`'{}'::text[]`),
		/** The dashboard link the e-mail carries; recreated if someone revokes it. */
		shareLinkId: uuid("share_link_id").references(() => brandAccessLinks.id, { onDelete: "set null" }),
		nextSendAt: timestamp("next_send_at", { withTimezone: true }).notNull(),
		lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [index("client_report_schedules_due_idx").on(table.nextSendAt)],
).enableRLS();

export type ClientReportSchedule = typeof clientReportSchedules.$inferSelect;

/** One row per e-mail sent (or attempted), shown as the sending history. */
export const clientReportDeliveries = pgTable(
	"client_report_deliveries",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** "scheduled" or "test". */
		kind: text("kind").notNull(),
		recipient: text("recipient").notNull(),
		/** "sent", "failed" or "skipped" (unsubscribed). */
		status: text("status").notNull(),
		error: text("error"),
		periodDays: integer("period_days").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [index("client_report_deliveries_brand_idx").on(table.brandId, table.createdAt)],
).enableRLS();

export type ClientReportDelivery = typeof clientReportDeliveries.$inferSelect;

/** External recipients who clicked "unsubscribe" in a report e-mail, per brand. */
export const clientReportUnsubscribes = pgTable(
	"client_report_unsubscribes",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		/** Lowercased. */
		email: text("email").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [primaryKey({ name: "client_report_unsubscribes_pk", columns: [table.brandId, table.email] })],
).enableRLS();

/** Organizations on the free plan, which needs no Stripe subscription. */
export const organizationFreePlans = pgTable(
	"organization_free_plans",
	{
		organizationId: text("organization_id")
			.primaryKey()
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		/** One free organization per person: checked against this when another is requested. */
		activatedByUserId: text("activated_by_user_id").notNull(),
		activatedAt: timestamp("activated_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [uniqueIndex("organization_free_plans_user_idx").on(table.activatedByUserId)],
).enableRLS();

/**
 * Proof that a brand controls its website (a file, a meta tag or a DNS record
 * carrying the token). Search Console and GA4 data are only read for a property
 * on the proven domain, since every customer shares one Google service account.
 */
export const brandSiteVerifications = pgTable("brand_site_verifications", {
	brandId: text("brand_id")
		.primaryKey()
		.notNull()
		.references(() => brands.id, { onDelete: "cascade" }),
	token: text("token").notNull(),
	/** The domain proven, without "www."; the proof lapses if the brand's website moves elsewhere. */
	domain: text("domain"),
	/** "file", "meta" or "dns". */
	method: text("method"),
	verifiedAt: timestamp("verified_at", { withTimezone: true }),
	checkedAt: timestamp("checked_at", { withTimezone: true }),
	createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}).enableRLS();

export type BrandSiteVerification = typeof brandSiteVerifications.$inferSelect;
