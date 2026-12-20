/**
 * The webhook is the usual writer of subscription rows, but @better-auth/stripe answers 200 even when its
 * handler fails and applies events in arrival order, so a lost or late delivery can leave a row "active"
 * after Stripe ended it. This second writer re-reads from Stripe every live row whose period is over and
 * writes what Stripe says, the same fields the plugin writes.
 */

import { catalogPriceKey, catalogPriceRole, knownCatalogPrices } from "@workspace/lib/billing/catalog-prices";
import { db } from "@workspace/lib/db/db";
import { subscription } from "@workspace/lib/db/schema";
import { and, asc, eq, inArray, isNotNull, lt } from "drizzle-orm";
import type Stripe from "stripe";
import { extractPremiumAddonQuantity, isPremiumAddonItem, savePremiumAddonQuantity } from "./addon";
import { getStripeClient } from "./stripe-client";

const LIVE_STATUSES = ["active", "trialing", "past_due"];
/** Stripe renews at the period end; an hour later the webhook should have moved the period. */
const MS_PER_SECOND = 1000;
const STALE_AFTER_MS = 3_600_000;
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

/** Idempotent and bounded: rows Stripe confirms leave the stale set, and one run reads at most `limit` of them. */
export async function reconcileStaleSubscriptions(deps: ReconcileDeps = {}): Promise<ReconcileResult> {
	const now = deps.now ?? new Date();
	const rows = await db
		.select()
		.from(subscription)
		.where(
			and(
				inArray(subscription.status, LIVE_STATUSES),
				isNotNull(subscription.stripeSubscriptionId),
				lt(subscription.periodEnd, new Date(now.getTime() - STALE_AFTER_MS)),
			),
		)
		.orderBy(asc(subscription.periodEnd))
		.limit(deps.limit ?? RECONCILE_BATCH);
	const result: ReconcileResult = { checked: rows.length, updated: 0, failed: 0 };
	if (rows.length === 0) return result;

	const stripe = deps.stripe ?? getStripeClient();
	const known = await knownCatalogPrices().catch(() => new Map<string, string>());
	// One at a time: a run never bursts the Stripe rate limit.
	await rows.reduce(async (previous, row) => {
		await previous;
		try {
			if (await reconcileRow(row as Row & { stripeSubscriptionId: string }, stripe, known)) result.updated += 1;
		} catch (error) {
			// A row the key cannot read (other mode, deleted account) stays as it is; entitlements pause it after a week.
			result.failed += 1;
			console.error(
				`[billing] could not reconcile ${row.stripeSubscriptionId}:`,
				error instanceof Error ? error.message : error,
			);
		}
	}, Promise.resolve());
	return result;
}
