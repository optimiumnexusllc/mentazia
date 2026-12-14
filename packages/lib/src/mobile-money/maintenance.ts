/**
 * What the worker does on a schedule: ask providers about payments not settled
 * yet (a webhook can be lost, a customer can close the page, a failed attempt can
 * be followed by a paid one on the same page), expire the ones that never went
 * through, follow refunds, start a prepaid period early when the card
 * subscription it waited for was cancelled early, and find the e-mails that are due. Every notice is claimed
 * with a conditional update before it is sent, so two workers never send it twice.
 */

import { PREPAID_REMINDER_DAYS, prepaidGraceEndsAt } from "@workspace/config/mobile-money";
import { and, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { db } from "../db/db";
import { subscription } from "../db/schema";
import { mobileMoneyPayments, mobileMoneyWebhookReceipts, prepaidPlans } from "../db/schema-mobile-money";
import { selectRelevantSubscription } from "../entitlements/service";
import { refreshProviderAccount } from "./config-store";
import { journal } from "./journal";
import {
	cardStillBilling,
	confirmPayment,
	lockOrganizationPeriod,
	type PaymentRow,
	PENDING_WINDOW_MS,
} from "./payments";
import { trackRefunds } from "./refunds";
import type { FetchLike } from "./types";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const RECHECK_MINUTES = 5;
const RETENTION_DAYS = 90;
const FRESHNESS_DAYS = 3;
const RECHECK_AFTER_MS = RECHECK_MINUTES * MINUTE_MS;
const BATCH = 50;
/** Webhook digests older than this cannot be replayed usefully: the payment was settled long ago. */
const RECEIPT_RETENTION_MS = RETENTION_DAYS * DAY_MS;
/** A notice that should have gone out longer ago than this is skipped, not sent late. */
const NOTICE_FRESHNESS_MS = FRESHNESS_DAYS * DAY_MS;
const RECEIPT_FRESHNESS_MS = FRESHNESS_DAYS * DAY_MS;

export interface ReconcileResult {
	checked: number;
	activated: number;
	failed: number;
	expired: number;
	errors: number;
	refunds: number;
	rescheduled: number;
}

export async function reconcilePending(options: { now?: Date; fetchImpl?: FetchLike } = {}): Promise<ReconcileResult> {
	const now = options.now ?? new Date();
	const windowStart = new Date(now.getTime() - PENDING_WINDOW_MS);
	const due = await db
		.select({ id: mobileMoneyPayments.id })
		.from(mobileMoneyPayments)
		.where(
			and(
				or(
					eq(mobileMoneyPayments.status, "pending"),
					// A failed attempt can be followed by a paid one on the same page: asked again for two days.
					and(
						inArray(mobileMoneyPayments.status, ["failed", "expired"]),
						isNotNull(mobileMoneyPayments.paymentUrl),
						gte(mobileMoneyPayments.createdAt, windowStart),
					),
				),
				or(
					isNull(mobileMoneyPayments.lastCheckedAt),
					lt(mobileMoneyPayments.lastCheckedAt, new Date(now.getTime() - RECHECK_AFTER_MS)),
				),
			),
		)
		// Never-checked first, then the longest unchecked: one stuck payment cannot hold up the batch.
		.orderBy(sql`${mobileMoneyPayments.lastCheckedAt} asc nulls first`, mobileMoneyPayments.createdAt)
		.limit(BATCH);

	const empty: ReconcileResult = {
		checked: 0,
		activated: 0,
		failed: 0,
		expired: 0,
		errors: 0,
		refunds: 0,
		rescheduled: 0,
	};
	// One payment at a time: providers rate-limit, and nothing here is urgent.
	const result = await due.reduce(
		async (previous, { id }) => tally(await previous, id, now, windowStart, options.fetchImpl),
		Promise.resolve(empty),
	);
	const refunds = await trackRefunds({ now, fetchImpl: options.fetchImpl });
	await refreshAccounts(now, options.fetchImpl);
	const rescheduled = await startOrphanedPeriods(now);
	await db
		.delete(mobileMoneyWebhookReceipts)
		.where(lt(mobileMoneyWebhookReceipts.receivedAt, new Date(now.getTime() - RECEIPT_RETENTION_MS)));
	return { ...result, refunds, rescheduled };
}

/** Keeps pawaPay's countries, limits and wallet availability current; an unreachable API keeps the last known state. */
async function refreshAccounts(now: Date, fetchImpl: FetchLike | undefined): Promise<void> {
	try {
		await refreshProviderAccount("pawapay", { now, fetchImpl });
	} catch (error) {
		console.error("[mobile-money] pawaPay account refresh failed", error instanceof Error ? error.message : error);
	}
}

/**
 * A prepaid period scheduled to start when a card subscription ends, whose card
 * subscription was cancelled before that: it starts now, with the same length,
 * so the organization is never left without the plan it paid for.
 */
export async function startOrphanedPeriods(now = new Date()): Promise<number> {
	const scheduled = await db
		.select({ organizationId: prepaidPlans.organizationId })
		.from(prepaidPlans)
		.where(gt(prepaidPlans.periodStart, now));
	const moved = await Promise.all(scheduled.map(({ organizationId }) => startEarly(organizationId, now)));
	return moved.filter(Boolean).length;
}

async function startEarly(organizationId: string, now: Date): Promise<boolean> {
	return db.transaction(async (tx) => {
		await lockOrganizationPeriod(tx, organizationId);
		const [row] = await tx.select().from(prepaidPlans).where(eq(prepaidPlans.organizationId, organizationId));
		if (!row || row.periodStart.getTime() <= now.getTime()) return false;
		const cards = await tx.select().from(subscription).where(eq(subscription.referenceId, organizationId));
		if (cardStillBilling(selectRelevantSubscription(cards))) return false;
		const periodEnd = new Date(row.periodEnd.getTime() - (row.periodStart.getTime() - now.getTime()));
		await tx
			.update(prepaidPlans)
			.set({ periodStart: now, periodEnd, anchorDay: periodEnd.getUTCDate() })
			.where(eq(prepaidPlans.organizationId, organizationId));
		await journal(
			{
				kind: "period_rescheduled",
				actor: "worker",
				organizationId,
				detail: {
					before: { periodStart: row.periodStart.toISOString(), periodEnd: row.periodEnd.toISOString() },
					after: { periodStart: now.toISOString(), periodEnd: periodEnd.toISOString() },
				},
			},
			tx,
		);
		return true;
	});
}

async function tally(
	result: ReconcileResult,
	paymentId: string,
	now: Date,
	windowStart: Date,
	fetchImpl: FetchLike | undefined,
): Promise<ReconcileResult> {
	const outcome = await confirmPayment(paymentId, { actor: "worker", fetchImpl, now });
	const stale = outcome?.state === "pending" && outcome.payment.createdAt < windowStart;
	const expired = stale && outcome ? await expire(outcome.payment) : false;
	return {
		...result,
		checked: result.checked + 1,
		activated: result.activated + (outcome?.state === "activated" ? 1 : 0),
		failed: result.failed + (outcome?.state === "failed" ? 1 : 0),
		expired: result.expired + (expired ? 1 : 0),
		errors: result.errors + (outcome?.state === "error" ? 1 : 0),
	};
}

async function expire(payment: PaymentRow): Promise<boolean> {
	const [row] = await db
		.update(mobileMoneyPayments)
		.set({ status: "expired", failureReason: "no_confirmation" })
		.where(and(eq(mobileMoneyPayments.id, payment.id), eq(mobileMoneyPayments.status, "pending")))
		.returning({ id: mobileMoneyPayments.id });
	if (row) await journal({ kind: "expired", actor: "worker", provider: payment.provider, paymentId: payment.id });
	return Boolean(row);
}

export type NoticeKind = "reminder-7" | "reminder-1" | "ended";

export interface DueNotice {
	organizationId: string;
	kind: NoticeKind;
	plan: string;
	periodEnd: Date;
}

const NOTICE_COLUMN = {
	"reminder-7": prepaidPlans.reminder7SentFor,
	"reminder-1": prepaidPlans.reminder1SentFor,
	ended: prepaidPlans.endedNoticeSentFor,
} as const;

const NOTICE_KEY = {
	"reminder-7": "reminder7SentFor",
	"reminder-1": "reminder1SentFor",
	ended: "endedNoticeSentFor",
} as const;

const [WEEK_DAYS, LAST_DAY] = PREPAID_REMINDER_DAYS;

/** The single notice due for a period now, if any: the most urgent one wins. */
export function noticeFor(periodEnd: Date, now: Date): NoticeKind | null {
	const left = periodEnd.getTime() - now.getTime();
	const graceEnd = prepaidGraceEndsAt(periodEnd).getTime();
	if (now.getTime() > graceEnd) return now.getTime() - graceEnd <= NOTICE_FRESHNESS_MS ? "ended" : null;
	if (left <= 0) return null;
	if (left <= LAST_DAY * DAY_MS) return "reminder-1";
	if (left <= WEEK_DAYS * DAY_MS) return "reminder-7";
	return null;
}

/** Claims the notices due now; the caller sends them and calls `releaseNotice` if a send fails. */
export async function claimDueNotices(now = new Date()): Promise<DueNotice[]> {
	const horizon = new Date(now.getTime() + WEEK_DAYS * DAY_MS);
	const oldest = new Date(now.getTime() - NOTICE_FRESHNESS_MS - prepaidGraceEndsAt(new Date(0)).getTime());
	const rows = await db
		.select()
		.from(prepaidPlans)
		.where(and(lte(prepaidPlans.periodEnd, horizon), gte(prepaidPlans.periodEnd, oldest)));
	const due = rows
		.map((row) => ({ row, kind: noticeFor(row.periodEnd, now) }))
		.filter((entry): entry is { row: typeof entry.row; kind: NoticeKind } => entry.kind !== null)
		.filter(({ row, kind }) => row[NOTICE_KEY[kind]]?.getTime() !== row.periodEnd.getTime());
	const claimed = await Promise.all(due.map(({ row, kind }) => claimNotice(row.organizationId, kind, row.periodEnd)));
	return due
		.filter((_, index) => claimed[index])
		.map(({ row, kind }) => ({ organizationId: row.organizationId, kind, plan: row.plan, periodEnd: row.periodEnd }));
}

async function claimNotice(organizationId: string, kind: NoticeKind, periodEnd: Date): Promise<boolean> {
	const column = NOTICE_COLUMN[kind];
	const [row] = await db
		.update(prepaidPlans)
		.set({ [NOTICE_KEY[kind]]: periodEnd })
		.where(
			and(
				eq(prepaidPlans.organizationId, organizationId),
				eq(prepaidPlans.periodEnd, periodEnd),
				or(isNull(column), sql`${column} <> ${periodEnd}`),
			),
		)
		.returning({ organizationId: prepaidPlans.organizationId });
	return Boolean(row);
}

export async function releaseNotice(notice: DueNotice): Promise<void> {
	await db
		.update(prepaidPlans)
		.set({ [NOTICE_KEY[notice.kind]]: null })
		.where(eq(prepaidPlans.organizationId, notice.organizationId));
}

/** Paid subscription payments whose receipt has not gone out yet, claimed for sending. */
export async function claimUnsentReceipts(now = new Date()): Promise<PaymentRow[]> {
	return db
		.update(mobileMoneyPayments)
		.set({ receiptSentAt: now })
		.where(
			and(
				eq(mobileMoneyPayments.status, "succeeded"),
				eq(mobileMoneyPayments.purpose, "subscription"),
				isNull(mobileMoneyPayments.receiptSentAt),
				gte(mobileMoneyPayments.activatedAt, new Date(now.getTime() - RECEIPT_FRESHNESS_MS)),
			),
		)
		.returning();
}

export async function claimReceipt(paymentId: string, now = new Date()): Promise<PaymentRow | null> {
	const [row] = await db
		.update(mobileMoneyPayments)
		.set({ receiptSentAt: now })
		.where(
			and(
				eq(mobileMoneyPayments.id, paymentId),
				eq(mobileMoneyPayments.status, "succeeded"),
				eq(mobileMoneyPayments.purpose, "subscription"),
				isNull(mobileMoneyPayments.receiptSentAt),
			),
		)
		.returning();
	return row ?? null;
}

export async function releaseReceipt(paymentId: string): Promise<void> {
	await db.update(mobileMoneyPayments).set({ receiptSentAt: null }).where(eq(mobileMoneyPayments.id, paymentId));
}
