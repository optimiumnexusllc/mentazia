/**
 * Refunds, and what they take back. A refund request whose answer is lost (a
 * timeout, an unreadable reply) may have gone through, so the payment is then
 * "refund_unknown": the next attempt first asks Flutterwave which refunds the
 * transaction already has, and the worker does the same, then follows each
 * accepted refund until it is paid out. Each change of status is a conditional
 * update, and the period is shortened at most once per payment (revoked_at).
 *
 * What a refund takes back is the value the payment granted (time on its plan,
 * recorded when it was activated), converted to the plan running now: twelve
 * months of Agency are not twelve months of Starter.
 */

import { addMonths, convertDuration, type MobileMoneyProviderId } from "@workspace/config/mobile-money";
import { isPaidPlanKey } from "@workspace/config/plans";
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "../db/db";
import type { DbConnection } from "../db/db-connection";
import { mobileMoneyPayments, prepaidPlans } from "../db/schema-mobile-money";
import { accountProblem, type LoadedProvider, providerClient } from "./config-store";
import { journal } from "./journal";
import { lockOrganizationPeriod, type PaymentRow } from "./payments";
import type { FetchLike, MobileMoneyProvider, RefundState } from "./types";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const IN_FLIGHT_MINUTES = 2;
const TRACK_MINUTES = 30;
const BATCH = 20;
/** A request sent this recently may still be waiting for its answer: the worker leaves it alone. */
const IN_FLIGHT_MS = IN_FLIGHT_MINUTES * MINUTE_MS;
const TRACK_EVERY_MS = TRACK_MINUTES * MINUTE_MS;

type PrepaidRow = typeof prepaidPlans.$inferSelect;

export function refundSupported(provider: string): boolean {
	return provider === "flutterwave" || provider === "pawapay";
}

export type RefundOutcome = { ok: true; status: string } | { ok: false; error: string };

async function loadPayment(paymentId: string): Promise<PaymentRow> {
	const [row] = await db.select().from(mobileMoneyPayments).where(eq(mobileMoneyPayments.id, paymentId));
	if (!row) throw new Error("payment_not_found");
	return row;
}

/** How long to take off the running period for this payment, or null when it cannot be worked out. */
export function valueToTakeBack(
	payment: Pick<PaymentRow, "plan" | "months" | "grantedMs">,
	current: Pick<PrepaidRow, "plan" | "periodEnd">,
): number | null {
	const plan = payment.plan ?? "";
	if (!isPaidPlanKey(plan) || !isPaidPlanKey(current.plan)) return null;
	if (payment.grantedMs !== null) return convertDuration(payment.grantedMs, plan, current.plan);
	// Paid before the value was recorded: months can only be counted back on the same plan.
	if (plan === current.plan && payment.months) {
		return current.periodEnd.getTime() - addMonths(current.periodEnd, -payment.months).getTime();
	}
	return null;
}

/** The end of the period once this payment is taken back; never before now. */
export function periodEndAfterRevoke(
	payment: Pick<PaymentRow, "plan" | "months" | "grantedMs">,
	current: Pick<PrepaidRow, "plan" | "periodEnd">,
	now: Date,
	until?: Date | null,
): Date | null {
	const end = current.periodEnd.getTime();
	if (until) return new Date(Math.max(now.getTime(), Math.min(until.getTime(), end)));
	const take = valueToTakeBack(payment, current);
	return take === null ? null : new Date(Math.max(now.getTime(), end - take));
}

async function currentPeriod(conn: DbConnection, organizationId: string): Promise<PrepaidRow | null> {
	const [row] = await conn.select().from(prepaidPlans).where(eq(prepaidPlans.organizationId, organizationId));
	return row ?? null;
}

/** Why the period cannot be shortened automatically, checked before any money moves. */
async function revokeProblem(payment: PaymentRow, until: Date | null | undefined): Promise<string | null> {
	if (!payment.organizationId || payment.purpose !== "subscription" || payment.revokedAt || until) return null;
	const current = await currentPeriod(db, payment.organizationId);
	if (!current) return null;
	return valueToTakeBack(payment, current) === null ? "revoke_needs_end_date" : null;
}

type Revoked = { before: Date; after: Date } | { skipped: string } | null;

/** Shortens the period once for this payment, inside the caller's transaction. */
async function revokePeriod(tx: DbConnection, payment: PaymentRow, now: Date): Promise<Revoked> {
	if (!payment.refundRevoke || !payment.organizationId || payment.purpose !== "subscription") return null;
	const [marked] = await tx
		.update(mobileMoneyPayments)
		.set({ revokedAt: now })
		.where(and(eq(mobileMoneyPayments.id, payment.id), isNull(mobileMoneyPayments.revokedAt)))
		.returning({ id: mobileMoneyPayments.id });
	if (!marked) return null;
	await lockOrganizationPeriod(tx, payment.organizationId);
	const current = await currentPeriod(tx, payment.organizationId);
	if (!current) return null;
	const periodEnd = periodEndAfterRevoke(payment, current, now, payment.refundRevokeUntil);
	if (!periodEnd) {
		// The plan changed since a request that could be computed: nothing is guessed.
		await tx.update(mobileMoneyPayments).set({ revokedAt: null }).where(eq(mobileMoneyPayments.id, payment.id));
		return { skipped: "revoke_needs_end_date" };
	}
	const periodStart = new Date(Math.min(current.periodStart.getTime(), periodEnd.getTime()));
	await tx
		.update(prepaidPlans)
		.set({ periodEnd, periodStart })
		.where(eq(prepaidPlans.organizationId, payment.organizationId));
	await tx
		.update(mobileMoneyPayments)
		.set({
			revokedMs: current.periodEnd.getTime() - periodEnd.getTime(),
			revokedPlan: current.plan,
			revokeRestoredAt: null,
		})
		.where(eq(mobileMoneyPayments.id, payment.id));
	return { before: current.periodEnd, after: periodEnd };
}

type Restored = { before: Date; after: Date } | { skipped: string } | null;

/**
 * The provider failed a refund it had accepted: the customer kept the money's
 * worth, so the time taken back when it was accepted is given back, once
 * (revoked_at is cleared under the organization's lock, and a new refund takes it again).
 */
async function restorePeriod(tx: DbConnection, payment: PaymentRow, now: Date): Promise<Restored> {
	if (!payment.revokedAt || !payment.organizationId) return null;
	await lockOrganizationPeriod(tx, payment.organizationId);
	const current = await currentPeriod(tx, payment.organizationId);
	const taken = payment.revokedMs;
	const takenOn = payment.revokedPlan ?? "";
	if (!current || taken === null || !isPaidPlanKey(takenOn) || !isPaidPlanKey(current.plan)) {
		return { skipped: "restore_needs_admin" };
	}
	const [cleared] = await tx
		.update(mobileMoneyPayments)
		.set({ revokedAt: null, revokedMs: null, revokedPlan: null, revokeRestoredAt: now })
		.where(and(eq(mobileMoneyPayments.id, payment.id), isNotNull(mobileMoneyPayments.revokedAt)))
		.returning({ id: mobileMoneyPayments.id });
	if (!cleared) return null;
	const periodEnd = new Date(current.periodEnd.getTime() + convertDuration(taken, takenOn, current.plan));
	await tx.update(prepaidPlans).set({ periodEnd }).where(eq(prepaidPlans.organizationId, payment.organizationId));
	return { before: current.periodEnd, after: periodEnd };
}

function restoredDetail(restored: Restored): Record<string, unknown> {
	if (!restored) return { restored: false };
	if ("skipped" in restored) return { restored: false, restoreSkipped: restored.skipped };
	return {
		restored: true,
		before: { periodEnd: restored.before.toISOString() },
		after: { periodEnd: restored.after.toISOString() },
	};
}

function revokedDetail(revoked: Revoked): Record<string, unknown> {
	if (!revoked) return { revoked: false };
	if ("skipped" in revoked) return { revoked: false, revokeSkipped: revoked.skipped };
	return {
		revoked: true,
		before: { periodEnd: revoked.before.toISOString() },
		after: { periodEnd: revoked.after.toISOString() },
	};
}

/**
 * Records a refund the provider accepted (or the administrator made by hand), and
 * takes back what the payment granted if that was asked. Only the caller whose
 * conditional update matches does anything.
 */
async function settleRefund(input: {
	paymentId: string;
	from: string[];
	state: { refundReference: string | null; status: "refunded" | "refund_pending" };
	actor: string;
	kind: "refunded" | "refund_found" | "refund_recorded";
	now: Date;
	extra?: Partial<Pick<PaymentRow, "refundRevoke" | "refundRevokeUntil" | "refundRequestedAt">>;
}): Promise<boolean> {
	return db.transaction(async (tx) => {
		const [row] = await tx
			.update(mobileMoneyPayments)
			.set({
				...input.extra,
				status: input.state.status,
				refundReference: input.state.refundReference,
				refundedAt: input.state.status === "refunded" ? input.now : null,
			})
			.where(and(eq(mobileMoneyPayments.id, input.paymentId), inArray(mobileMoneyPayments.status, input.from)))
			.returning();
		if (!row) return false;
		const revoked = await revokePeriod(tx, row, input.now);
		await journal(
			{
				kind: input.kind,
				actor: input.actor,
				provider: row.provider,
				paymentId: row.id,
				organizationId: row.organizationId,
				detail: { status: input.state.status, refundReference: input.state.refundReference, ...revokedDetail(revoked) },
			},
			tx,
		);
		return true;
	});
}

/**
 * A refund the provider already has for this payment, if any: Flutterwave lists
 * them by transaction, pawaPay is asked about our refund id. Throws when it cannot be asked.
 */
async function existingRefund(
	client: MobileMoneyProvider,
	payment: PaymentRow,
	now: Date,
): Promise<RefundState | null> {
	const byOurId = Boolean(client.newRefundId);
	if (!client.findRefunds || (!byOurId && !payment.providerTransactionId)) {
		throw new Error("refund_lookup_unavailable");
	}
	const since = new Date((payment.activatedAt ?? payment.createdAt).getTime() - DAY_MS);
	const refunds = await client.findRefunds({
		providerTransactionId: payment.providerTransactionId,
		refundReference: byOurId ? payment.refundReference : null,
		since,
		until: new Date(now.getTime() + DAY_MS),
	});
	return refunds.find((refund) => refund.status !== "failed") ?? null;
}

function accepted(state: RefundState): { status: "refunded" | "refund_pending"; refundReference: string } {
	return {
		status: state.status === "refunded" ? "refunded" : "refund_pending",
		refundReference: state.refundReference,
	};
}

const REFUNDABLE = ["succeeded", "refund_unknown", "refund_failed"];

/** pawaPay refunds by our own payment reference; Flutterwave needs its transaction id. */
async function refundClient(row: PaymentRow, fetchImpl: FetchLike | undefined): Promise<LoadedProvider | null> {
	if (!refundSupported(row.provider)) return null;
	const loaded = await providerClient(row.provider as MobileMoneyProviderId, fetchImpl);
	if (!loaded || (!loaded.client.newRefundId && !row.providerTransactionId)) return null;
	return loaded;
}

/** Our refund id, kept before the request: a request whose answer was lost is sent again under the same id. */
function refundIdFor(client: MobileMoneyProvider, row: PaymentRow): string | undefined {
	if (!client.newRefundId) return undefined;
	return row.status === "refund_unknown" && row.refundReference ? row.refundReference : client.newRefundId();
}

/** Before sending again a request whose answer was lost, the refund it may have made is looked up and adopted. */
async function adoptExistingRefund(
	client: MobileMoneyProvider,
	row: PaymentRow,
	actor: string,
	now: Date,
	extra: Partial<Pick<PaymentRow, "refundRevoke" | "refundRevokeUntil">>,
): Promise<RefundOutcome | null> {
	let found: RefundState | null;
	try {
		found = await existingRefund(client, row, now);
	} catch {
		return { ok: false, error: "refund_lookup_failed" };
	}
	if (!found) return null;
	const state = accepted(found);
	await settleRefund({ paymentId: row.id, from: ["refund_unknown"], state, actor, kind: "refund_found", now, extra });
	return { ok: true, status: state.status };
}

/**
 * Refunds through the provider's API. The claim (to refund_unknown, with the
 * time of the request) is the guard against a double click or a second
 * administrator; a payment whose last request went unanswered is looked up
 * before anything is sent again.
 */
export async function refundPayment(input: {
	paymentId: string;
	actor: string;
	revoke: boolean;
	/** Ends the period on this date instead of taking back the computed value. */
	revokeUntil?: Date | null;
	fetchImpl?: FetchLike;
	now?: Date;
}): Promise<RefundOutcome> {
	const now = input.now ?? new Date();
	const row = await loadPayment(input.paymentId);
	const loaded = await refundClient(row, input.fetchImpl);
	if (!loaded?.client.refund) return { ok: false, error: "no_refund_api" };
	if (!REFUNDABLE.includes(row.status)) return { ok: false, error: "not_refundable" };
	// Sent with another mode's or another account's keys, the refund would go to the wrong place, or nowhere.
	const mismatch = accountProblem(row, loaded);
	if (mismatch) return { ok: false, error: mismatch };
	const problem = input.revoke ? await revokeProblem(row, input.revokeUntil) : null;
	if (problem) return { ok: false, error: problem };
	const extra = { refundRevoke: input.revoke, refundRevokeUntil: input.revokeUntil ?? null };

	if (row.status === "refund_unknown") {
		const adopted = await adoptExistingRefund(loaded.client, row, input.actor, now, extra);
		if (adopted) return adopted;
	}
	const refundId = refundIdFor(loaded.client, row);
	const [claimed] = await db
		.update(mobileMoneyPayments)
		.set({
			status: "refund_unknown",
			refundRequestedAt: now,
			...extra,
			...(refundId ? { refundReference: refundId } : {}),
		})
		.where(
			and(
				eq(mobileMoneyPayments.id, row.id),
				eq(mobileMoneyPayments.status, row.status),
				row.refundRequestedAt
					? eq(mobileMoneyPayments.refundRequestedAt, row.refundRequestedAt)
					: isNull(mobileMoneyPayments.refundRequestedAt),
			),
		)
		.returning();
	if (!claimed) return { ok: false, error: "not_refundable" };
	await journal({
		kind: "refund_requested",
		actor: input.actor,
		provider: row.provider,
		paymentId: row.id,
		detail: { ...extra, refundId: refundId ?? null },
	});
	return sendRefund(claimed, loaded.client.refund, input.actor, now);
}

async function sendRefund(
	claimed: PaymentRow,
	refund: NonNullable<MobileMoneyProvider["refund"]>,
	actor: string,
	now: Date,
): Promise<RefundOutcome> {
	const inFlight = and(
		eq(mobileMoneyPayments.id, claimed.id),
		eq(mobileMoneyPayments.status, "refund_unknown"),
		eq(mobileMoneyPayments.refundRequestedAt, now),
	);
	const base = { provider: claimed.provider, paymentId: claimed.id, actor };
	let result: Awaited<ReturnType<typeof refund>>;
	try {
		result = await refund({
			providerTransactionId: claimed.providerTransactionId ?? "",
			paymentReference: claimed.reference,
			amount: claimed.amount,
			currency: claimed.currency,
			refundId: claimed.refundReference,
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : "refund_unknown";
		await journal({ ...base, kind: "refund_unknown", detail: { message } });
		return { ok: false, error: "refund_unknown" };
	}
	if (result.status === "refused") {
		await db.update(mobileMoneyPayments).set({ status: "succeeded" }).where(inFlight);
		await journal({ ...base, kind: "refund_failed", detail: { message: result.message } });
		return { ok: false, error: result.message };
	}
	const state = { status: result.status, refundReference: result.refundReference };
	await settleRefund({ paymentId: claimed.id, from: ["refund_unknown"], state, actor, kind: "refunded", now });
	return { ok: true, status: result.status };
}

/** For refunds made outside the API (CinetPay back office): records what the administrator did there. */
export async function recordOfflineRefund(input: {
	paymentId: string;
	actor: string;
	reference: string;
	revoke: boolean;
	revokeUntil?: Date | null;
	now?: Date;
}): Promise<RefundOutcome> {
	const row = await loadPayment(input.paymentId);
	if (row.status !== "succeeded") return { ok: false, error: "not_refundable" };
	const reference = input.reference.trim();
	if (!reference) return { ok: false, error: "reference_required" };
	const problem = input.revoke ? await revokeProblem(row, input.revokeUntil) : null;
	if (problem) return { ok: false, error: problem };
	const done = await settleRefund({
		paymentId: row.id,
		from: ["succeeded"],
		state: { status: "refunded", refundReference: reference },
		actor: input.actor,
		kind: "refund_recorded",
		now: input.now ?? new Date(),
		extra: { refundRevoke: input.revoke, refundRevokeUntil: input.revokeUntil ?? null },
	});
	return done ? { ok: true, status: "refunded" } : { ok: false, error: "not_refundable" };
}

/** Where one refund stands now; the worker calls it for refunds not settled yet. */
async function trackOne(row: PaymentRow, client: MobileMoneyProvider, now: Date): Promise<boolean> {
	await db.update(mobileMoneyPayments).set({ lastCheckedAt: now }).where(eq(mobileMoneyPayments.id, row.id));
	if (row.status === "refund_unknown") {
		const found = await existingRefund(client, row, now);
		if (!found) return false;
		const state = accepted(found);
		return settleRefund({
			paymentId: row.id,
			from: ["refund_unknown"],
			state,
			actor: "worker",
			kind: "refund_found",
			now,
		});
	}
	if (!row.refundReference || !client.refundStatus) return false;
	const state = await client.refundStatus(row.refundReference);
	if (state.status === "refund_pending") return false;
	return settleTracked(row, state, now);
}

/** A refund paid out, or failed: then the time taken back when it was accepted is given back. */
async function settleTracked(row: PaymentRow, state: RefundState, now: Date): Promise<boolean> {
	const status = state.status === "refunded" ? "refunded" : "refund_failed";
	return db.transaction(async (tx) => {
		const [updated] = await tx
			.update(mobileMoneyPayments)
			.set({ status, ...(status === "refunded" ? { refundedAt: now } : {}) })
			.where(and(eq(mobileMoneyPayments.id, row.id), eq(mobileMoneyPayments.status, "refund_pending")))
			.returning();
		if (!updated) return false;
		const restored = status === "refund_failed" ? restoredDetail(await restorePeriod(tx, updated, now)) : {};
		await journal(
			{
				kind: status === "refunded" ? "refund_completed" : "refund_failed",
				actor: "worker",
				provider: row.provider,
				paymentId: row.id,
				organizationId: row.organizationId,
				detail: { refundReference: row.refundReference, providerStatus: state.message, ...restored },
			},
			tx,
		);
		return true;
	});
}

/** Follows refunds the provider accepted until they are paid out, and settles requests whose answer was lost. */
export async function trackRefunds(options: { now?: Date; fetchImpl?: FetchLike } = {}): Promise<number> {
	const now = options.now ?? new Date();
	const rows = await db
		.select()
		.from(mobileMoneyPayments)
		.where(
			and(
				inArray(mobileMoneyPayments.status, ["refund_pending", "refund_unknown"]),
				or(
					isNull(mobileMoneyPayments.refundRequestedAt),
					lt(mobileMoneyPayments.refundRequestedAt, new Date(now.getTime() - IN_FLIGHT_MS)),
				),
				or(
					isNull(mobileMoneyPayments.lastCheckedAt),
					lt(mobileMoneyPayments.lastCheckedAt, new Date(now.getTime() - TRACK_EVERY_MS)),
				),
			),
		)
		.orderBy(sql`${mobileMoneyPayments.lastCheckedAt} asc nulls first`)
		.limit(BATCH);
	// One at a time, like reconciliation: providers rate-limit, and nothing here is urgent.
	return rows.reduce(
		async (previous, row) => (await previous) + ((await trackRow(row, now, options.fetchImpl)) ? 1 : 0),
		Promise.resolve(0),
	);
}

/** A refund notification arrived: where that refund stands is asked at once rather than at the next worker run. */
export async function trackRefundOf(
	paymentId: string,
	options: { now?: Date; fetchImpl?: FetchLike } = {},
): Promise<boolean> {
	const row = await loadPayment(paymentId);
	if (row.status !== "refund_pending" && row.status !== "refund_unknown") return false;
	return trackRow(row, options.now ?? new Date(), options.fetchImpl);
}

async function trackRow(row: PaymentRow, now: Date, fetchImpl: FetchLike | undefined): Promise<boolean> {
	if (!refundSupported(row.provider)) return false;
	const loaded = await providerClient(row.provider as MobileMoneyProviderId, fetchImpl);
	if (!loaded) return false;
	const problem = accountProblem(row, loaded);
	if (problem) {
		await holdTracking(row, problem, now);
		return false;
	}
	try {
		return await trackOne(row, loaded.client, now);
	} catch (error) {
		console.error("[mobile-money] refund follow-up failed", error instanceof Error ? error.message : error);
		return false;
	}
}

/**
 * The provider now holds other keys: asking them about this refund would read
 * "unknown" as an answer. The refund waits (counted as checked, so it does not
 * hold up the others) for an administrator, told once in the journal.
 */
async function holdTracking(row: PaymentRow, problem: string, now: Date): Promise<void> {
	await db
		.update(mobileMoneyPayments)
		.set({ lastCheckedAt: now, failureReason: problem })
		.where(eq(mobileMoneyPayments.id, row.id));
	if (row.failureReason === problem) return;
	await journal({
		kind: "refund_tracking_held",
		actor: "worker",
		provider: row.provider,
		paymentId: row.id,
		organizationId: row.organizationId,
		detail: { reason: problem },
	});
}
