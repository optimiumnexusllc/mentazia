import { type DigestRunResult, runWeeklyDigest } from "@workspace/deployment/digest";
import type { Job } from "pg-boss";

export interface WeeklyDigestData {
	source?: "scheduled" | "manual";
}

/** Sending needs Resend, and demo and white-label deployments e-mail nobody. */
export function weeklyDigestEnabled(env: Record<string, string | undefined> = process.env): boolean {
	const mode = env.DEPLOYMENT_MODE ?? "local";
	if (mode === "demo" || mode === "whitelabel") return false;
	if (env.WEEKLY_DIGEST === "off") return false;
	return Boolean(env.RESEND_API_KEY && env.RESEND_FROM_EMAIL);
}

export async function weeklyDigestJob(_jobs: Job<WeeklyDigestData>[]): Promise<DigestRunResult> {
	const result = await runWeeklyDigest();
	console.log(
		`[digest] ${result.brands} brands, ${result.recipients} recipients: ${result.sent} sent, ${result.skipped} skipped, ${result.failed} failed`,
	);
	return result;
}
