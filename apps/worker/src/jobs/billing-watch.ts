import { reconcileStaleSubscriptions } from "@workspace/deployment/billing/reconcile";
import {
	BILLING_BACKFILL_QUEUE,
	type BillingBackfillData,
	checkBillingAlerts,
	runStripeBackfill,
} from "@workspace/deployment/billing/tracking";
import type { Job } from "pg-boss";

export { BILLING_BACKFILL_QUEUE, type BillingBackfillData };

export const BILLING_WATCH_QUEUE = "billing-watch";
/**
 * Hourly: a dispute missed by the webhook path, a burst of failed payments, a webhook gone silent, and
 * subscriptions still "active" past their period, re-read from Stripe.
 */
export const BILLING_WATCH_CRON = "23 * * * *";

export interface BillingWatchData {
	source?: "scheduled" | "manual";
}

/** Only cloud bills through Stripe. */
export function billingBackfillEnabled(): boolean {
	return process.env.DEPLOYMENT_MODE === "cloud" && Boolean(process.env.STRIPE_SECRET_KEY);
}

export function billingWatchEnabled(): boolean {
	return billingBackfillEnabled() && process.env.BILLING_WATCH_DISABLED !== "1";
}

/** "Catch up from Stripe", started from /admin/billing/suivi, which recorded the run before queuing it. */
export async function billingBackfillJob(jobs: Job<BillingBackfillData>[]) {
	const results = await jobs.reduce<Promise<{ runId: string; inserted: number }[]>>(async (previous, job) => {
		const done = await previous;
		const result = await runStripeBackfill(job.data.requestedBy, job.data.runId);
		console.log(`[billing] catch-up ${result.runId}: ${result.read} read, ${result.inserted} added`);
		return [...done, { runId: result.runId, inserted: result.inserted }];
	}, Promise.resolve([]));
	return { runs: results };
}

export async function billingWatchJob(_jobs: Job<BillingWatchData>[]) {
	const reconciled = await reconcileStaleSubscriptions();
	if (reconciled.checked > 0) {
		console.log(
			`[billing] reconcile: ${reconciled.checked} stale, ${reconciled.updated} updated, ${reconciled.failed} failed`,
		);
	}
	const sent = await checkBillingAlerts();
	console.log(`[billing] ${sent.length} alert(s) sent: ${sent.map((alert) => alert.kind).join(", ") || "none"}`);
	return { sent: sent.map((alert) => alert.key), reconciled };
}
