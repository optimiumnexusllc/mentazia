import { db } from "../db/db";
import type { DbConnection } from "../db/db-connection";
import { mobileMoneyEvents } from "../db/schema-mobile-money";

export type JournalKind =
	| "config_saved"
	| "config_enabled"
	| "config_disabled"
	| "connection_tested"
	| "webhook_token_rotated"
	| "account_refreshed"
	| "signing_key_created"
	| "signing_key_activated"
	| "signing_key_removed"
	| "signing_key_check_failed"
	| "notification_resent"
	| "checkout_created"
	| "checkout_failed"
	| "webhook_received"
	| "webhook_rejected"
	| "webhook_replayed"
	| "verified"
	| "verify_failed"
	| "mismatch"
	| "activated"
	| "stripe_conflict"
	| "failed"
	| "review"
	| "expired"
	| "manual_check"
	| "manual_activation"
	| "refund_requested"
	| "refunded"
	| "refund_failed"
	| "refund_unknown"
	| "refund_found"
	| "refund_completed"
	| "refund_recorded"
	| "refund_tracking_held"
	| "period_rescheduled"
	| "receipt_sent"
	| "reminder_sent";

export interface JournalEntry {
	kind: JournalKind;
	actor: string;
	provider?: string | null;
	paymentId?: string | null;
	organizationId?: string | null;
	detail?: Record<string, unknown>;
}

/** Never put a credential or a full phone number in `detail`. */
export async function journal(entry: JournalEntry, conn: DbConnection = db): Promise<void> {
	await conn.insert(mobileMoneyEvents).values({
		kind: entry.kind,
		actor: entry.actor,
		provider: entry.provider ?? null,
		paymentId: entry.paymentId ?? null,
		organizationId: entry.organizationId ?? null,
		detail: entry.detail ?? {},
	});
}
