/**
 * The payment configuration the administration console writes: the webhook endpoint it created in Stripe
 * (with its signing secret sealed by secret-box) and the audit log of every action. Only the server opens the
 * secret, to verify deliveries; nothing here returns it in a view.
 */

import { desc, eq } from "drizzle-orm";
import { db } from "../db/db";
import {
	type BillingAuditOutcome,
	billingAuditLog,
	billingConfigWebhook,
	type StripeMode,
	type WebhookSecretSource,
} from "../db/schema-billing";
import { SEALED } from "../sealed-contexts";
import { openSecret, sealSecret } from "../secret-box";

export type { BillingAuditOutcome, StripeMode, WebhookSecretSource };

/** How long the secret of a replaced endpoint still verifies deliveries already on their way. */
const MINUTE_MS = 60_000;
const GRACE_MINUTES = 15;
export const PREVIOUS_SECRET_GRACE_MS = GRACE_MINUTES * MINUTE_MS;
/**
 * How long STRIPE_WEBHOOK_SECRET still verifies once the console first stored a secret for the mode, for
 * deliveries already signed by a hand-made endpoint the repair replaced. After that it is ignored.
 */
export const ENV_SECRET_GRACE_MS = GRACE_MINUTES * MINUTE_MS;

export const UNREADABLE_SECRET_MESSAGE =
	"stored Stripe webhook secret cannot be decrypted (BETTER_AUTH_SECRET changed?): rotate the webhook from /admin/billing; STRIPE_WEBHOOK_SECRET is used meanwhile";

export interface SaveWebhookInput {
	mode: StripeMode;
	accountId: string | null;
	endpointId: string;
	url: string;
	enabledEvents: readonly string[];
	/** The new signing secret, when the endpoint was just created; omitted when only its settings changed. */
	secret?: string;
	updatedBy: string;
}

/** What the console may show about the stored endpoint: everything but its secrets. */
export interface StoredWebhookView {
	mode: StripeMode;
	accountId: string | null;
	endpointId: string;
	url: string;
	enabledEvents: string[];
	hasSecret: boolean;
	/** A secret is stored but no longer opens: BETTER_AUTH_SECRET changed since it was sealed. */
	secretUnreadable: boolean;
	/** Whether STRIPE_WEBHOOK_SECRET is still accepted for this mode (no readable stored secret, or its grace). */
	envSecretAccepted: boolean;
	rotationGraceUntil: Date | null;
	lastEvent: { id: string; type: string; at: Date; secret: WebhookSecretSource | null } | null;
	updatedAt: Date;
	updatedBy: string;
}

async function storedRow(mode: StripeMode) {
	const [row] = await db.select().from(billingConfigWebhook).where(eq(billingConfigWebhook.mode, mode)).limit(1);
	return row ?? null;
}

export async function readStoredWebhook(mode: StripeMode, now = new Date()): Promise<StoredWebhookView | null> {
	const row = await storedRow(mode);
	if (!row) return null;
	const grace = row.previousSecretExpiresAt && row.previousSecretExpiresAt > now ? row.previousSecretExpiresAt : null;
	const hasSecret = openSecret(row.secretSealed, SEALED.billingWebhookSecret) !== null;
	return {
		mode: row.mode,
		accountId: row.accountId,
		endpointId: row.endpointId,
		url: row.url,
		enabledEvents: row.enabledEvents,
		hasSecret,
		secretUnreadable: !hasSecret,
		envSecretAccepted: envAccepted(hasSecret, row.createdAt, now),
		rotationGraceUntil: grace,
		lastEvent:
			row.lastEventId && row.lastEventType && row.lastEventAt
				? { id: row.lastEventId, type: row.lastEventType, at: row.lastEventAt, secret: row.lastEventSecret }
				: null,
		updatedAt: row.updatedAt,
		updatedBy: row.updatedBy,
	};
}

/**
 * Records the endpoint. A new secret replaces the stored one, which stays valid for
 * PREVIOUS_SECRET_GRACE_MS so a rotation drops no delivery.
 */
export async function saveStoredWebhook(input: SaveWebhookInput, now = new Date()): Promise<void> {
	const existing = await storedRow(input.mode);
	const base = {
		accountId: input.accountId,
		endpointId: input.endpointId,
		url: input.url,
		enabledEvents: [...input.enabledEvents],
		updatedAt: now,
		updatedBy: input.updatedBy,
	};
	if (!input.secret) {
		if (!existing) throw new Error("A webhook endpoint is stored with its signing secret the first time");
		await db.update(billingConfigWebhook).set(base).where(eq(billingConfigWebhook.mode, input.mode));
		return;
	}
	const sealed = sealSecret(input.secret, SEALED.billingWebhookSecret);
	const rotation = existing
		? {
				previousSecretSealed: existing.secretSealed,
				previousSecretExpiresAt: new Date(now.getTime() + PREVIOUS_SECRET_GRACE_MS),
			}
		: { previousSecretSealed: null, previousSecretExpiresAt: null };
	await db
		.insert(billingConfigWebhook)
		.values({ mode: input.mode, ...base, secretSealed: sealed, ...rotation, createdAt: now })
		.onConflictDoUpdate({
			target: billingConfigWebhook.mode,
			set: { ...base, secretSealed: sealed, ...rotation },
		});
}

export interface CandidateSecret {
	source: WebhookSecretSource;
	secret: string;
}

export interface StoredSecrets {
	secrets: CandidateSecret[];
	/** False once a readable secret has been stored for the mode for longer than ENV_SECRET_GRACE_MS. */
	envAccepted: boolean;
}

function envAccepted(hasReadableSecret: boolean, storedSince: Date, now: Date): boolean {
	return !hasReadableSecret || now.getTime() - storedSince.getTime() < ENV_SECRET_GRACE_MS;
}

/** The secrets a delivery may be signed with, in the order they are tried: stored, then the rotated-out one. */
export async function storedWebhookSecrets(mode: StripeMode, now = new Date()): Promise<StoredSecrets> {
	const row = await storedRow(mode);
	if (!row) return { secrets: [], envAccepted: true };
	const secrets: CandidateSecret[] = [];
	const current = openSecret(row.secretSealed, SEALED.billingWebhookSecret);
	if (current) secrets.push({ source: "stored", secret: current });
	else console.error(`[billing] ${mode}: ${UNREADABLE_SECRET_MESSAGE}`);
	if (row.previousSecretSealed && row.previousSecretExpiresAt && row.previousSecretExpiresAt > now) {
		const previous = openSecret(row.previousSecretSealed, SEALED.billingWebhookSecret);
		if (previous) secrets.push({ source: "previous", secret: previous });
	}
	return { secrets, envAccepted: envAccepted(current !== null, row.createdAt, now) };
}

/** Notes the last verified delivery, so the console can show that the webhook works and with which secret. */
export async function recordWebhookDelivery(
	mode: StripeMode,
	event: { id: string; type: string },
	source: WebhookSecretSource,
	now = new Date(),
): Promise<void> {
	await db
		.update(billingConfigWebhook)
		.set({ lastEventId: event.id, lastEventType: event.type, lastEventAt: now, lastEventSecret: source })
		.where(eq(billingConfigWebhook.mode, mode));
}

export interface BillingAuditInput {
	actorId: string;
	actorEmail: string;
	action: string;
	mode: StripeMode;
	outcome: BillingAuditOutcome;
	summary: string;
	before?: unknown;
	after?: unknown;
}

// Stripe keys and signing secrets: matches "whsec_abc123", "rk_live_51Hx", "sk_test_***9f"; leaves "sketch_1" and "risk_test" alone.
// Try it: https://regex101.com/?regex=%5Cb(%3F%3Awhsec%7Csk%7Crk)_(%3F%3Atest_%7Clive_)%3F%5BA-Za-z0-9*%5D%2B&testString=whsec_abc123%20sketch_1
const SECRET_PATTERN = /\b(?:whsec|sk|rk)_(?:test_|live_)?[A-Za-z0-9*]+/g;

/** Defense in depth: no secret-looking token is ever written, whatever a caller passes. */
export function redactSecrets(text: string): string {
	return text.replace(SECRET_PATTERN, "[secret]");
}

function redactValue(value: unknown): unknown {
	if (value === undefined) return null;
	return JSON.parse(redactSecrets(JSON.stringify(value)));
}

export async function appendBillingAudit(input: BillingAuditInput): Promise<void> {
	await db.insert(billingAuditLog).values({
		...input,
		summary: redactSecrets(input.summary),
		before: redactValue(input.before),
		after: redactValue(input.after),
	});
}

export interface BillingAuditEntry {
	id: string;
	at: Date;
	actorEmail: string;
	action: string;
	mode: StripeMode;
	outcome: BillingAuditOutcome;
	summary: string;
	before: unknown;
	after: unknown;
}

const DEFAULT_AUDIT_ROWS = 50;
const MAX_AUDIT_ROWS = 200;

export async function recentBillingAudit(limit = DEFAULT_AUDIT_ROWS): Promise<BillingAuditEntry[]> {
	return db
		.select({
			id: billingAuditLog.id,
			at: billingAuditLog.at,
			actorEmail: billingAuditLog.actorEmail,
			action: billingAuditLog.action,
			mode: billingAuditLog.mode,
			outcome: billingAuditLog.outcome,
			summary: billingAuditLog.summary,
			before: billingAuditLog.before,
			after: billingAuditLog.after,
		})
		.from(billingAuditLog)
		.orderBy(desc(billingAuditLog.at))
		.limit(Math.min(Math.max(limit, 1), MAX_AUDIT_ROWS));
}
