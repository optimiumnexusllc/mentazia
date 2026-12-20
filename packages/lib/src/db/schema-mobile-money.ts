/** Tables of the "mobile-money" feature. Kept apart from schema.ts so features can be built side by side. */

import { sql } from "drizzle-orm";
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
import { organization } from "./schema-auth";

/**
 * What pawaPay said when the key was confirmed: "accepted" (a signed request went
 * past its signature check), "not_checked" (the account did not require signed
 * requests then, so pawaPay could not say), "refused" or "unknown" (not activated).
 */
export interface SigningKeyCheck {
	at: string;
	result: "accepted" | "not_checked" | "refused" | "unknown";
	message: string;
}

export interface StoredSigningKey {
	keyId: string;
	publicKeyPem: string;
	sealedPrivateKey: string;
	createdAt: string;
	check?: SigningKeyCheck;
}

export interface StoredSigningKeys {
	active: StoredSigningKey | null;
	pending: StoredSigningKey | null;
}

/**
 * One row per aggregator. Credentials are sealed with secret-box and never leave
 * the server; the hint is what the console shows. A provider takes payments only
 * when enabled, which requires a successful connection test with these credentials.
 */
export const mobileMoneyProviders = pgTable("mobile_money_providers", {
	provider: text("provider").primaryKey(),
	mode: text("mode").notNull().default("test"),
	enabled: boolean("enabled").notNull().default(false),
	sealedCredentials: text("sealed_credentials").notNull(),
	credentialHint: text("credential_hint").notNull(),
	countries: text("countries").array().notNull().default(sql`'{}'::text[]`),
	/**
	 * Organizations that may pay through this provider while it is in test mode,
	 * where payments confirm by themselves: nobody else is ever offered a test account.
	 */
	testOrganizationIds: text("test_organization_ids").array().notNull().default(sql`'{}'::text[]`),
	/** Part of the webhook address, so only the provider that was given it can reach the endpoint. */
	webhookToken: text("webhook_token").notNull().unique(),
	testedAt: timestamp("tested_at", { withTimezone: true }),
	testOk: boolean("test_ok").notNull().default(false),
	testMessage: text("test_message"),
	/**
	 * Our keys for signed requests (pawaPay). The private half is sealed; "pending" is shown
	 * to the administrator until they confirm it was added in the provider's dashboard.
	 */
	signingKeys: jsonb("signing_keys").$type<StoredSigningKeys>(),
	/** The account's active configuration as the provider last gave it (pawaPay: countries, wallets, limits). */
	accountConfig: jsonb("account_config").$type<Record<string, unknown>>(),
	accountConfigAt: timestamp("account_config_at", { withTimezone: true }),
	/** Wallet availability (operational, delayed, closed) as last read. */
	availability: jsonb("availability").$type<Record<string, unknown>[]>(),
	availabilityAt: timestamp("availability_at", { withTimezone: true }),
	updatedBy: text("updated_by"),
	createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();

/**
 * A payment Mentazia asked a provider to collect. `reference` is the id sent to
 * the provider (Flutterwave tx_ref, CinetPay transaction_id); a payment changes an
 * organization's plan only after the provider confirms it to the server.
 * Test payments (no organization) check a provider end to end and grant nothing.
 */
export const mobileMoneyPayments = pgTable(
	"mobile_money_payments",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		reference: text("reference").notNull().unique(),
		/** Set to null when the organization is erased: the payment itself is an accounting record and stays. */
		organizationId: text("organization_id").references(() => organization.id, { onDelete: "set null" }),
		createdByUserId: text("created_by_user_id"),
		purpose: text("purpose").notNull().default("subscription"),
		provider: text("provider").notNull(),
		mode: text("mode").notNull(),
		/**
		 * SHA-256 of the credentials the payment was opened with: asked with another
		 * account's keys, the provider would not know it. Null for payments made before it was kept.
		 */
		accountFingerprint: text("account_fingerprint"),
		plan: text("plan"),
		months: integer("months"),
		/** Whole CFA francs. */
		amount: integer("amount").notNull(),
		currency: text("currency").notNull(),
		country: text("country").notNull(),
		/**
		 * pending, succeeded, failed, expired, review (not activated automatically: answer did not match, test
		 * mode, paid too late, duplicate), refund_unknown (refund asked, answer not known), refund_pending,
		 * refunded, refund_failed
		 */
		status: text("status").notNull().default("pending"),
		providerTransactionId: text("provider_transaction_id"),
		paymentUrl: text("payment_url"),
		paymentMethod: text("payment_method"),
		payerPhoneMasked: text("payer_phone_masked"),
		failureReason: text("failure_reason"),
		/** What this payment granted, once activated. */
		periodStart: timestamp("period_start", { withTimezone: true }),
		periodEnd: timestamp("period_end", { withTimezone: true }),
		/** Time on `plan` this payment added: a refund takes back this value, converted to the plan then running. */
		grantedMs: bigint("granted_ms", { mode: "number" }),
		activatedAt: timestamp("activated_at", { withTimezone: true }),
		lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
		checkCount: integer("check_count").notNull().default(0),
		receiptSentAt: timestamp("receipt_sent_at", { withTimezone: true }),
		refundedAt: timestamp("refunded_at", { withTimezone: true }),
		refundReference: text("refund_reference"),
		refundRequestedAt: timestamp("refund_requested_at", { withTimezone: true }),
		/** Whether the refund takes back what the payment granted, decided when it is asked. */
		refundRevoke: boolean("refund_revoke").notNull().default(false),
		/** An end date the administrator set for the period instead of the computed one. */
		refundRevokeUntil: timestamp("refund_revoke_until", { withTimezone: true }),
		/** Set once the period has been shortened for this payment, so it never happens twice. */
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
		/** How much was taken off, on which plan: given back if the provider then fails the refund. */
		revokedMs: bigint("revoked_ms", { mode: "number" }),
		revokedPlan: text("revoked_plan"),
		/** When the period was given back after a failed refund. */
		revokeRestoredAt: timestamp("revoke_restored_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("mobile_money_payments_org_idx").on(table.organizationId, table.createdAt),
		index("mobile_money_payments_status_idx").on(table.status, table.createdAt),
		uniqueIndex("mobile_money_payments_provider_tx_idx")
			.on(table.provider, table.providerTransactionId)
			.where(sql`${table.providerTransactionId} is not null`),
	],
).enableRLS();

/** The period an organization has paid for in advance. One row per organization, extended by each payment. */
export const prepaidPlans = pgTable("prepaid_plans", {
	organizationId: text("organization_id")
		.primaryKey()
		.notNull()
		.references(() => organization.id, { onDelete: "cascade" }),
	plan: text("plan").notNull(),
	periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
	periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
	/** The day of the month renewals land on, so a period bought on the 31st does not drift. */
	anchorDay: integer("anchor_day"),
	lastPaymentId: uuid("last_payment_id"),
	/** The period end each notice was sent for: extending the period makes the reminders due again. */
	reminder7SentFor: timestamp("reminder_7_sent_for", { withTimezone: true }),
	reminder1SentFor: timestamp("reminder_1_sent_for", { withTimezone: true }),
	endedNoticeSentFor: timestamp("ended_notice_sent_for", { withTimezone: true }),
	createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();

/** Every delivery already processed, by provider and digest of its raw body, so a replay does nothing. */
export const mobileMoneyWebhookReceipts = pgTable(
	"mobile_money_webhook_receipts",
	{
		provider: text("provider").notNull(),
		digest: text("digest").notNull(),
		reference: text("reference"),
		receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		uniqueIndex("mobile_money_webhook_receipts_digest_idx").on(table.provider, table.digest),
		index("mobile_money_webhook_receipts_received_idx").on(table.receivedAt),
	],
).enableRLS();

/**
 * The journal: webhooks, verifications, activations, mismatches, and every console
 * action with who did it and what changed. Details never hold a secret or a full phone number.
 */
export const mobileMoneyEvents = pgTable(
	"mobile_money_events",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
		kind: text("kind").notNull(),
		provider: text("provider"),
		paymentId: uuid("payment_id"),
		organizationId: text("organization_id"),
		actor: text("actor").notNull(),
		detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
	},
	(table) => [
		index("mobile_money_events_payment_idx").on(table.paymentId, table.at),
		index("mobile_money_events_at_idx").on(table.at),
	],
).enableRLS();
