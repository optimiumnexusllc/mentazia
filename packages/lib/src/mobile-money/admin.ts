/** What the instance administrators see and do in /admin/billing/mobile-money. Callers check the role. */

import { addMonths, type MobileMoneyProviderId } from "@workspace/config/mobile-money";
import { and, desc, eq, type SQL } from "drizzle-orm";
import { db } from "../db/db";
import type { DbConnection } from "../db/db-connection";
import { organization } from "../db/schema";
import { mobileMoneyEvents, mobileMoneyPayments, prepaidPlans } from "../db/schema-mobile-money";
import { providerClient } from "./config-store";
import { journal } from "./journal";
import { activatePayment, type ConfirmOutcome, confirmPayment, type PaymentRow } from "./payments";
import type { FetchLike } from "./types";

const PAGE_LIMIT = 500;
const EVENTS_LIMIT = 100;
const MIN_REASON = 10;

export interface PaymentListItem {
	id: string;
	reference: string;
	createdAt: string;
	purpose: string;
	status: string;
	provider: string;
	mode: string;
	organizationId: string | null;
	organizationName: string | null;
	plan: string | null;
	months: number | null;
	amount: number;
	currency: string;
	country: string;
	paymentMethod: string | null;
	payerPhoneMasked: string | null;
	providerTransactionId: string | null;
	failureReason: string | null;
	periodEnd: string | null;
	activatedAt: string | null;
	refundedAt: string | null;
	refundReference: string | null;
	lastCheckedAt: string | null;
}

function item(row: PaymentRow, organizationName: string | null): PaymentListItem {
	return {
		id: row.id,
		reference: row.reference,
		createdAt: row.createdAt.toISOString(),
		purpose: row.purpose,
		status: row.status,
		provider: row.provider,
		mode: row.mode,
		organizationId: row.organizationId,
		organizationName,
		plan: row.plan,
		months: row.months,
		amount: row.amount,
		currency: row.currency,
		country: row.country,
		paymentMethod: row.paymentMethod,
		payerPhoneMasked: row.payerPhoneMasked,
		providerTransactionId: row.providerTransactionId,
		failureReason: row.failureReason,
		periodEnd: row.periodEnd?.toISOString() ?? null,
		activatedAt: row.activatedAt?.toISOString() ?? null,
		refundedAt: row.refundedAt?.toISOString() ?? null,
		refundReference: row.refundReference,
		lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
	};
}

export async function listPayments(filters: { status?: string; provider?: string } = {}): Promise<PaymentListItem[]> {
	const conditions: SQL[] = [
		...(filters.status ? [eq(mobileMoneyPayments.status, filters.status)] : []),
		...(filters.provider ? [eq(mobileMoneyPayments.provider, filters.provider)] : []),
	];
	const rows = await db
		.select({ payment: mobileMoneyPayments, organizationName: organization.name })
		.from(mobileMoneyPayments)
		.leftJoin(organization, eq(organization.id, mobileMoneyPayments.organizationId))
		.where(conditions.length ? and(...conditions) : undefined)
		.orderBy(desc(mobileMoneyPayments.createdAt))
		.limit(PAGE_LIMIT);
	return rows.map((row) => item(row.payment, row.organizationName));
}

export interface JournalItem {
	at: string;
	kind: string;
	actor: string;
	/** As JSON: the details vary by kind, and the console shows them as they are. */
	detail: string;
}

export async function paymentJournal(paymentId: string): Promise<JournalItem[]> {
	const rows = await db
		.select()
		.from(mobileMoneyEvents)
		.where(eq(mobileMoneyEvents.paymentId, paymentId))
		.orderBy(desc(mobileMoneyEvents.at))
		.limit(EVENTS_LIMIT);
	return rows.map((row) => ({
		at: row.at.toISOString(),
		kind: row.kind,
		actor: row.actor,
		detail: JSON.stringify(row.detail),
	}));
}

export async function recentJournal(): Promise<(JournalItem & { provider: string | null })[]> {
	const rows = await db.select().from(mobileMoneyEvents).orderBy(desc(mobileMoneyEvents.at)).limit(EVENTS_LIMIT);
	return rows.map((row) => ({
		at: row.at.toISOString(),
		kind: row.kind,
		actor: row.actor,
		provider: row.provider,
		detail: JSON.stringify(row.detail),
	}));
}

async function payment(paymentId: string): Promise<PaymentRow> {
	const [row] = await db.select().from(mobileMoneyPayments).where(eq(mobileMoneyPayments.id, paymentId));
	if (!row) throw new Error("payment_not_found");
	return row;
}

/** Asks the provider again, as the worker would, and records that an administrator did. */
export async function checkPaymentNow(
	paymentId: string,
	actor: string,
	fetchImpl?: FetchLike,
): Promise<ConfirmOutcome | null> {
	const row = await payment(paymentId);
	await journal({ kind: "manual_check", actor, provider: row.provider, paymentId, organizationId: row.organizationId });
	return confirmPayment(paymentId, { actor, fetchImpl });
}

/**
 * For money the provider's API cannot confirm but the administrator has seen
 * arrive (in the provider's dashboard or a statement). The reason is kept in the journal.
 */
export async function activateManually(paymentId: string, actor: string, reason: string): Promise<ConfirmOutcome> {
	const trimmed = reason.trim();
	if (trimmed.length < MIN_REASON) throw new Error("reason_required");
	return activatePayment(paymentId, {
		verified: { providerTransactionId: null, paymentMethod: null, phone: null },
		actor,
		now: new Date(),
		manualReason: trimmed,
	});
}

/** Takes back the months this payment added, never ending the period before now. */
async function revokePeriod(conn: DbConnection, row: PaymentRow, now: Date): Promise<void> {
	if (!row.organizationId || !row.months || row.purpose !== "subscription") return;
	const [current] = await conn
		.select()
		.from(prepaidPlans)
		.where(eq(prepaidPlans.organizationId, row.organizationId))
		.for("update");
	if (!current) return;
	const shortened = addMonths(current.periodEnd, -row.months);
	const periodEnd = new Date(Math.max(now.getTime(), shortened.getTime()));
	await conn.update(prepaidPlans).set({ periodEnd }).where(eq(prepaidPlans.organizationId, row.organizationId));
}

export function refundSupported(provider: string): boolean {
	return provider === "flutterwave";
}

export type RefundOutcome = { ok: true; status: string } | { ok: false; error: string };

/**
 * The local claim (succeeded → refund_pending) is the idempotency guard: a double
 * click or a second administrator gets "not_refundable" instead of a second refund.
 */
export async function refundPayment(input: {
	paymentId: string;
	actor: string;
	revoke: boolean;
	fetchImpl?: FetchLike;
}): Promise<RefundOutcome> {
	const row = await payment(input.paymentId);
	if (!refundSupported(row.provider) || !row.providerTransactionId) return { ok: false, error: "no_refund_api" };
	const loaded = await providerClient(row.provider as MobileMoneyProviderId, input.fetchImpl);
	if (!loaded?.client.refund) return { ok: false, error: "no_refund_api" };
	const [claimed] = await db
		.update(mobileMoneyPayments)
		.set({ status: "refund_pending" })
		.where(and(eq(mobileMoneyPayments.id, row.id), eq(mobileMoneyPayments.status, "succeeded")))
		.returning();
	if (!claimed) return { ok: false, error: "not_refundable" };
	await journal({ kind: "refund_requested", actor: input.actor, provider: row.provider, paymentId: row.id });
	try {
		const result = await loaded.client.refund({ providerTransactionId: row.providerTransactionId, amount: row.amount });
		await markRefunded(row, {
			status: result.status,
			reference: result.refundReference,
			revoke: input.revoke,
			actor: input.actor,
		});
		return { ok: true, status: result.status };
	} catch (error) {
		const message = error instanceof Error ? error.message : "refund_failed";
		await db.update(mobileMoneyPayments).set({ status: "succeeded" }).where(eq(mobileMoneyPayments.id, row.id));
		await journal({
			kind: "refund_failed",
			actor: input.actor,
			provider: row.provider,
			paymentId: row.id,
			detail: { message },
		});
		return { ok: false, error: message };
	}
}

/** For refunds made outside the API (CinetPay back office): records what the administrator did there. */
export async function recordOfflineRefund(input: {
	paymentId: string;
	actor: string;
	reference: string;
	revoke: boolean;
}): Promise<RefundOutcome> {
	const row = await payment(input.paymentId);
	if (row.status !== "succeeded") return { ok: false, error: "not_refundable" };
	if (!input.reference.trim()) return { ok: false, error: "reference_required" };
	await markRefunded(row, {
		status: "refunded",
		reference: input.reference.trim(),
		revoke: input.revoke,
		actor: input.actor,
		offline: true,
	});
	return { ok: true, status: "refunded" };
}

async function markRefunded(
	row: PaymentRow,
	input: { status: string; reference: string | null; revoke: boolean; actor: string; offline?: boolean },
): Promise<void> {
	const now = new Date();
	await db.transaction(async (tx) => {
		await tx
			.update(mobileMoneyPayments)
			.set({ status: input.status, refundedAt: now, refundReference: input.reference })
			.where(eq(mobileMoneyPayments.id, row.id));
		if (input.revoke) await revokePeriod(tx, row, now);
		await journal(
			{
				kind: input.offline ? "refund_recorded" : "refunded",
				actor: input.actor,
				provider: row.provider,
				paymentId: row.id,
				organizationId: row.organizationId,
				detail: { status: input.status, refundReference: input.reference, revoked: input.revoke },
			},
			tx,
		);
	});
}

const CSV_COLUMNS: (keyof PaymentListItem)[] = [
	"createdAt",
	"reference",
	"status",
	"purpose",
	"provider",
	"mode",
	"organizationId",
	"organizationName",
	"plan",
	"months",
	"amount",
	"currency",
	"country",
	"paymentMethod",
	"payerPhoneMasked",
	"providerTransactionId",
	"activatedAt",
	"periodEnd",
	"refundedAt",
	"refundReference",
	"failureReason",
];

/** Quotes every cell, and defuses spreadsheet formulas ("=", "+", "-", "@" at the start of a cell). */
function csvCell(value: unknown): string {
	const raw = value === null || value === undefined ? "" : String(value);
	const safe = ["=", "+", "-", "@"].includes(raw.charAt(0)) && typeof value === "string" ? `'${raw}` : raw;
	return `"${safe.replaceAll('"', '""')}"`;
}

export function paymentsCsv(items: PaymentListItem[]): string {
	const header = CSV_COLUMNS.join(",");
	const lines = items.map((entry) => CSV_COLUMNS.map((column) => csvCell(entry[column])).join(","));
	return [header, ...lines].join("\r\n");
}
