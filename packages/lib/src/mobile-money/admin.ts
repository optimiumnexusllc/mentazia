/** What the instance administrators see and do in /admin/billing/mobile-money. Callers check the role. */

import { isMobileMoneyProviderId } from "@workspace/config/mobile-money";
import { and, desc, eq, type SQL } from "drizzle-orm";
import { db } from "../db/db";
import { organization } from "../db/schema";
import { mobileMoneyEvents, mobileMoneyPayments } from "../db/schema-mobile-money";
import { accountProblem, providerClient } from "./config-store";
import { journal } from "./journal";
import { activatePayment, type ConfirmOutcome, confirmPayment, type PaymentRow } from "./payments";
import type { ConnectionTest, FetchLike } from "./types";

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
	/** When a refund took back the time this payment granted; null if not, or given back. */
	revokedAt: string | null;
	/** When that time was given back because the provider failed the refund. */
	revokeRestoredAt: string | null;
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
		revokedAt: row.revokedAt?.toISOString() ?? null,
		revokeRestoredAt: row.revokeRestoredAt?.toISOString() ?? null,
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

const FORMULA_STARTS = ["=", "+", "-", "@", "\t", "\r"];

/** Quotes every cell, and defuses spreadsheet formulas ("=", "+", "-", "@", tab or carriage return at the start). */
export function csvCell(value: unknown): string {
	const raw = value === null || value === undefined ? "" : String(value);
	const safe = FORMULA_STARTS.includes(raw.charAt(0)) && typeof value === "string" ? `'${raw}` : raw;
	return `"${safe.replaceAll('"', '""')}"`;
}

export function paymentsCsv(items: PaymentListItem[]): string {
	const header = CSV_COLUMNS.join(",");
	const lines = items.map((entry) => CSV_COLUMNS.map((column) => csvCell(entry[column])).join(","));
	return [header, ...lines].join("\r\n");
}

/** Asks the provider to send its notification about a settled payment again, to check the webhook end to end. */
export async function resendPaymentNotification(
	paymentId: string,
	actor: string,
	fetchImpl?: FetchLike,
): Promise<ConnectionTest> {
	const row = await payment(paymentId);
	const loaded = isMobileMoneyProviderId(row.provider) ? await providerClient(row.provider, fetchImpl) : null;
	if (!loaded?.client.resendNotification) return { ok: false, message: "not_supported" };
	const problem = accountProblem(row, loaded);
	const outcome = problem ? { ok: false, message: problem } : await loaded.client.resendNotification(row.reference);
	await journal({
		kind: "notification_resent",
		actor,
		provider: row.provider,
		paymentId,
		organizationId: row.organizationId,
		detail: { ok: outcome.ok, message: outcome.message },
	});
	return outcome;
}
