/** Tables of the "cms" feature. Kept apart from schema.ts so features can be built side by side. */

import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { brands } from "./schema";

export type ConnectorPlatform = "shopify" | "webflow" | "ghost" | "github" | "webhook";
export type ConnectorStatus = "pending" | "connected" | "error";
/** token: pasted by the customer; client-credentials: a Shopify Dev Dashboard app of their own; oauth: our public app. */
export type ConnectorAuth = "token" | "client-credentials" | "oauth";

/** One permission or fact the last connection test checked against the platform itself. */
export interface ConnectorCheck {
	key: string;
	ok: boolean;
	detail?: string;
}

/** What the last test found: who answered, which permissions really work. */
export interface ConnectorCapabilities {
	name: string;
	url: string;
	scopes: string[];
	checks: ConnectorCheck[];
	/** Choices the customer makes next (Webflow collections, Shopify blogs). */
	options?: Record<string, { id: string; name: string }[]>;
}

/**
 * A brand's link to its CMS or shop (one per platform). The credentials are a
 * JSON object sealed by secret-box; only a masked hint is kept in clear.
 * `settings` holds what is not secret: store, site, repository, folders, and
 * whether the brand's admin allowed direct publishing.
 */
export const brandConnectors = pgTable(
	"brand_connectors",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		platform: text("platform").$type<ConnectorPlatform>().notNull(),
		auth: text("auth").$type<ConnectorAuth>().notNull().default("token"),
		status: text("status").$type<ConnectorStatus>().notNull().default("pending"),
		credentialsSealed: text("credentials_sealed").notNull(),
		credentialsHint: text("credentials_hint").notNull(),
		/** When the short-lived access token in the sealed credentials stops working, if it does. */
		accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
		settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
		capabilities: jsonb("capabilities").$type<ConnectorCapabilities | null>(),
		lastError: text("last_error"),
		checkedAt: timestamp("checked_at", { withTimezone: true }),
		rotatedAt: timestamp("rotated_at", { withTimezone: true }),
		createdByUserId: text("created_by_user_id"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [uniqueIndex("brand_connectors_platform_idx").on(table.brandId, table.platform)],
).enableRLS();

export type BrandConnector = typeof brandConnectors.$inferSelect;

/** Connecting, testing, rotating and revoking a connector; applies and undos stay in apply_events. */
export const connectorEvents = pgTable(
	"connector_events",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		platform: text("platform").$type<ConnectorPlatform>().notNull(),
		/** connect | test | rotate | settings | revoke | publish | sync */
		action: text("action").notNull(),
		/** ok | failed */
		outcome: text("outcome").notNull(),
		actorUserId: text("actor_user_id"),
		detail: text("detail"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [index("connector_events_brand_idx").on(table.brandId, table.createdAt)],
).enableRLS();

export type ConnectorEvent = typeof connectorEvents.$inferSelect;

/**
 * The anti-CSRF state of an OAuth install in progress: single use, short-lived,
 * stored as a hash so a database read cannot finish someone else's install.
 */
export const connectorOauthStates = pgTable("connector_oauth_states", {
	stateHash: text("state_hash").primaryKey().notNull(),
	brandId: text("brand_id")
		.notNull()
		.references(() => brands.id, { onDelete: "cascade" }),
	platform: text("platform").$type<ConnectorPlatform>().notNull(),
	shop: text("shop").notNull(),
	actorUserId: text("actor_user_id").notNull(),
	returnPath: text("return_path").notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}).enableRLS();
