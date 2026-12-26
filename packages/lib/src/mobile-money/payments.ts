/**
 * The life of a mobile money payment. Nothing here trusts a browser redirect or
 * a webhook body: a payment activates only after the provider, asked directly,
 * confirms it with the reference, currency and amount Mentazia expected, and the
 * status change from pending is a single conditional update, so a payment
 * activates once however many webhooks, polls and reconciliations race for it.
 * Payments of one organization are granted one at a time (an advisory lock on
 * the organization), so two first purchases confirmed together both count. A
 * payment that cannot be activated automatically (test mode, paid very late,
 * provider unreachable for days) goes to "review" rather than being dropped.
 */

import { randomBytes } from "node:crypto";
import {
	extendPrepaid,
	isCheckoutUrl,
	isMobileMoneyProviderId,
	type MobileMoneyCurrency,
	type MobileMoneyProviderId,
	maskPhone,
	mobileMoneyCurrency,
	type PrepaidMonths,
	prepaidAmount,
} from "@workspace/config/mobile-money";
import { isPaidPlanKey, type PaidPlanKey } from "@workspace/config/plans";
import { and, eq, gte, inArray, isNotNull, or, type SQL, sql } from "drizzle-orm";
import { db } from "../db/db";
import type { DbConnection } from "../db/db-connection";
import { subscription } from "../db/schema";
import { mobileMoneyPayments, mobileMoneyProviders, prepaidPlans } from "../db/schema-mobile-money";
import { isUniqueViolation } from "../db/unique-names";
import { getOrgBillingState, selectRelevantSubscription } from "../entitlements/service";
import { accountProblem, providerClient, providerServes, providersForCountry } from "./config-store";
import { journal } from "./journal";
import type { FetchLike, MobileMoneyProvider, VerifiedTransaction } from "./types";
import { walletBlocker, walletsFor } from "./wallets";

export type PaymentRow = typeof mobileMoneyPayments.$inferSelect;

const REFERENCE_BYTES = 10;
const MAX_CHECKOUTS_PER_HOUR = 10;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const CHECK_DAYS = 2;
const LATE_DAYS = 7;
/** How long the worker keeps asking about a payment that is not settled: an approval takes minutes, two days is plenty. */
export const PENDING_WINDOW_MS = CHECK_DAYS * DAY_MS;

/** Payments a provider may still confirm: pending ones, and failed ones whose page can be paid again for two days. */
export function stillPayable(now: Date): SQL {
	return or(
		eq(mobileMoneyPayments.status, "pending"),
		and(
			inArray(mobileMoneyPayments.status, ["failed", "expired"]),
			isNotNull(mobileMoneyPayments.paymentUrl),
			gte(mobileMoneyPayments.createdAt, new Date(now.getTime() - PENDING_WINDOW_MS)),
		),
	) as SQL;
}

/** Whether the organization has a plan payment a provider may still confirm. */
export async function paymentInFlight(organizationId: string, now = new Date()): Promise<boolean> {
	const [row] = await db
		.select({ id: mobileMoneyPayments.id })
		.from(mobileMoneyPayments)
		.where(
			and(
				eq(mobileMoneyPayments.organizationId, organizationId),
				eq(mobileMoneyPayments.purpose, "subscription"),
				stillPayable(now),
			),
		)
		.limit(1);
	return Boolean(row);
}
/**
 * A payment confirmed this long after it was started is not activated on its own
 * (the offer, the price or the organization may have changed): an administrator decides.
 */
export const LATE_PAYMENT_MS = LATE_DAYS * DAY_MS;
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
	| "invalid_offer"
	| "over_limit"
	| "wallets_closed";

interface StripeLike {
	status: string | null;
	cancelAtPeriodEnd: boolean | null;
	periodEnd: Date | null;
}

/** Whether a card subscription is still billing the organization, so a prepaid period must wait for it. */
export function cardStillBilling(card: Pick<StripeLike, "status"> | null): boolean {
	return Boolean(card && LIVE_STRIPE_STATUSES.has(card.status ?? ""));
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
	/** Ignored: the country's preferred provider is used. */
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

/** The preferred provider of the country (pawaPay before Flutterwave), whatever the browser asked for. */
async function pickProvider(country: string, organizationId: string) {
	const available = await providersForCountry(country, organizationId);
	return available[0] ?? null;
}

export async function startCheckout(input: StartCheckoutInput): Promise<StartCheckoutResult> {
	const now = input.now ?? new Date();
	const blocker = await checkoutBlocker(input, now);
	if (blocker) return { ok: false, error: blocker };
	const provider = await pickProvider(input.country, input.organizationId);
	const loaded = provider ? await providerClient(provider, input.fetchImpl) : null;
	if (!provider || !loaded || !providerServes(loaded.row, input.organizationId))
		return { ok: false, error: "no_provider" };

	const plan = input.plan as PaidPlanKey;
	const currency = mobileMoneyCurrency(input.country) as MobileMoneyCurrency;
	const amount = prepaidAmount(plan, input.months, currency);
	const walletProblem = provider === "pawapay" ? walletBlocker(walletsFor(loaded.row, input.country), amount) : null;
	if (walletProblem) return { ok: false, error: walletProblem };
	const [payment] = await db
		.insert(mobileMoneyPayments)
		.values({
			reference: loaded.client.newReference?.() ?? newPaymentReference(),
			organizationId: input.organizationId,
			createdByUserId: input.userId,
			provider,
			mode: loaded.row.mode,
			accountFingerprint: loaded.fingerprint,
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
		const provider = isMobileMoneyProviderId(payment.provider) ? payment.provider : undefined;
		if (!provider || !isCheckoutUrl(link.url, provider)) throw new Error("Payment page outside the provider's domain");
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
			reference: loaded.client.newReference?.() ?? newPaymentReference(),
			createdByUserId: input.actor,
			purpose: "test",
			provider: input.provider,
			mode: loaded.row.mode,
			accountFingerprint: loaded.fingerprint,
			amount: input.amount,
			currency,
			country: input.country.toUpperCase(),
		})
		.returning();
	return openCheckout(payment, loaded.client, loaded.row.webhookToken, { ...input, locale: "fr", userId: input.actor });
}

export type Mismatch = "reference" | "currency" | "amount";

/**
 * The provider's word against what Mentazia asked for. Paying more is accepted
 * (fees may be added); less is not, and an answer that does not name our
 * reference is not an answer about this payment.
 */
export function compareWithExpected(
	payment: Pick<PaymentRow, "reference" | "currency" | "amount">,
	verified: VerifiedTransaction,
): Mismatch | null {
	if (verified.reference !== payment.reference) return "reference";
	if ((verified.currency ?? "").toUpperCase() !== payment.currency) return "currency";
	if (verified.amount === null || verified.amount < payment.amount) return "amount";
	return null;
}

export type ConfirmOutcome =
	| { state: "activated"; payment: PaymentRow }
	| { state: "already_done"; payment: PaymentRow }
	| { state: "pending" | "failed" | "review"; payment: PaymentRow }
	| { state: "error"; message: string; payment: PaymentRow };

const FINAL_STATUSES = new Set(["succeeded", "refunded", "refund_pending", "refund_unknown", "refund_failed"]);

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

export interface ConfirmOptions {
	actor: string;
	fetchImpl?: FetchLike;
	now?: Date;
	/** The provider's id of the attempt a notification is about, checked first. */
	transactionId?: string | null;
}

/** Asks the provider about a payment and acts on the answer. `actor` is who asked: webhook, poll, worker or an admin. */
export async function confirmPayment(paymentId: string, options: ConfirmOptions): Promise<ConfirmOutcome | null> {
	const payment = await loadPayment(paymentId);
	if (!payment) return null;
	if (FINAL_STATUSES.has(payment.status)) return { state: "already_done", payment };
	const now = options.now ?? new Date();
	const provider = isMobileMoneyProviderId(payment.provider) ? payment.provider : null;
	const loaded = provider ? await providerClient(provider, options.fetchImpl) : null;
	// Always counted as checked, so one payment that cannot be asked about never holds up the others.
	await markChecked(payment.id, now);
	if (!loaded) return unverifiable(payment, "provider_not_configured", options.actor, now);
	// Asked with the keys of the other mode or of another account, the provider would not know the payment
	// (or worse, know another one): it is never counted as abandoned on that answer.
	const problem = accountProblem(payment, loaded);
	if (problem === "provider_account_changed") return accountChanged(payment, options.actor);
	if (problem) return unverifiable(payment, problem, options.actor, now);

	let verified: VerifiedTransaction;
	try {
		verified = await loaded.client.verify(payment.reference, { transactionId: options.transactionId });
	} catch (error) {
		const message = error instanceof Error ? error.message : "verify_failed";
		await journal({ kind: "verify_failed", actor: options.actor, provider, paymentId, detail: { message } });
		return unverifiable(payment, message, options.actor, now);
	}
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
	return applyVerification(payment, verified, options.actor, now, loaded.client.abandonedAfterMs);
}

/**
 * The provider could not be asked. Within the checking window the worker tries
 * again; past it the payment waits for an administrator instead of being
 * forgotten, since the money may have been taken.
 */
async function unverifiable(payment: PaymentRow, message: string, actor: string, now: Date): Promise<ConfirmOutcome> {
	const overdue = now.getTime() - payment.createdAt.getTime() > PENDING_WINDOW_MS;
	if (overdue && payment.status === "pending") {
		const settled = await settleUnpaid(payment, "review", `unverifiable:${message}`, actor);
		return settled.state === "review" ? settled : { state: "error", message, payment };
	}
	return { state: "error", message, payment };
}

/**
 * The provider now holds another account's keys: the customer may have paid the
 * old account, so an administrator checks there. Failed attempts still asked
 * about are left as they are.
 */
async function accountChanged(payment: PaymentRow, actor: string): Promise<ConfirmOutcome> {
	if (payment.status !== "pending") return { state: "error", message: "provider_account_changed", payment };
	return settleUnpaid(payment, "review", "provider_account_changed", actor);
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
	abandonedAfterMs?: number,
): Promise<ConfirmOutcome> {
	if (verified.status === "failed") return settleUnpaid(payment, "failed", verified.message, actor);
	// Not a final verdict either: a failed payment is still asked about for two days.
	const age = now.getTime() - payment.createdAt.getTime();
	if (verified.status === "not_found" && abandonedAfterMs !== undefined && age > abandonedAfterMs) {
		return settleUnpaid(payment, "failed", "abandoned", actor);
	}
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
	if (now.getTime() - payment.createdAt.getTime() > LATE_PAYMENT_MS) {
		return settleUnpaid(payment, "review", "late_payment", actor);
	}
	return activatePayment(payment.id, { verified, actor, now });
}

const UNSETTLED = ["pending", "expired", "failed"];

/** A payment that was not made, or not as expected, never changes a plan; a later success still can. */
async function settleUnpaid(
	payment: PaymentRow,
	status: "failed" | "review",
	reason: string,
	actor: string,
): Promise<ConfirmOutcome> {
	// A failure never overrides a review; a review can follow any unsettled state.
	const from = status === "failed" ? ["pending", "expired"] : [...UNSETTLED, "review"];
	const [row] = await db
		.update(mobileMoneyPayments)
		.set({ status, failureReason: reason })
		.where(and(eq(mobileMoneyPayments.id, payment.id), inArray(mobileMoneyPayments.status, from)))
		.returning();
	if (row) {
		await journal({
			kind: status === "failed" ? "failed" : "review",
			actor,
			provider: payment.provider,
			paymentId: payment.id,
			organizationId: payment.organizationId,
			detail: { reason },
		});
	}
	return outcomeOf(row ?? (await loadPayment(payment.id)) ?? payment);
}

function outcomeOf(payment: PaymentRow): ConfirmOutcome {
	const { status } = payment;
	if (status === "pending" || status === "failed" || status === "review") return { state: status, payment };
	return { state: "already_done", payment };
}

export interface ActivationInput {
	verified: Pick<VerifiedTransaction, "providerTransactionId" | "paymentMethod" | "phone">;
	actor: string;
	now: Date;
	/** Set when an administrator activates on proof gathered outside the provider's API. */
	manualReason?: string;
}

const ACTIVATABLE = ["pending", "failed", "expired", "review"];

/** Why a paid payment waits for an administrator instead of granting a period. */
type HoldReason = "test_mode" | "organization_erased" | "stripe_active";

type Activation =
	| { kind: "activated"; payment: PaymentRow }
	| { kind: "held"; payment: PaymentRow; reason: HoldReason }
	| null;

/**
 * Marks the payment paid and extends the organization's prepaid period, in one
 * transaction. The conditional update is the idempotency guard: only the first
 * caller gets the row back, every other one reads `already_done`. A payment made
 * on a test account grants nothing unless its organization is listed for tests,
 * and a provider transaction already used by another payment is never granted twice.
 * A payment whose organization was erased meanwhile, or made while a renewing card
 * subscription already pays for the period, goes to review: the money waits for
 * a refund or a manual activation, and the operator is alerted.
 */
export async function activatePayment(paymentId: string, input: ActivationInput): Promise<ConfirmOutcome> {
	let outcome: Activation;
	try {
		outcome = await db.transaction((tx) => claimAndGrant(tx, paymentId, input));
	} catch (error) {
		if (!isUniqueViolation(error)) throw error;
		const payment = await loadPayment(paymentId);
		if (!payment) throw error;
		return settleUnpaid(payment, "review", "duplicate_transaction", input.actor);
	}
	if (outcome?.kind === "held") return settleUnpaid(outcome.payment, "review", outcome.reason, input.actor);
	if (outcome) return { state: "activated", payment: outcome.payment };
	const current = await loadPayment(paymentId);
	if (!current) throw new Error(`Payment not found: ${paymentId}`);
	return { state: "already_done", payment: current };
}

/** Test payments are only for listed organizations: anyone else's would be a free plan. */
async function grantsInTestMode(tx: DbConnection, payment: PaymentRow): Promise<boolean> {
	if (payment.mode === "live") return true;
	if (!payment.organizationId) return false;
	const [row] = await tx.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, payment.provider));
	return Boolean(row?.testOrganizationIds.includes(payment.organizationId));
}

async function claimAndGrant(tx: DbConnection, paymentId: string, input: ActivationInput): Promise<Activation> {
	const [pending] = await tx
		.select()
		.from(mobileMoneyPayments)
		.where(and(eq(mobileMoneyPayments.id, paymentId), inArray(mobileMoneyPayments.status, ACTIVATABLE)));
	if (!pending) return null;
	const held = await holdReason(tx, pending);
	if (held) return { kind: "held", payment: pending, reason: held };
	const [claimed] = await tx
		.update(mobileMoneyPayments)
		.set({
			status: "succeeded",
			activatedAt: input.now,
			failureReason: null,
			providerTransactionId: input.verified.providerTransactionId || undefined,
			paymentMethod: input.verified.paymentMethod,
			payerPhoneMasked: maskPhone(input.verified.phone),
		})
		.where(and(eq(mobileMoneyPayments.id, paymentId), inArray(mobileMoneyPayments.status, ACTIVATABLE)))
		.returning();
	if (!claimed) return null;
	const grant =
		claimed.purpose === "test" ? { payment: claimed, before: null } : await grantPeriod(tx, claimed, input.now);
	await journal(
		{
			kind: input.manualReason ? "manual_activation" : "activated",
			actor: input.actor,
			provider: claimed.provider,
			paymentId,
			organizationId: claimed.organizationId,
			detail: {
				reference: claimed.reference,
				plan: grant.payment.plan,
				before: { periodEnd: grant.before?.toISOString() ?? null },
				after: { periodEnd: grant.payment.periodEnd?.toISOString() ?? null },
				...(input.manualReason ? { reason: input.manualReason } : {}),
			},
		},
		tx,
	);
	return { kind: "activated", payment: grant.payment };
}

async function holdReason(tx: DbConnection, payment: PaymentRow): Promise<HoldReason | null> {
	if (payment.purpose !== "subscription") return null;
	if (!(await grantsInTestMode(tx, payment))) return "test_mode";
	if (!payment.organizationId) return "organization_erased";
	await lockOrganizationPeriod(tx, payment.organizationId);
	const cards = await tx.select().from(subscription).where(eq(subscription.referenceId, payment.organizationId));
	return stripeRule(selectRelevantSubscription(cards)).blocked ? "stripe_active" : null;
}

/**
 * Serializes every change to one organization's prepaid period, including its
 * first one, when there is no row yet for FOR UPDATE to lock.
 */
export async function lockOrganizationPeriod(tx: DbConnection, organizationId: string): Promise<void> {
	await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`prepaid:${organizationId}`}))`);
}

async function grantPeriod(
	tx: DbConnection,
	payment: PaymentRow,
	now: Date,
): Promise<{ payment: PaymentRow; before: Date | null }> {
	if (!payment.organizationId || !payment.plan || !isPaidPlanKey(payment.plan)) return { payment, before: null };
	await lockOrganizationPeriod(tx, payment.organizationId);
	const [current] = await tx.select().from(prepaidPlans).where(eq(prepaidPlans.organizationId, payment.organizationId));
	const cards = await tx.select().from(subscription).where(eq(subscription.referenceId, payment.organizationId));
	const card = selectRelevantSubscription(cards);
	const rule = stripeRule(card);
	const { grantedMs, ...period } = extendPrepaid({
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
		.set({ periodStart: period.periodStart, periodEnd: period.periodEnd, grantedMs })
		.where(eq(mobileMoneyPayments.id, payment.id))
		.returning();
	return { payment: updated, before: current?.periodEnd ?? null };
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
