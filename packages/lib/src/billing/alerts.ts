/**
 * What the operator should hear about: an open dispute, a burst of failed payments, or Stripe gone quiet while
 * subscriptions are running (the webhook is probably broken). Each alert has a key and goes out once.
 */

import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "../db/db";
import { billingAlerts } from "../db/schema-billing";
import { countOverdueRenewals, countRevenueSubscriptions, type DisputeView, openDisputes } from "./dashboard";
import { countEventsSince, lastWebhookEventAt } from "./events";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const DEFAULT_BURST_THRESHOLD = 3;
const DEFAULT_BURST_HOURS = 24;
/** A small book can go days without an event; a week of silence with live subscriptions is not normal. */
const DEFAULT_SILENCE_DAYS = 7;

export interface AlertConfig {
	burstThreshold: number;
	burstHours: number;
	silenceDays: number;
}

const positive = (value: string | undefined, fallback: number) => {
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export function alertConfig(env: Record<string, string | undefined> = process.env): AlertConfig {
	return {
		burstThreshold: positive(env.BILLING_FAILED_BURST_THRESHOLD, DEFAULT_BURST_THRESHOLD),
		burstHours: positive(env.BILLING_FAILED_BURST_HOURS, DEFAULT_BURST_HOURS),
		silenceDays: positive(env.BILLING_SILENCE_DAYS, DEFAULT_SILENCE_DAYS),
	};
}

export type BillingAlert =
	| { kind: "dispute"; key: string; dispute: DisputeView }
	| { kind: "failed-burst"; key: string; failures: number; hours: number }
	| {
			kind: "silence";
			key: string;
			lastEventAt: string | null;
			subscriptions: number;
			days: number;
			overdueRenewals: number;
	  };

export interface AlertSignals {
	disputes: readonly DisputeView[];
	recentFailures: number;
	lastWebhookAt: Date | null;
	runningSubscriptions: number;
	/** Subscriptions whose period ended over a day ago without the renewal reaching the app. */
	overdueRenewals: number;
}

/** The alerts the signals call for; the caller drops those already sent. */
export function alertsFor(signals: AlertSignals, config: AlertConfig, now: Date): BillingAlert[] {
	const disputes: BillingAlert[] = signals.disputes.map((dispute) => ({
		kind: "dispute",
		key: `dispute:${dispute.disputeId}`,
		dispute,
	}));
	const burst: BillingAlert[] =
		signals.recentFailures >= config.burstThreshold
			? [
					{
						kind: "failed-burst",
						// One per window: a burst that lasts all day is reported once, a new one tomorrow again.
						key: `failed-burst:${Math.floor(now.getTime() / (config.burstHours * HOUR_MS))}`,
						failures: signals.recentFailures,
						hours: config.burstHours,
					},
				]
			: [];
	const quietSince = signals.lastWebhookAt ? now.getTime() - signals.lastWebhookAt.getTime() : Number.POSITIVE_INFINITY;
	const silent = signals.runningSubscriptions > 0 && quietSince > config.silenceDays * DAY_MS;
	const silence: BillingAlert[] = silent
		? [
				{
					kind: "silence",
					// Keyed on the last event, so one silent stretch is reported once.
					key: `silence:${signals.lastWebhookAt?.toISOString() ?? "never"}`,
					lastEventAt: signals.lastWebhookAt?.toISOString() ?? null,
					subscriptions: signals.runningSubscriptions,
					days: config.silenceDays,
					overdueRenewals: signals.overdueRenewals,
				},
			]
		: [];
	return [...disputes, ...burst, ...silence];
}

export async function currentSignals(config: AlertConfig, now: Date): Promise<AlertSignals> {
	const [disputes, recentFailures, lastWebhookAt, runningSubscriptions, overdueRenewals] = await Promise.all([
		openDisputes(),
		countEventsSince("invoice.payment_failed", new Date(now.getTime() - config.burstHours * HOUR_MS)),
		lastWebhookEventAt(),
		countRevenueSubscriptions(),
		countOverdueRenewals(new Date(now.getTime() - DAY_MS)),
	]);
	return { disputes, recentFailures, lastWebhookAt, runningSubscriptions, overdueRenewals };
}

/** Alerts not yet sent. One whose e-mail could not go out stays pending and is tried again. */
export async function unsentAlerts(alerts: readonly BillingAlert[]): Promise<BillingAlert[]> {
	if (alerts.length === 0) return [];
	const sent = await db
		.select({ key: billingAlerts.key })
		.from(billingAlerts)
		.where(
			and(
				inArray(
					billingAlerts.key,
					alerts.map((alert) => alert.key),
				),
				isNotNull(billingAlerts.sentAt),
			),
		);
	const sentKeys = new Set(sent.map((row) => row.key));
	return alerts.filter((alert) => !sentKeys.has(alert.key));
}

export async function markAlertSent(alert: BillingAlert, recipients: number): Promise<void> {
	await db
		.insert(billingAlerts)
		.values({ key: alert.key, kind: alert.kind, recipients, sentAt: new Date() })
		.onConflictDoUpdate({ target: billingAlerts.key, set: { recipients, sentAt: new Date() } });
}

export async function alertSentAt(key: string): Promise<Date | null> {
	const [row] = await db
		.select({ sentAt: billingAlerts.sentAt })
		.from(billingAlerts)
		.where(eq(billingAlerts.key, key))
		.limit(1);
	return row?.sentAt ?? null;
}
