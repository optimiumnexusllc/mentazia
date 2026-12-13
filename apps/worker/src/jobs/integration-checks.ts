import { sendEmail } from "@workspace/deployment/email";
import { dailyIntegrationCheck } from "@workspace/deployment/integration-bench";
import type { Job } from "pg-boss";

export const INTEGRATION_CHECKS_QUEUE = "integration-checks";
/** Daily at 06:41 UTC, early in the operator's day in West Africa and Europe; free probes only. */
export const INTEGRATION_CHECKS_CRON = "41 6 * * *";

export interface IntegrationChecksData {
	source?: "scheduled" | "manual";
}

export function integrationChecksEnabled(): boolean {
	return process.env.INTEGRATION_CHECKS_DISABLED !== "1";
}

export async function integrationChecksJob(_jobs: Job<IntegrationChecksData>[]) {
	const canEmail = Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL);
	const { run, broken, alerted } = await dailyIntegrationCheck({ sendEmail: canEmail ? sendEmail : undefined });
	console.log(
		`[integrations] ${run.summary.ok ?? 0} ok, ${run.summary.warn ?? 0} warn, ${run.summary.ko ?? 0} ko; ${broken.length} new failure(s), ${alerted} alert(s) sent`,
	);
	return { runId: run.id, summary: run.summary, newFailures: broken.map((result) => result.id), alerted };
}
