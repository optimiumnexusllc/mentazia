/** Tables of the "billing" feature. Kept apart from schema.ts so features can be built side by side. */

import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export type StripeMode = "test" | "live";

/** Which secret verified a webhook delivery: the stored one, the one kept during a rotation, or STRIPE_WEBHOOK_SECRET. */
export type WebhookSecretSource = "stored" | "previous" | "env";

/**
 * The webhook endpoint the console created in Stripe, one per mode, so a test key never verifies with the
 * live secret. Secrets are sealed with secret-box and never leave the server.
 */
export const billingConfigWebhook = pgTable("billing_config_webhook", {
	mode: text("mode").$type<StripeMode>().primaryKey().notNull(),
	accountId: text("account_id"),
	endpointId: text("endpoint_id").notNull(),
	url: text("url").notNull(),
	enabledEvents: jsonb("enabled_events").$type<string[]>().notNull(),
	secretSealed: text("secret_sealed").notNull(),
	/** Still accepted for a short while after a rotation, for deliveries already signed with it. */
	previousSecretSealed: text("previous_secret_sealed"),
	previousSecretExpiresAt: timestamp("previous_secret_expires_at", { withTimezone: true }),
	lastEventId: text("last_event_id"),
	lastEventType: text("last_event_type"),
	lastEventAt: timestamp("last_event_at", { withTimezone: true }),
	lastEventSecret: text("last_event_secret").$type<WebhookSecretSource>(),
	createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
	updatedBy: text("updated_by").notNull(),
}).enableRLS();

export type BillingAuditOutcome = "ok" | "error" | "denied";

/** Every payment-configuration action tried from the console, refused ones included. Never holds a secret. */
export const billingAuditLog = pgTable(
	"billing_audit_log",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
		actorId: text("actor_id").notNull(),
		actorEmail: text("actor_email").notNull(),
		/** webhook.repair | webhook.rotate | prices.sync */
		action: text("action").notNull(),
		mode: text("mode").$type<StripeMode>().notNull(),
		outcome: text("outcome").$type<BillingAuditOutcome>().notNull(),
		summary: text("summary").notNull(),
		before: jsonb("before").$type<unknown>(),
		after: jsonb("after").$type<unknown>(),
	},
	(table) => [index("billing_audit_log_at_idx").on(table.at)],
).enableRLS();
