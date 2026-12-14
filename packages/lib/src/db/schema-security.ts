/** Tables of the security hardening: API key ownership, the security audit log and second-factor sessions. */

import { boolean, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { apikey, organization, session } from "./schema-auth";

/**
 * Who issued an organization API key. The key plugin stores only the
 * organization, so the issuer lives here, written by the server alone.
 * `createdByUserId` is not a foreign key: a deleted user must leave the row
 * behind so the key is refused rather than becoming ownerless.
 */
export const apiKeyOwners = pgTable(
	"api_key_owners",
	{
		keyId: text("key_id")
			.primaryKey()
			.references(() => apikey.id, { onDelete: "cascade" }),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		createdByUserId: text("created_by_user_id"),
		createdByEmail: text("created_by_email"),
		/** Issued before issuers were recorded: still accepted, flagged for an admin to replace. */
		needsReview: boolean("needs_review").notNull().default(false),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
		revokedReason: text("revoked_reason"),
		expiryReminderSentAt: timestamp("expiry_reminder_sent_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		index("api_key_owners_org_idx").on(table.organizationId),
		index("api_key_owners_creator_idx").on(table.createdByUserId),
	],
).enableRLS();

export type SecurityEventOutcome = "success" | "failure";

/** Never a password, a token or a key: identifiers, labels and outcomes only. */
export type SecurityEventDetails = Record<string, string | number | boolean | null | string[]>;

export const securityEvents = pgTable(
	"security_events",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		action: text("action").notNull(),
		outcome: text("outcome").$type<SecurityEventOutcome>().notNull().default("success"),
		actorUserId: text("actor_user_id"),
		actorEmail: text("actor_email"),
		/** Set when an instance admin acted while impersonating the actor. */
		impersonatorUserId: text("impersonator_user_id"),
		organizationId: text("organization_id"),
		targetType: text("target_type"),
		targetId: text("target_id"),
		targetLabel: text("target_label"),
		ipAddress: text("ip_address"),
		userAgent: text("user_agent"),
		details: jsonb("details").$type<SecurityEventDetails>(),
	},
	(table) => [
		index("security_events_created_idx").on(table.createdAt),
		index("security_events_action_idx").on(table.action, table.createdAt),
		index("security_events_actor_idx").on(table.actorUserId, table.createdAt),
		index("security_events_org_idx").on(table.organizationId, table.createdAt),
	],
).enableRLS();

/**
 * Sessions that passed a second factor. Two-factor sign-in only challenges
 * e-mail and password sign-ins, so a Google session of an admin is not one of
 * these until the admin confirms a code.
 */
export const mfaSessions = pgTable(
	"mfa_sessions",
	{
		sessionId: text("session_id")
			.primaryKey()
			.references(() => session.id, { onDelete: "cascade" }),
		userId: text("user_id").notNull(),
		verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [index("mfa_sessions_user_idx").on(table.userId)],
).enableRLS();
