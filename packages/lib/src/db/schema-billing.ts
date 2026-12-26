/** Tables of the "billing" feature. Kept apart from schema.ts so features can be built side by side. */

import {
	bigint,
	boolean,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { organization, subscription } from "./schema-auth";

export type BillingEventStatus = "processed" | "failed" | "ignored";
export type BillingEventSource = "webhook" | "backfill";

/**
 * The few fields of a Stripe object the follow-up page reads, never card data nor the customer's name, e-mail
 * or address.
 */
export interface BillingEventDetails {
	status?: string | null;
	invoiceNumber?: string | null;
	billingReason?: string | null;
	attemptCount?: number | null;
	nextPaymentAttempt?: string | null;
	periodEnd?: string | null;
	trialEnd?: string | null;
	disputeReason?: string | null;
	dueBy?: string | null;
	chargeId?: string | null;
	invoiceId?: string | null;
	amountRefunded?: number | null;
	cancelAtPeriodEnd?: boolean | null;
	previousStatus?: string | null;
}

/** Every Stripe event received by the webhook or recovered from the API, once per Stripe event id. */
export const billingEvents = pgTable(
	"billing_events",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		stripeEventId: text("stripe_event_id").notNull(),
		type: text("type").notNull(),
		livemode: boolean("livemode").notNull(),
		apiVersion: text("api_version"),
		objectType: text("object_type"),
		objectId: text("object_id"),
		stripeCustomerId: text("stripe_customer_id"),
		stripeSubscriptionId: text("stripe_subscription_id"),
		organizationId: text("organization_id").references(() => organization.id, { onDelete: "set null" }),
		/** Integer minor units (cents; whole francs for XOF and XAF). */
		amount: bigint("amount", { mode: "number" }),
		/** Lowercase ISO code, as Stripe writes it. */
		currency: text("currency"),
		status: text("status").$type<BillingEventStatus>().notNull(),
		error: text("error"),
		source: text("source").$type<BillingEventSource>().notNull(),
		details: jsonb("details").$type<BillingEventDetails>().notNull().default({}),
		stripeCreatedAt: timestamp("stripe_created_at", { withTimezone: true }).notNull(),
		receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		uniqueIndex("billing_events_stripe_event_idx").on(table.stripeEventId),
		index("billing_events_type_created_idx").on(table.type, table.stripeCreatedAt),
		index("billing_events_org_idx").on(table.organizationId, table.stripeCreatedAt),
		index("billing_events_object_idx").on(table.objectId),
		index("billing_events_received_idx").on(table.receivedAt),
		index("billing_events_subscription_idx").on(table.stripeSubscriptionId),
	],
).enableRLS();

export interface BillingPriceLine {
	/** Integer minor units for one unit of the price, per billing interval. */
	unitAmount: number;
	quantity: number;
	interval: "day" | "week" | "month" | "year";
	intervalCount: number;
	lookupKey: string | null;
}

export interface BillingDiscount {
	percentOff: number | null;
	/** Minor units, in the subscription's currency. */
	amountOff: number | null;
	duration: "forever" | "once" | "repeating";
	/** When a repeating discount stops applying. */
	end: string | null;
}

/**
 * What a Stripe subscription costs, kept beside better-auth's `subscription` table (which has no amount nor
 * currency), so recurring revenue is read from the database rather than from Stripe on every page view.
 */
export const billingSubscriptionPrices = pgTable(
	"billing_subscription_prices",
	{
		stripeSubscriptionId: text("stripe_subscription_id").primaryKey().notNull(),
		stripeCustomerId: text("stripe_customer_id"),
		organizationId: text("organization_id").references(() => organization.id, { onDelete: "set null" }),
		status: text("status").notNull(),
		currency: text("currency").notNull(),
		lines: jsonb("lines").$type<BillingPriceLine[]>().notNull(),
		discounts: jsonb("discounts").$type<BillingDiscount[]>().notNull().default([]),
		startedAt: timestamp("started_at", { withTimezone: true }),
		trialEnd: timestamp("trial_end", { withTimezone: true }),
		currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
		cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
		endedAt: timestamp("ended_at", { withTimezone: true }),
		livemode: boolean("livemode").notNull(),
		/** Stripe's `created` of the event or read these values came from, so an older event never overwrites. */
		sourceCreatedAt: timestamp("source_created_at", { withTimezone: true }).notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [index("billing_subscription_prices_org_idx").on(table.organizationId)],
).enableRLS();

/** One e-mail to the operator per key (a dispute, a day of failed payments, a silent stretch). */
export const billingAlerts = pgTable(
	"billing_alerts",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		key: text("key").notNull(),
		kind: text("kind").notNull(),
		recipients: integer("recipients").notNull().default(0),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		sentAt: timestamp("sent_at", { withTimezone: true }),
	},
	(table) => [uniqueIndex("billing_alerts_key_idx").on(table.key)],
).enableRLS();

/** Each "catch up from Stripe" run: who started it and what it found. */
export const billingBackfillRuns = pgTable(
	"billing_backfill_runs",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		requestedBy: text("requested_by").notNull(),
		startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
		read: integer("read").notNull().default(0),
		inserted: integer("inserted").notNull().default(0),
		subscriptionsSynced: integer("subscriptions_synced").notNull().default(0),
		error: text("error"),
	},
	(table) => [index("billing_backfill_runs_started_idx").on(table.startedAt)],
).enableRLS();

export type BillingEvent = typeof billingEvents.$inferSelect;
export type BillingSubscriptionPrice = typeof billingSubscriptionPrices.$inferSelect;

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

/**
 * Every Stripe price the catalog sync created or found for a plan or the add-on, by price id. A price keeps its
 * row after its lookup key moves to a newer price, so subscribers still billed on it stay recognized.
 */
export const billingCatalogPrices = pgTable(
	"billing_catalog_prices",
	{
		stripePriceId: text("stripe_price_id").primaryKey().notNull(),
		/** The catalog lookup key the price was made for, e.g. elmo_cloud_pro_monthly; stable across new prices. */
		priceKey: text("price_key").notNull(),
		livemode: boolean("livemode").notNull(),
		recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [index("billing_catalog_prices_key_idx").on(table.priceKey)],
).enableRLS();

export type BillingCatalogPrice = typeof billingCatalogPrices.$inferSelect;

/**
 * When the hourly reconciliation last asked Stripe about a subscription row, and whether Stripe answered:
 * the batch goes to the rows asked about longest ago, so rows the key cannot read never hold it up.
 */
export const billingReconcileAttempts = pgTable("billing_reconcile_attempts", {
	subscriptionId: text("subscription_id")
		.primaryKey()
		.references(() => subscription.id, { onDelete: "cascade" }),
	attemptedAt: timestamp("attempted_at", { withTimezone: true }).notNull(),
	failed: boolean("failed").notNull().default(false),
}).enableRLS();
