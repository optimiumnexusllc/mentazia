/**
 * The webhook is the usual writer of subscription rows, but @better-auth/stripe answers 200 even when its
 * handler fails and applies events in arrival order, so a lost or late delivery can leave a row "active"
 * after Stripe ended it. This second writer re-reads from Stripe every live row whose period is over, and every
 * other live row once a week (an immediate cancellation whose webhook was lost), and writes what Stripe says, the
 * same fields the plugin writes.
 */

import { catalogPriceKey, catalogPriceRole, knownCatalogPrices } from "@workspace/lib/billing/catalog-prices";
import { db } from "@workspace/lib/db/db";
import { subscription } from "@workspace/lib/db/schema";
import { billingReconcileAttempts } from "@workspace/lib/db/schema-billing";
import { selectRelevantSubscription } from "@workspace/lib/entitlements";
import { and, asc, eq, getTableColumns, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { extractPremiumAddonQuantity, isPremiumAddonItem, savePremiumAddonQuantity } from "./addon";
import { getStripeClient } from "./stripe-client";

const LIVE_STATUSES = ["active", "trialing", "past_due"];
/** Stripe renews at the period end; an hour later the webhook should have moved the period. */
const MS_PER_SECOND = 1000;
const STALE_AFTER_MS = 3_600_000;
/** A row Stripe would not answer about is asked again after a day, any other live row after a week. */
const FAILED_RETRY_MS = 86_400_000;
const RECHECK_MS = 7 * FAILED_RETRY_MS;
export const RECONCILE_BATCH = 100;

export interface ReconcileDeps {
	stripe?: { subscriptions: Pick<Stripe["subscriptions"], "retrieve"> };
	now?: Date;
	limit?: number;
}

export interface ReconcileResult {
	checked: number;
	updated: number;
	failed: number;
}

type Row = typeof subscription.$inferSelect;

const fromUnix = (seconds: number | null | undefined) => (seconds ? new Date(seconds * MS_PER_SECOND) : null);

function rowUpdate(live: Stripe.Subscription, known: ReadonlyMap<string, string>) {
	const base = live.items.data.find((item) => !isPremiumAddonItem(item, known)) ?? live.items.data[0];
	const role = base ? catalogPriceRole(catalogPriceKey(base.price, known)) : null;
	const ended = live.status === "canceled" || live.status === "incomplete_expired";
	return {
		...(role?.kind === "plan" ? { plan: role.plan } : {}),
		status: live.status,
		...(base && !ended
			? { periodStart: fromUnix(base.current_period_start), periodEnd: fromUnix(base.current_period_end) }
			: {}),
		cancelAtPeriodEnd: live.cancel_at_period_end,
		cancelAt: fromUnix(live.cancel_at),
		canceledAt: fromUnix(live.canceled_at),
		endedAt: fromUnix(live.ended_at),
	};
}

function changed(row: Row, update: ReturnType<typeof rowUpdate>): boolean {
	const same = (a: Date | null | undefined, b: Date | null | undefined) =>
		(a?.getTime() ?? null) === (b?.getTime() ?? null);
	return (
		row.status !== update.status ||
		(update.plan !== undefined && row.plan !== update.plan) ||
		("periodEnd" in update && !same(row.periodEnd, update.periodEnd)) ||
		row.cancelAtPeriodEnd !== update.cancelAtPeriodEnd ||
		!same(row.endedAt, update.endedAt)
	);
}

async function reconcileRow(
	row: Row & { stripeSubscriptionId: string },
	stripe: NonNullable<ReconcileDeps["stripe"]>,
	known: ReadonlyMap<string, string>,
): Promise<boolean> {
	const live = await stripe.subscriptions.retrieve(row.stripeSubscriptionId);
	const update = rowUpdate(live, known);
	if (!changed(row, update)) return false;
	// Only the row we read is rewritten: a webhook that landed meanwhile already holds Stripe's state.
	const written = await db
		.update(subscription)
		.set(update)
		.where(and(eq(subscription.id, row.id), eq(subscription.status, row.status ?? "")))
		.returning({ id: subscription.id });
	if (written.length === 0) return false;
	const ended = update.status === "canceled" || update.status === "incomplete_expired";
	await savePremiumAddonQuantity(row.referenceId, ended ? 0 : extractPremiumAddonQuantity(live.items.data, known));
	console.warn(
		`[billing] reconciled ${row.stripeSubscriptionId} for ${row.referenceId}: ${row.status} → ${update.status}, period end ${update.periodEnd?.toISOString() ?? "unchanged"}`,
	);
	return true;
}

function dueRows(now: Date, limit: number) {
	const ago = (ms: number) => new Date(now.getTime() - ms);
	const attempt = billingReconcileAttempts;
	return (
		db
			.select(getTableColumns(subscription))
			.from(subscription)
			.leftJoin(attempt, eq(attempt.subscriptionId, subscription.id))
			.where(
				and(
					inArray(subscription.status, LIVE_STATUSES),
					isNotNull(subscription.stripeSubscriptionId),
					or(
						isNull(attempt.attemptedAt),
						lt(attempt.attemptedAt, ago(RECHECK_MS)),
						and(
							lt(subscription.periodEnd, ago(STALE_AFTER_MS)),
							lt(attempt.attemptedAt, ago(STALE_AFTER_MS)),
							or(eq(attempt.failed, false), lt(attempt.attemptedAt, ago(FAILED_RETRY_MS))),
						),
					),
				),
			)
			// Never asked first, then the longest unasked: rows that fail every time cannot hold up the others.
			.orderBy(sql`${attempt.attemptedAt} asc nulls first`, asc(subscription.periodEnd))
			.limit(limit)
	);
}

async function recordAttempt(subscriptionId: string, now: Date, failed: boolean): Promise<void> {
	await db
		.insert(billingReconcileAttempts)
		.values({ subscriptionId, attemptedAt: now, failed })
		.onConflictDoUpdate({ target: billingReconcileAttempts.subscriptionId, set: { attemptedAt: now, failed } });
}

/** Idempotent and bounded: one run reads at most `limit` rows, each at most once an hour. */
export async function reconcileStaleSubscriptions(deps: ReconcileDeps = {}): Promise<ReconcileResult> {
	const now = deps.now ?? new Date();
	const rows = await dueRows(now, deps.limit ?? RECONCILE_BATCH);
	const result: ReconcileResult = { checked: rows.length, updated: 0, failed: 0 };
	if (rows.length === 0) return result;

	const stripe = deps.stripe ?? getStripeClient();
	const known = await knownCatalogPrices().catch(() => new Map<string, string>());
	// One at a time: a run never bursts the Stripe rate limit.
	await rows.reduce(async (previous, row) => {
		await previous;
		let failed = false;
		try {
			if (await reconcileRow(row as Row & { stripeSubscriptionId: string }, stripe, known)) result.updated += 1;
		} catch (error) {
			// A row the key cannot read (other mode, deleted account) stays as it is; entitlements pause it after a week.
			failed = true;
			result.failed += 1;
			console.error(
				`[billing] could not reconcile ${row.stripeSubscriptionId}:`,
				error instanceof Error ? error.message : error,
			);
		}
		await recordAttempt(row.id, now, failed);
	}, Promise.resolve());
	return result;
}

export interface EndUnpaidCardDeps {
	stripe?: {
		subscriptions: Pick<Stripe["subscriptions"], "cancel">;
		invoices: Pick<Stripe["invoices"], "voidInvoice">;
	};
}

/**
 * A card refused at renewal keeps mobile money closed (the prepaid period must not start after a period never
 * paid) while the customer's bank keeps refusing it: an organization admin can end it at once instead. Its unpaid
 * invoice is voided so no later retry charges it, and the row is written from Stripe's answer, so mobile money
 * opens without waiting for the webhook. False when the organization has no card refused at renewal.
 */
export async function endUnpaidCard(organizationId: string, deps: EndUnpaidCardDeps = {}): Promise<boolean> {
	const rows = await db.select().from(subscription).where(eq(subscription.referenceId, organizationId));
	const card = selectRelevantSubscription(rows);
	if (card?.status !== "past_due" || !card.stripeSubscriptionId) return false;
	const stripe = deps.stripe ?? getStripeClient();
	const ended = await stripe.subscriptions.cancel(card.stripeSubscriptionId);
	const invoice = typeof ended.latest_invoice === "string" ? ended.latest_invoice : ended.latest_invoice?.id;
	if (invoice) {
		// An invoice already paid or voided meanwhile cannot be voided, and needs nothing more.
		await stripe.invoices.voidInvoice(invoice).catch((error: unknown) => {
			console.warn(`[billing] could not void ${invoice}:`, error instanceof Error ? error.message : error);
		});
	}
	const known = await knownCatalogPrices().catch(() => new Map<string, string>());
	await db
		.update(subscription)
		.set(rowUpdate(ended, known))
		.where(and(eq(subscription.id, card.id), eq(subscription.status, "past_due")));
	await savePremiumAddonQuantity(organizationId, 0);
	console.warn(`[billing] ${organizationId} ended its unpaid card subscription ${card.stripeSubscriptionId}`);
	return true;
}
