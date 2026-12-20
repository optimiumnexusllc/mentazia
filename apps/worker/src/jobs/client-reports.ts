import * as Sentry from "@sentry/node";
import { type ClientReportsRunResult, runDueClientReports } from "@workspace/deployment/client-reports";
import type { Job } from "pg-boss";

export interface ClientReportsData {
	source?: "scheduled" | "manual";
}

/** Sending needs Resend, and demo and white-label deployments e-mail nobody. */
export function clientReportsEnabled(env: Record<string, string | undefined> = process.env): boolean {
	const mode = env.DEPLOYMENT_MODE ?? "local";
	if (mode === "demo" || mode === "whitelabel") return false;
	if (env.CLIENT_REPORTS === "off") return false;
	return Boolean(env.RESEND_API_KEY && env.RESEND_FROM_EMAIL);
}

export async function clientReportsJob(_jobs: Job<ClientReportsData>[]): Promise<ClientReportsRunResult> {
	const result = await runDueClientReports({ onError: (error) => Sentry.captureException(error) });
	if (result.schedules > 0) {
		console.log(
			`[client-reports] ${result.schedules} schedules: ${result.sent} sent, ${result.skipped} skipped, ${result.failed} failed`,
		);
	}
	return result;
}
