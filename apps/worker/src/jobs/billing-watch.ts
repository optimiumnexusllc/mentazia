import { checkBillingAlerts } from "@workspace/deployment/billing/tracking";
import type { Job } from "pg-boss";

export const BILLING_WATCH_QUEUE = "billing-watch";
/** Hourly: a dispute missed by the webhook path, a burst of failed payments, or a webhook gone silent. */
export const BILLING_WATCH_CRON = "23 * * * *";

export interface BillingWatchData {
	source?: "scheduled" | "manual";
}

/** Only cloud bills through Stripe. */
export function billingWatchEnabled(): boolean {
	return (
		process.env.DEPLOYMENT_MODE === "cloud" &&
		Boolean(process.env.STRIPE_SECRET_KEY) &&
		process.env.BILLING_WATCH_DISABLED !== "1"
	);
}

export async function billingWatchJob(_jobs: Job<BillingWatchData>[]) {
	const sent = await checkBillingAlerts();
	console.log(`[billing] ${sent.length} alert(s) sent: ${sent.map((alert) => alert.kind).join(", ") || "none"}`);
	return { sent: sent.map((alert) => alert.key) };
}
