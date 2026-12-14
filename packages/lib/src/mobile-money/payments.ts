/**
 * The life of a mobile money payment. Nothing here trusts a browser redirect or
 * a webhook body: a payment activates only after the provider, asked directly,
 * confirms it with the reference, currency and amount Mentazia expected, and the
 * status change from pending is a single conditional update, so a payment
 * activates once however many webhooks, polls and reconciliations race for it.
 */

import { randomBytes } from "node:crypto";
import {
	extendPrepaid,
	isMobileMoneyProviderId,
	type MobileMoneyCurrency,
	type MobileMoneyProviderId,
	maskPhone,
	mobileMoneyCurrency,
	type PrepaidMonths,
	prepaidAmount,
} from "@workspace/config/mobile-money";
import { isPaidPlanKey, type PaidPlanKey } from "@workspace/config/plans";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "../db/db";
import type { DbConnection } from "../db/db-connection";
import { subscription } from "../db/schema";
import { mobileMoneyPayments, prepaidPlans } from "../db/schema-mobile-money";
import { getOrgBillingState, selectRelevantSubscription } from "../entitlements/service";
import { providerClient, providersForCountry } from "./config-store";
import { journal } from "./journal";
import type { FetchLike, MobileMoneyProvider, VerifiedTransaction } from "./types";

export type PaymentRow = typeof mobileMoneyPayments.$inferSelect;

const REFERENCE_BYTES = 10;
const MAX_CHECKOUTS_PER_HOUR = 10;
const HOUR_MS = 3_600_000;
/** Card subscriptions in these states are still billing the organization. */
const LIVE_STRIPE_STATUSES = new Set(["active", "trialing", "past_due"]);

/** "MZM" and 20 hex characters: accepted by both providers, which restrict the characters of a reference. */
export function newPaymentReference(): string {
	return `MZM${randomBytes(REFERENCE_BYTES).toString("hex").toUpperCase()}`;
}

export type CheckoutBlocker =
	| "custom_plan"
	| "stripe_active"
	| "no_provider"
	| "unsupported_country"
	| "too_many"
	| "invalid_offer";

interface StripeLike {
	status: string | null;
	cancelAtPeriodEnd: boolean | null;
	periodEnd: Date | null;
}

/**
 * One way to pay at a time: an organization with a card subscription that is
 * still renewing must cancel it first; one set to end may prepay, and the prepaid
 * period then starts when the card period ends.
 */
export function stripeRule(subscription: StripeLike | null): { blocked: boolean; notBefore: Date | null } {
	if (!subscription || !LIVE_STRIPE_STATUSES.has(subscription.status ?? "")) return { blocked: false, notBefore: null };
	if (subscription.cancelAtPeriodEnd && subscription.status !== "past_due") {
		return { blocked: false, notBefore: subscription.periodEnd };
	}
	return { blocked: true, notBefore: null };
}

export interface StartCheckoutInput {
	organizationId: string;
	userId: string;
	plan: string;
	months: PrepaidMonths;
	country: string;
	provider?: MobileMoneyProviderId | null;
	customer: { email: string; name: string };
	appUrl: string;
	locale: "fr" | "en";
	fetchImpl?: FetchLike;
	now?: Date;
}

export type StartCheckoutResult =
	| { ok: true; paymentId: string; url: string }
	| { ok: false; error: CheckoutBlocker | "provider_error"; message?: string };

async function recentCheckouts(organizationId: string, now: Date): Promise<number> {
	const [row] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(mobileMoneyPayments)
		.where(
			and(
				eq(mobileMoneyPayments.organizationId, organizationId),
				gte(mobileMoneyPayments.createdAt, new Date(now.getTime() - HOUR_MS)),
			),
		);
	return row?.count ?? 0;
}

async function checkoutBlocker(input: StartCheckoutInput, now: Date): Promise<CheckoutBlocker | null> {
	if (!isPaidPlanKey(input.plan)) return "invalid_offer";
	if (!mobileMoneyCurrency(input.country)) return "unsupported_country";
	const state = await getOrgBillingState(input.organizationId, { mode: "cloud", now });
	if (state.entitlements.planKey === "custom") return "custom_plan";
	if (stripeRule(state.subscription).blocked) return "stripe_active";
	if ((await recentCheckouts(input.organizationId, now)) >= MAX_CHECKOUTS_PER_HOUR) return "too_many";
	return null;
}

async function pickProvider(country: string, requested: MobileMoneyProviderId | null | undefined) {
	const available = await providersForCountry(country);
	if (requested) return available.includes(requested) ? requested : null;
	return available[0] ?? null;
}

export async function startCheckout(input: StartCheckoutInput): Promise<StartCheckoutResult> {
	const now = input.now ?? new Date();
	const blocker = await checkoutBlocker(input, now);
	if (blocker) return { ok: false, error: blocker };
	const provider = await pickProvider(input.country, input.provider);
	const loaded = provider ? await providerClient(provider, input.fetchImpl) : null;
	if (!provider || !loaded) return { ok: false, error: "no_provider" };

	const plan = input.plan as PaidPlanKey;
	const currency = mobileMoneyCurrency(input.country) as MobileMoneyCurrency;
	const amount = prepaidAmount(plan, input.months, currency);
	const [payment] = await db
		.insert(mobileMoneyPayments)
		.values({
			reference: newPaymentReference(),
			organizationId: input.organizationId,
			createdByUserId: input.userId,
			provider,
			mode: loaded.row.mode,
			plan,
			months: input.months,
			amount,
			currency,
			country: input.country.toUpperCase(),
		})
		.returning();
	return openCheckout(payment, loaded.client, loaded.row.webhookToken, input);
}

async function openCheckout(
	payment: PaymentRow,
	client: MobileMoneyProvider,
	webhookToken: string,
	input: Pick<StartCheckoutInput, "customer" | "appUrl" | "locale" | "userId">,
): Promise<StartCheckoutResult> {
	const base = withoutTrailingSlashes(input.appUrl);
	try {
		const link = await client.createCheckout({
			reference: payment.reference,
			amount: payment.amount,
			currency: payment.currency as MobileMoneyCurrency,
			country: payment.country,
			description: describePayment(payment),
			customer: input.customer,
			returnUrl: `${base}/api/mobile-money/return/${payment.id}`,
			notifyUrl: `${base}/api/mobile-money/webhook/${payment.provider}/${webhookToken}`,
			locale: input.locale,
		});
		await db.update(mobileMoneyPayments).set({ paymentUrl: link.url }).where(eq(mobileMoneyPayments.id, payment.id));
		await journal({
			kind: "checkout_created",
			actor: input.userId,
			provider: payment.provider,
			paymentId: payment.id,
			organizationId: payment.organizationId,
			detail: { reference: payment.reference, amount: payment.amount, currency: payment.currency, plan: payment.plan },
		});
		return { ok: true, paymentId: payment.id, url: link.url };
	} catch (error) {
		const message = error instanceof Error ? error.message : "Provider error";
		await db
			.update(mobileMoneyPayments)
			.set({ status: "failed", failureReason: message })
			.where(eq(mobileMoneyPayments.id, payment.id));
		await journal({
			kind: "checkout_failed",
			actor: input.userId,
			provider: payment.provider,
			paymentId: payment.id,
			organizationId: payment.organizationId,
			detail: { message },
		});
		return { ok: false, error: "provider_error", message };
	}
}

export function withoutTrailingSlashes(url: string): string {
	return url.endsWith("/") ? withoutTrailingSlashes(url.slice(0, -1)) : url;
}

function describePayment(payment: Pick<PaymentRow, "plan" | "months" | "purpose">): string {
	if (payment.purpose === "test") return "Mentazia test payment";
	return `Mentazia ${payment.plan ?? ""} ${payment.months ?? 1} mois`;
}

/** An admin's small payment that checks a provider end to end; it grants nothing. */
export async function startTestPayment(input: {
	provider: MobileMoneyProviderId;
	amount: number;
	country: string;
	actor: string;
	customer: { email: string; name: string };
	appUrl: string;
	fetchImpl?: FetchLike;
}): Promise<StartCheckoutResult> {
	const currency = mobileMoneyCurrency(input.country);
	const loaded = await providerClient(input.provider, input.fetchImpl);
	if (!currency) return { ok: false, error: "unsupported_country" };
	if (!loaded) return { ok: false, error: "no_provider" };
	const [payment] = await db
		.insert(mobileMoneyPayments)
		.values({
			reference: newPaymentReference(),
			createdByUserId: input.actor,
			purpose: "test",
			provider: input.provider,
			mode: loaded.row.mode,
			amount: input.amount,
			currency,
			country: input.country.toUpperCase(),
		})
		.returning();
	return openCheckout(payment, loaded.client, loaded.row.webhookToken, { ...input, locale: "fr", userId: input.actor });
}

export type Mismatch = "reference" | "currency" | "amount";

/** The provider's word against what Mentazia asked for. Paying more is accepted (fees may be added); less is not. */
export function compareWithExpected(
	payment: Pick<PaymentRow, "reference" | "currency" | "amount">,
	verified: VerifiedTransaction,
): Mismatch | null {
	if (verified.reference !== null && verified.reference !== payment.reference) return "reference";
	if ((verified.currency ?? "").toUpperCase() !== payment.currency) return "currency";
	if (verified.amount === null || verified.amount < payment.amount) return "amount";
	return null;
}

export type ConfirmOutcome =
	| { state: "activated"; payment: PaymentRow }
	| { state: "already_done"; payment: PaymentRow }
	| { state: "pending" | "failed" | "review"; payment: PaymentRow }
	| { state: "error"; message: string; payment: PaymentRow };

const FINAL_STATUSES = new Set(["succeeded", "refunded", "refund_pending"]);

async function loadPayment(paymentId: string): Promise<PaymentRow | null> {
	const [row] = await db.select().from(mobileMoneyPayments).where(eq(mobileMoneyPayments.id, paymentId));
	return row ?? null;
}

export async function findPaymentByReference(
	provider: MobileMoneyProviderId,
	reference: string,
): Promise<PaymentRow | null> {
	const [row] = await db
		.select()
		.from(mobileMoneyPayments)
		.where(and(eq(mobileMoneyPayments.provider, provider), eq(mobileMoneyPayments.reference, reference)));
	return row ?? null;
}

/** Asks the provider about a payment and acts on the answer. `actor` is who asked: webhook, poll, worker or an admin. */
export async function confirmPayment(
	paymentId: string,
	options: { actor: string; fetchImpl?: FetchLike; now?: Date },
): Promise<ConfirmOutcome | null> {
	const payment = await loadPayment(paymentId);
	if (!payment) return null;
	if (FINAL_STATUSES.has(payment.status)) return { state: "already_done", payment };
	const provider = isMobileMoneyProviderId(payment.provider) ? payment.provider : null;
	const loaded = provider ? await providerClient(provider, options.fetchImpl) : null;
	if (!loaded) return { state: "error", message: "provider_not_configured", payment };

	const now = options.now ?? new Date();
	let verified: VerifiedTransaction;
	try {
		verified = await loaded.client.verify(payment.reference);
	} catch (error) {
		const message = error instanceof Error ? error.message : "verify_failed";
		await markChecked(payment.id, now);
		await journal({ kind: "verify_failed", actor: options.actor, provider, paymentId, detail: { message } });
		return { state: "error", message, payment };
	}
	await markChecked(payment.id, now);
	await journal({
		kind: "verified",
		actor: options.actor,
		provider,
		paymentId,
		organizationId: payment.organizationId,
		detail: {
			status: verified.status,
			amount: verified.amount,
			currency: verified.currency,
			message: verified.message,
		},
	});
	return applyVerification(payment, verified, options.actor, now);
}

async function markChecked(paymentId: string, now: Date): Promise<void> {
	await db
		.update(mobileMoneyPayments)
		.set({ lastCheckedAt: now, checkCount: sql`${mobileMoneyPayments.checkCount} + 1` })
		.where(eq(mobileMoneyPayments.id, paymentId));
}

async function applyVerification(
	payment: PaymentRow,
	verified: VerifiedTransaction,
	actor: string,
	now: Date,
): Promise<ConfirmOutcome> {
	if (verified.status === "failed") return settleUnpaid(payment, "failed", verified.message, actor);
	if (verified.status !== "succeeded") return { state: "pending", payment };
	const mismatch = compareWithExpected(payment, verified);
	if (mismatch) {
		await journal({
			kind: "mismatch",
			actor,
			provider: payment.provider,
			paymentId: payment.id,
			organizationId: payment.organizationId,
			detail: {
				mismatch,
				expected: { amount: payment.amount, currency: payment.currency },
				received: { amount: verified.amount, currency: verified.currency, reference: verified.reference },
			},
		});
		return settleUnpaid(payment, "review", `mismatch:${mismatch}`, actor);
	}
	return activate(payment, verified, actor, now);
}

/** A payment that was not made, or not as expected, never changes a plan; a later success still can. */
async function settleUnpaid(
	payment: PaymentRow,
	status: "failed" | "review",
	reason: string,
	actor: string,
): Promise<ConfirmOutcome> {
	const [row] = await db
		.update(mobileMoneyPayments)
		.set({ status, failureReason: reason })
		.where(and(eq(mobileMoneyPayments.id, payment.id), inArray(mobileMoneyPayments.status, ["pending", "expired"])))
		.returning();
	if (row && status === "failed") {
		await journal({ kind: "failed", actor, provider: payment.provider, paymentId: payment.id, detail: { reason } });
	}
	return { state: status, payment: row ?? payment };
}

export interface ActivationInput {
	verified: Pick<VerifiedTransaction, "providerTransactionId" | "paymentMethod" | "phone">;
	actor: string;
	now: Date;
	/** Set when an administrator activates on proof gathered outside the provider's API. */
	manualReason?: string;
}

async function activate(
	payment: PaymentRow,
	verified: VerifiedTransaction,
	actor: string,
	now: Date,
): Promise<ConfirmOutcome> {
	return activatePayment(payment.id, { verified, actor, now });
}

/**
 * Marks the payment paid and extends the organization's prepaid period, in one
 * transaction. The conditional update is the idempotency guard: only the first
 * caller gets the row back, every other one reads `already_done`.
 */
export async function activatePayment(paymentId: string, input: ActivationInput): Promise<ConfirmOutcome> {
	const outcome = await db.transaction(async (tx) => {
		const [claimed] = await tx
			.update(mobileMoneyPayments)
			.set({
				status: "succeeded",
				activatedAt: input.now,
				failureReason: null,
				providerTransactionId: input.verified.providerTransactionId ?? undefined,
				paymentMethod: input.verified.paymentMethod,
				payerPhoneMasked: maskPhone(input.verified.phone),
			})
			.where(
				and(
					eq(mobileMoneyPayments.id, paymentId),
					inArray(mobileMoneyPayments.status, ["pending", "failed", "expired", "review"]),
				),
			)
			.returning();
		if (!claimed) return null;
		const granted = claimed.purpose === "test" ? claimed : await grantPeriod(tx, claimed, input.now);
		await journal(
			{
				kind: input.manualReason ? "manual_activation" : "activated",
				actor: input.actor,
				provider: claimed.provider,
				paymentId,
				organizationId: claimed.organizationId,
				detail: {
					reference: claimed.reference,
					plan: granted.plan,
					periodEnd: granted.periodEnd?.toISOString() ?? null,
					...(input.manualReason ? { reason: input.manualReason } : {}),
				},
			},
			tx,
		);
		return granted;
	});
	if (outcome) return { state: "activated", payment: outcome };
	const current = await loadPayment(paymentId);
	if (!current) throw new Error(`Payment not found: ${paymentId}`);
	return { state: "already_done", payment: current };
}

async function grantPeriod(tx: DbConnection, payment: PaymentRow, now: Date): Promise<PaymentRow> {
	if (!payment.organizationId || !payment.plan || !isPaidPlanKey(payment.plan)) return payment;
	// Locks the organization's row so two payments activating together both count.
	const [current] = await tx
		.select()
		.from(prepaidPlans)
		.where(eq(prepaidPlans.organizationId, payment.organizationId))
		.for("update");
	const cards = await tx.select().from(subscription).where(eq(subscription.referenceId, payment.organizationId));
	const card = selectRelevantSubscription(cards);
	const rule = stripeRule(card);
	if (rule.blocked) {
		await journal(
			{
				kind: "stripe_conflict",
				actor: "system",
				provider: payment.provider,
				paymentId: payment.id,
				organizationId: payment.organizationId,
				detail: { stripeStatus: card?.status ?? null },
			},
			tx,
		);
	}
	const period = extendPrepaid({
		current: current && isPaidPlanKey(current.plan) ? { ...current, plan: current.plan } : null,
		plan: payment.plan,
		months: (payment.months ?? 1) as PrepaidMonths,
		now,
		notBefore: rule.notBefore,
	});
	await tx
		.insert(prepaidPlans)
		.values({ organizationId: payment.organizationId, ...period, lastPaymentId: payment.id })
		.onConflictDoUpdate({
			target: prepaidPlans.organizationId,
			set: { ...period, lastPaymentId: payment.id },
		});
	const [updated] = await tx
		.update(mobileMoneyPayments)
		.set({ periodStart: period.periodStart, periodEnd: period.periodEnd })
		.where(eq(mobileMoneyPayments.id, payment.id))
		.returning();
	return updated;
}

/**
 * The other half of "one way to pay at a time": while a prepaid period runs, a
 * card checkout would charge for days already paid, so it is refused until the
 * period ends (the grace days are free, and a card may take over during them).
 */
export async function prepaidPeriodRunning(organizationId: string, now = new Date()): Promise<Date | null> {
	const [row] = await db
		.select({ periodEnd: prepaidPlans.periodEnd })
		.from(prepaidPlans)
		.where(eq(prepaidPlans.organizationId, organizationId));
	return row && row.periodEnd.getTime() > now.getTime() ? row.periodEnd : null;
}
