/** The figures of the admin "Payments › Follow-up" page, read from the database only. */

import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { db } from "../db/db";
import { organization, subscription } from "../db/schema";
import { billingBackfillRuns, billingEvents, billingSubscriptionPrices } from "../db/schema-billing";
import { RateBook } from "../revenue/fx";
import { loadReferenceRates } from "../revenue/store";
import { eventsInMode, type LivemodeFilter, lastWebhookEventAt } from "./events";
import {
	type EurEquivalent,
	eurEquivalent,
	isOpenDispute,
	type MonthMovement,
	monthBounds,
	monthMovement,
	mrrByCurrency,
	REVENUE_STATUSES,
	refundsBetween,
	sumByKey,
} from "./metrics";

export type { LivemodeFilter };

const DAY_MS = 86_400_000;
const RENEWAL_WINDOW_DAYS = 30;
const TRIAL_WINDOW_DAYS = 14;
const RATE_LOOKBACK_DAYS = 10;
const LIST_LIMIT = 100;

export const DISPUTE_EVENT_TYPES = [
	"charge.dispute.created",
	"charge.dispute.updated",
	"charge.dispute.closed",
	"charge.dispute.funds_withdrawn",
] as const;

/** One subscription as better-auth keeps it, with what Stripe says it costs when the journal knows. */
export interface SubscriptionRow {
	id: string;
	organizationId: string;
	organizationName: string | null;
	plan: string;
	status: string;
	billingInterval: string | null;
	stripeCustomerId: string | null;
	stripeSubscriptionId: string | null;
	periodEnd: Date | null;
	trialEnd: Date | null;
	cancelAtPeriodEnd: boolean;
	endedAt: Date | null;
	price: typeof billingSubscriptionPrices.$inferSelect | null;
}

/** The mode of subscriptions the journal has no price for, from any event about them. */
async function modesFromEvents(subscriptionIds: readonly string[]): Promise<Map<string, boolean>> {
	if (subscriptionIds.length === 0) return new Map();
	const rows = await db
		.selectDistinctOn([billingEvents.stripeSubscriptionId], {
			id: billingEvents.stripeSubscriptionId,
			livemode: billingEvents.livemode,
		})
		.from(billingEvents)
		.where(inArray(billingEvents.stripeSubscriptionId, [...subscriptionIds]));
	return new Map(rows.flatMap((row) => (row.id ? [[row.id, row.livemode] as const] : [])));
}

/**
 * better-auth's subscription table does not say whether a subscription is test or live, so a row is kept when its
 * stored price or any event about it is in the wanted mode, or when nothing tells (it then shows as unpriced).
 */
async function inMode(rows: SubscriptionRow[], livemode: LivemodeFilter): Promise<SubscriptionRow[]> {
	if (livemode === null) return rows;
	const unknown = rows.flatMap((row) => (!row.price && row.stripeSubscriptionId ? [row.stripeSubscriptionId] : []));
	const fromEvents = await modesFromEvents(unknown);
	return rows.filter((row) => {
		const mode =
			row.price?.livemode ?? (row.stripeSubscriptionId ? fromEvents.get(row.stripeSubscriptionId) : undefined);
		return mode === undefined || mode === livemode;
	});
}

export async function loadSubscriptions(
	organizationId?: string,
	livemode: LivemodeFilter = null,
): Promise<SubscriptionRow[]> {
	const rows = await db
		.select({ sub: subscription, orgName: organization.name, price: billingSubscriptionPrices })
		.from(subscription)
		.leftJoin(organization, eq(organization.id, subscription.referenceId))
		.leftJoin(
			billingSubscriptionPrices,
			eq(billingSubscriptionPrices.stripeSubscriptionId, subscription.stripeSubscriptionId),
		)
		.where(organizationId ? eq(subscription.referenceId, organizationId) : undefined);
	const mapped = rows.map(({ sub, orgName, price }) => ({
		id: sub.id,
		organizationId: sub.referenceId,
		organizationName: orgName,
		plan: sub.plan,
		status: sub.status,
		billingInterval: sub.billingInterval,
		stripeCustomerId: sub.stripeCustomerId,
		stripeSubscriptionId: sub.stripeSubscriptionId,
		periodEnd: sub.periodEnd ?? price?.currentPeriodEnd ?? null,
		trialEnd: sub.trialEnd ?? price?.trialEnd ?? null,
		cancelAtPeriodEnd: sub.cancelAtPeriodEnd ?? false,
		endedAt: sub.endedAt ?? price?.endedAt ?? null,
		price,
	}));
	return inMode(mapped, livemode);
}

/** A price row whose amounts are unknown (lines empty) is no price for the revenue figures. */
export const hasKnownPrice = (row: SubscriptionRow): boolean => Boolean(row.price && row.price.lines.length > 0);

export interface PlanCount {
	plan: string;
	interval: string;
	active: number;
	trialing: number;
	pastDue: number;
}

const STATUS_FIELD: Record<string, keyof Omit<PlanCount, "plan" | "interval">> = {
	active: "active",
	trialing: "trialing",
	past_due: "pastDue",
};

/** "month"/"year" (better-auth) and "monthly"/"annual" (the catalog) read the same. */
export function intervalKey(value: string | null): string {
	if (value === "year" || value === "annual") return "annual";
	if (value === "month" || value === "monthly") return "monthly";
	return "unknown";
}

export function countByPlan(rows: readonly SubscriptionRow[]): PlanCount[] {
	const counts = rows.reduce((map, row) => {
		const field = STATUS_FIELD[row.status];
		if (!field) return map;
		const key = `${row.plan}|${intervalKey(row.billingInterval)}`;
		const current = map.get(key) ?? {
			plan: row.plan,
			interval: intervalKey(row.billingInterval),
			active: 0,
			trialing: 0,
			pastDue: 0,
		};
		return map.set(key, { ...current, [field]: current[field] + 1 });
	}, new Map<string, PlanCount>());
	return [...counts.values()].sort((a, b) => a.plan.localeCompare(b.plan) || a.interval.localeCompare(b.interval));
}

/** Stripe's figure where known; better-auth's status is the one the app enforces, so it wins. */
const pricedSubscriptions = (rows: readonly SubscriptionRow[]) =>
	rows.flatMap((row) =>
		row.price && hasKnownPrice(row)
			? [{ status: row.status, currency: row.price.currency, lines: row.price.lines, discounts: row.price.discounts }]
			: [],
	);

export interface DisputeView {
	disputeId: string;
	status: string | null;
	reason: string | null;
	dueBy: string | null;
	amount: number | null;
	currency: string | null;
	organizationId: string | null;
	organizationName: string | null;
	livemode: boolean;
	updatedAt: string;
}

export async function organizationNames(ids: readonly (string | null)[]): Promise<Map<string, string>> {
	const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
	if (unique.length === 0) return new Map();
	const rows = await db
		.select({ id: organization.id, name: organization.name })
		.from(organization)
		.where(inArray(organization.id, unique));
	return new Map(rows.map((row) => [row.id, row.name]));
}

export async function openDisputes(livemode: LivemodeFilter = null): Promise<DisputeView[]> {
	const latest = await db
		.selectDistinctOn([billingEvents.objectId], {
			objectId: billingEvents.objectId,
			details: billingEvents.details,
			amount: billingEvents.amount,
			currency: billingEvents.currency,
			organizationId: billingEvents.organizationId,
			livemode: billingEvents.livemode,
			at: billingEvents.stripeCreatedAt,
		})
		.from(billingEvents)
		.where(and(inArray(billingEvents.type, [...DISPUTE_EVENT_TYPES]), eventsInMode(livemode)))
		.orderBy(billingEvents.objectId, desc(billingEvents.stripeCreatedAt), desc(billingEvents.receivedAt));
	const open = latest.filter((row) => row.objectId && isOpenDispute(row.details.status));
	const names = await organizationNames(open.map((row) => row.organizationId));
	return open
		.map((row) => ({
			disputeId: row.objectId as string,
			status: row.details.status ?? null,
			reason: row.details.disputeReason ?? null,
			dueBy: row.details.dueBy ?? null,
			amount: row.amount,
			currency: row.currency,
			organizationId: row.organizationId,
			organizationName: row.organizationId ? (names.get(row.organizationId) ?? null) : null,
			livemode: row.livemode,
			updatedAt: row.at.toISOString(),
		}))
		.sort((a, b) => (a.dueBy ?? "9").localeCompare(b.dueBy ?? "9"));
}

async function monthRefunds(from: Date, to: Date, livemode: LivemodeFilter): Promise<Record<string, number>> {
	const chargesInMonth = db
		.select({ id: billingEvents.objectId })
		.from(billingEvents)
		.where(
			and(
				eq(billingEvents.type, "charge.refunded"),
				gte(billingEvents.stripeCreatedAt, from),
				lt(billingEvents.stripeCreatedAt, to),
				eventsInMode(livemode),
			),
		);
	const rows = await db
		.select({
			chargeId: billingEvents.objectId,
			currency: billingEvents.currency,
			amount: billingEvents.amount,
			at: billingEvents.stripeCreatedAt,
		})
		.from(billingEvents)
		.where(and(eq(billingEvents.type, "charge.refunded"), inArray(billingEvents.objectId, chargesInMonth)));
	return refundsBetween(
		rows.flatMap((row) =>
			row.chargeId && row.currency && row.amount !== null
				? [{ chargeId: row.chargeId, currency: row.currency, cumulative: row.amount, at: row.at }]
				: [],
		),
		from,
		to,
	);
}

export interface FailedPayments {
	attempts: number;
	invoices: number;
	byCurrency: Record<string, number>;
}

async function monthFailedPayments(from: Date, to: Date, livemode: LivemodeFilter): Promise<FailedPayments> {
	const rows = await db
		.select({ invoiceId: billingEvents.objectId, amount: billingEvents.amount, currency: billingEvents.currency })
		.from(billingEvents)
		.where(
			and(
				eq(billingEvents.type, "invoice.payment_failed"),
				gte(billingEvents.stripeCreatedAt, from),
				lt(billingEvents.stripeCreatedAt, to),
				eventsInMode(livemode),
			),
		);
	const latestByInvoice = new Map(rows.map((row) => [row.invoiceId ?? "", row]));
	const byCurrency = sumByKey(
		[...latestByInvoice.values()].flatMap(
			(row): Array<[string, number]> => (row.currency && row.amount !== null ? [[row.currency, row.amount]] : []),
		),
	);
	return { attempts: rows.length, invoices: latestByInvoice.size, byCurrency };
}

export interface DunningView {
	organizationId: string;
	organizationName: string | null;
	plan: string;
	status: string;
	attemptCount: number | null;
	nextPaymentAttempt: string | null;
	amount: number | null;
	currency: string | null;
	lastFailureAt: string | null;
}

async function dunningInProgress(rows: readonly SubscriptionRow[]): Promise<DunningView[]> {
	const late = rows.filter((row) => row.status === "past_due" || row.status === "unpaid");
	const ids = late.flatMap((row) => (row.stripeSubscriptionId ? [row.stripeSubscriptionId] : []));
	const failures = ids.length
		? await db
				.selectDistinctOn([billingEvents.stripeSubscriptionId], {
					subscriptionId: billingEvents.stripeSubscriptionId,
					details: billingEvents.details,
					amount: billingEvents.amount,
					currency: billingEvents.currency,
					at: billingEvents.stripeCreatedAt,
				})
				.from(billingEvents)
				.where(and(eq(billingEvents.type, "invoice.payment_failed"), inArray(billingEvents.stripeSubscriptionId, ids)))
				.orderBy(
					billingEvents.stripeSubscriptionId,
					desc(billingEvents.stripeCreatedAt),
					desc(billingEvents.receivedAt),
				)
		: [];
	const bySubscription = new Map(failures.map((failure) => [failure.subscriptionId, failure]));
	return late.map((row) => {
		const failure = bySubscription.get(row.stripeSubscriptionId);
		return {
			organizationId: row.organizationId,
			organizationName: row.organizationName,
			plan: row.plan,
			status: row.status,
			attemptCount: failure?.details.attemptCount ?? null,
			nextPaymentAttempt: failure?.details.nextPaymentAttempt ?? null,
			amount: failure?.amount ?? null,
			currency: failure?.currency ?? null,
			lastFailureAt: failure?.at.toISOString() ?? null,
		};
	});
}

export interface UpcomingView {
	organizationId: string;
	organizationName: string | null;
	plan: string;
	interval: string;
	at: string;
	/** What the next invoice should be before tax and prorations, from the stored prices; null when unknown. */
	amount: number | null;
	currency: string | null;
}

function nextInvoiceAmount(row: SubscriptionRow): number | null {
	if (!row.price || !hasKnownPrice(row)) return null;
	return row.price.lines.reduce((sum, line) => sum + line.unitAmount * line.quantity, 0);
}

function upcoming(rows: readonly SubscriptionRow[], pick: (row: SubscriptionRow) => Date | null): UpcomingView[] {
	return rows
		.flatMap((row) => {
			const at = pick(row);
			if (!at) return [];
			return [
				{
					organizationId: row.organizationId,
					organizationName: row.organizationName,
					plan: row.plan,
					interval: intervalKey(row.billingInterval),
					at: at.toISOString(),
					amount: nextInvoiceAmount(row),
					currency: row.price?.currency ?? null,
				},
			];
		})
		.sort((a, b) => a.at.localeCompare(b.at))
		.slice(0, LIST_LIMIT);
}

const inWindow = (date: Date | null, now: Date, days: number) =>
	date !== null && date >= now && date.getTime() <= now.getTime() + days * DAY_MS ? date : null;

export interface BillingDashboard {
	generatedAt: string;
	month: { from: string; to: string };
	mrr: Record<string, number>;
	mrrEur: EurEquivalent;
	revenueSubscriptions: number;
	/** Subscriptions bringing revenue whose price the journal does not know yet: left out of the MRR. */
	unpricedSubscriptions: number;
	/** Subscriptions bringing revenue whose period ended over a day ago: the renewal never reached the app. */
	overdueRenewals: number;
	plans: PlanCount[];
	movement: MonthMovement;
	failed: FailedPayments;
	dunning: DunningView[];
	refunds: Record<string, number>;
	disputes: DisputeView[];
	renewals: UpcomingView[];
	trialsEnding: UpcomingView[];
	lastWebhookAt: string | null;
	lastBackfill: {
		at: string;
		finished: boolean;
		inserted: number;
		read: number;
		subscriptionsSynced: number;
		error: string | null;
	} | null;
}

async function lastBackfillRun(): Promise<BillingDashboard["lastBackfill"]> {
	const [run] = await db.select().from(billingBackfillRuns).orderBy(desc(billingBackfillRuns.startedAt)).limit(1);
	return run
		? {
				at: run.startedAt.toISOString(),
				finished: run.finishedAt !== null,
				inserted: run.inserted,
				read: run.read,
				subscriptionsSynced: run.subscriptionsSynced,
				error: run.error,
			}
		: null;
}

const dayString = (date: Date) => date.toISOString().slice(0, "yyyy-mm-dd".length);

async function eurBook(now: Date): Promise<RateBook> {
	const from = new Date(now.getTime() - RATE_LOOKBACK_DAYS * DAY_MS);
	const to = new Date(now.getTime() + DAY_MS);
	return new RateBook(await loadReferenceRates(dayString(from), dayString(to)));
}

const isOverdue = (row: SubscriptionRow, now: Date) =>
	REVENUE_STATUSES.has(row.status) && row.periodEnd !== null && row.periodEnd.getTime() < now.getTime() - DAY_MS;

/** `livemode`: the mode of the server's Stripe key, so test and live figures never mix; null for both. */
export async function billingDashboard(now = new Date(), livemode: LivemodeFilter = null): Promise<BillingDashboard> {
	const { from, to } = monthBounds(now);
	const rows = await loadSubscriptions(undefined, livemode);
	const revenueRows = rows.filter((row) => REVENUE_STATUSES.has(row.status));
	const mrr = mrrByCurrency(pricedSubscriptions(rows), now);
	const [failed, refunds, disputes, dunning, lastWebhookAt, lastBackfill, book] = await Promise.all([
		monthFailedPayments(from, to, livemode),
		monthRefunds(from, to, livemode),
		openDisputes(livemode),
		dunningInProgress(rows),
		lastWebhookEventAt(livemode),
		lastBackfillRun(),
		eurBook(now),
	]);
	return {
		generatedAt: now.toISOString(),
		month: { from: from.toISOString(), to: to.toISOString() },
		mrr,
		mrrEur: eurEquivalent(mrr, book, dayString(now)),
		revenueSubscriptions: revenueRows.length,
		unpricedSubscriptions: revenueRows.filter((row) => !hasKnownPrice(row)).length,
		overdueRenewals: rows.filter((row) => isOverdue(row, now)).length,
		plans: countByPlan(rows),
		movement: monthMovement(
			rows.map((row) => ({
				status: row.status,
				startedAt: row.price?.startedAt ?? null,
				endedAt: row.endedAt,
				trialEnd: row.trialEnd,
			})),
			from,
			to,
		),
		failed,
		dunning,
		refunds,
		disputes,
		renewals: upcoming(
			rows.filter((row) => row.status === "active" && !row.cancelAtPeriodEnd),
			(row) => inWindow(row.periodEnd, now, RENEWAL_WINDOW_DAYS),
		),
		trialsEnding: upcoming(
			rows.filter((row) => row.status === "trialing"),
			(row) => inWindow(row.trialEnd, now, TRIAL_WINDOW_DAYS),
		),
		lastWebhookAt: lastWebhookAt?.toISOString() ?? null,
		lastBackfill,
	};
}

/** Subscriptions running now, and those whose renewal is over a day late, for the silence alert. */
export async function revenueCounts(
	now: Date,
	livemode: LivemodeFilter,
): Promise<{ running: number; overdueRenewals: number }> {
	const rows = await loadSubscriptions(undefined, livemode);
	return {
		running: rows.filter((row) => REVENUE_STATUSES.has(row.status) || row.status === "trialing").length,
		overdueRenewals: rows.filter((row) => isOverdue(row, now)).length,
	};
}
