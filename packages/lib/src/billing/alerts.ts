/**
 * What the operator should hear about: an open dispute, a burst of failed payments, renewals overdue while the
 * webhook is quiet (it is probably broken), or a payment that two ways of paying (or an erased organization) left
 * waiting for a decision. Each alert has a key and goes out once: the key is claimed in
 * billing_alerts before the e-mail is sent, so two checks running at once cannot both send it.
 */

import { and, desc, eq, gt, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { db } from "../db/db";
import { billingAlerts } from "../db/schema-billing";
import { mobileMoneyEvents, mobileMoneyPayments } from "../db/schema-mobile-money";
import { type DisputeView, type LivemodeFilter, openDisputes, revenueCounts } from "./dashboard";
import { failedInvoicesSince, lastWebhookEventAt } from "./events";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const DEFAULT_BURST_THRESHOLD = 3;
const DEFAULT_BURST_HOURS = 24;
/** A claim whose sender died before sending is taken over after this long. */
const STALE_CLAIM_MINUTES = 10;

export interface AlertConfig {
	burstThreshold: number;
	burstHours: number;
}

const positive = (value: string | undefined, fallback: number) => {
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export function alertConfig(env: Record<string, string | undefined> = process.env): AlertConfig {
	return {
		burstThreshold: positive(env.BILLING_FAILED_BURST_THRESHOLD, DEFAULT_BURST_THRESHOLD),
		burstHours: positive(env.BILLING_FAILED_BURST_HOURS, DEFAULT_BURST_HOURS),
	};
}

/** A paid payment that granted nothing, or a card subscription that overlaps a prepaid period: someone must decide. */
export interface PaymentConflict {
	/** `mm:` and a mobile money payment id, or `ev:` and a mobile money journal entry id. */
	id: string;
	source: "mobile-money" | "stripe";
	reason: string;
	organizationId: string | null;
	reference: string | null;
	amount: number | null;
	currency: string | null;
	at: string;
}

export type BillingAlert =
	| { kind: "dispute"; key: string; dispute: DisputeView }
	| { kind: "payment-conflict"; key: string; conflict: PaymentConflict }
	| { kind: "failed-burst"; key: string; failures: number; hours: number }
	| {
			kind: "silence";
			key: string;
			lastEventAt: string | null;
			subscriptions: number;
			/** Whole days since the last webhook event; null when none ever came. */
			quietDays: number | null;
			overdueRenewals: number;
	  };

export interface AlertSignals {
	disputes: readonly DisputeView[];
	/** Distinct invoices whose payment failed in the last `burstHours`, oldest failure first. */
	failedInvoices: readonly string[];
	/** When the last failed-payment burst alert went out. */
	lastBurstAlertAt: Date | null;
	lastWebhookAt: Date | null;
	runningSubscriptions: number;
	/** Subscriptions whose period ended over a day ago without the renewal reaching the app. */
	overdueRenewals: number;
	conflicts: readonly PaymentConflict[];
}

function burstAlerts(signals: AlertSignals, config: AlertConfig, now: Date): BillingAlert[] {
	const [first] = signals.failedInvoices;
	if (!first || signals.failedInvoices.length < config.burstThreshold) return [];
	// A burst that lasts goes out once per window, counted from the last alert rather than from a fixed clock.
	const recent =
		signals.lastBurstAlertAt && now.getTime() - signals.lastBurstAlertAt.getTime() < config.burstHours * HOUR_MS;
	if (recent) return [];
	return [
		{
			kind: "failed-burst",
			key: `failed-burst:${first}`,
			failures: signals.failedInvoices.length,
			hours: config.burstHours,
		},
	];
}

/**
 * A renewal that should have reached the app over a day ago is the evidence that the webhook is broken; days
 * without an event are not, since a small book can go weeks without one.
 */
function silenceAlerts(signals: AlertSignals, now: Date): BillingAlert[] {
	if (signals.overdueRenewals === 0) return [];
	const last = signals.lastWebhookAt;
	return [
		{
			kind: "silence",
			// Keyed on the last event, so one silent stretch is reported once.
			key: `silence:${last?.toISOString() ?? "never"}`,
			lastEventAt: last?.toISOString() ?? null,
			subscriptions: signals.runningSubscriptions,
			quietDays: last ? Math.floor((now.getTime() - last.getTime()) / DAY_MS) : null,
			overdueRenewals: signals.overdueRenewals,
		},
	];
}

/** The alerts the signals call for; the caller claims each key before sending. */
export function alertsFor(signals: AlertSignals, config: AlertConfig, now: Date): BillingAlert[] {
	const disputes: BillingAlert[] = signals.disputes.map((dispute) => ({
		kind: "dispute",
		key: `dispute:${dispute.disputeId}`,
		dispute,
	}));
	const conflicts: BillingAlert[] = signals.conflicts.map((conflict) => ({
		kind: "payment-conflict",
		key: `payment-conflict:${conflict.id}`,
		conflict,
	}));
	return [...disputes, ...conflicts, ...burstAlerts(signals, config, now), ...silenceAlerts(signals, now)];
}

/** Why a mobile money payment waits in review for a refund or a manual activation (see activatePayment). */
const HELD_REASONS = ["organization_erased", "stripe_active"];
/** Stripe conflicts journaled longer ago than this were seen in an earlier alert check. */
const CONFLICT_LOOKBACK_DAYS = 7;

export async function paymentConflicts(now: Date): Promise<PaymentConflict[]> {
	const [held, stripe] = await Promise.all([
		db
			.select()
			.from(mobileMoneyPayments)
			.where(and(eq(mobileMoneyPayments.status, "review"), inArray(mobileMoneyPayments.failureReason, HELD_REASONS))),
		db
			.select()
			.from(mobileMoneyEvents)
			.where(
				and(
					eq(mobileMoneyEvents.kind, "stripe_conflict"),
					gt(mobileMoneyEvents.at, new Date(now.getTime() - CONFLICT_LOOKBACK_DAYS * DAY_MS)),
				),
			),
	]);
	return [
		...held.map((payment) => ({
			id: `mm:${payment.id}`,
			source: "mobile-money" as const,
			reason: payment.failureReason ?? "review",
			organizationId: payment.organizationId,
			reference: payment.reference,
			amount: payment.amount,
			currency: payment.currency,
			at: payment.createdAt.toISOString(),
		})),
		...stripe.map((event) => ({
			id: `ev:${event.id}`,
			source: "stripe" as const,
			reason: typeof event.detail.reason === "string" ? event.detail.reason : "stripe_conflict",
			organizationId: event.organizationId,
			reference: typeof event.detail.stripeSubscriptionId === "string" ? event.detail.stripeSubscriptionId : null,
			amount: null,
			currency: null,
			at: event.at.toISOString(),
		})),
	];
}

async function lastSentAt(kind: string): Promise<Date | null> {
	const [row] = await db
		.select({ sentAt: billingAlerts.sentAt })
		.from(billingAlerts)
		.where(and(eq(billingAlerts.kind, kind), isNotNull(billingAlerts.sentAt)))
		.orderBy(desc(billingAlerts.sentAt))
		.limit(1);
	return row?.sentAt ?? null;
}

/** `livemode` keeps test and live data apart: the mode of the server's key, or null for both. */
export async function currentSignals(config: AlertConfig, now: Date, livemode: LivemodeFilter): Promise<AlertSignals> {
	const [disputes, failedInvoices, lastBurstAlertAt, lastWebhookAt, counts, conflicts] = await Promise.all([
		openDisputes(livemode),
		failedInvoicesSince(new Date(now.getTime() - config.burstHours * HOUR_MS), livemode),
		lastSentAt("failed-burst"),
		lastWebhookEventAt(livemode),
		revenueCounts(now, livemode),
		paymentConflicts(now),
	]);
	return {
		disputes,
		failedInvoices,
		lastBurstAlertAt,
		lastWebhookAt,
		runningSubscriptions: counts.running,
		overdueRenewals: counts.overdueRenewals,
		conflicts,
	};
}

/** Alerts whose e-mail has not gone out yet. */
export async function unsentAlerts(alerts: readonly BillingAlert[]): Promise<BillingAlert[]> {
	const sent = await Promise.all(alerts.map(async (alert) => ((await emailKeySentAt(alert.key)) ? null : alert)));
	return sent.filter((alert): alert is BillingAlert => alert !== null);
}

/**
 * Claims an e-mail key: true for exactly one caller, however many run at once. A key already sent is never
 * claimed again; one claimed but never sent (the sender died) is taken over after STALE_CLAIM_MINUTES.
 */
export async function claimEmailKey(key: string, kind: string, now = new Date()): Promise<boolean> {
	const staleBefore = new Date(now.getTime() - STALE_CLAIM_MINUTES * MINUTE_MS);
	const rows = await db
		.insert(billingAlerts)
		.values({ key, kind, createdAt: now })
		.onConflictDoUpdate({
			target: billingAlerts.key,
			set: { createdAt: now },
			setWhere: and(isNull(billingAlerts.sentAt), lt(billingAlerts.createdAt, staleBefore)),
		})
		.returning({ id: billingAlerts.id });
	return rows.length > 0;
}

export async function confirmEmailKey(key: string, recipients: number): Promise<void> {
	await db.update(billingAlerts).set({ recipients, sentAt: new Date() }).where(eq(billingAlerts.key, key));
}

/** Frees a claim whose e-mail could not go out, so the next check or delivery tries again. */
export async function releaseEmailKey(key: string): Promise<void> {
	await db.delete(billingAlerts).where(and(eq(billingAlerts.key, key), isNull(billingAlerts.sentAt)));
}

export async function emailKeySentAt(key: string): Promise<Date | null> {
	const [row] = await db
		.select({ sentAt: billingAlerts.sentAt })
		.from(billingAlerts)
		.where(eq(billingAlerts.key, key))
		.limit(1);
	return row?.sentAt ?? null;
}
