import * as Sentry from "@sentry/node";
import { type RevenueReportResult, runDueRevenueReports } from "@workspace/deployment/revenue-report";
import { type RevenueNightlyResult, runRevenueNightly } from "@workspace/lib/revenue/nightly";
import type { Job } from "pg-boss";
import { clientReportsEnabled } from "./client-reports";

export const REVENUE_NIGHTLY_QUEUE = "revenue-nightly";
/** Every night at 04:53 UTC, after the ECB's afternoon publication and GA4's overnight processing. */
export const REVENUE_NIGHTLY_CRON = "53 4 * * *";
export { REVENUE_REPORTS_CRON, REVENUE_REPORTS_QUEUE } from "@workspace/deployment/revenue-report";

export interface RevenueJobData {
	source?: "scheduled" | "manual";
}

/** The monthly report needs Resend, like the client reports, and is off where they are. */
export const revenueReportsEnabled = clientReportsEnabled;

export async function revenueNightlyJob(_jobs: Job<RevenueJobData>[]): Promise<RevenueNightlyResult> {
	const result = await runRevenueNightly();
	console.log(`[revenue] rates ${result.rates}, GA4 revenue ${result.ga4} synced, ${result.failed} failed`);
	return result;
}

export async function revenueReportsJob(
	_jobs: Job<RevenueJobData>[],
): Promise<RevenueReportResult & { brands: number }> {
	const result = await runDueRevenueReports({ onError: (error) => Sentry.captureException(error) });
	if (result.brands > 0) {
		console.log(
			`[revenue-reports] ${result.brands} brands: ${result.sent} sent, ${result.skipped} skipped, ${result.failed} failed`,
		);
	}
	return result;
}
