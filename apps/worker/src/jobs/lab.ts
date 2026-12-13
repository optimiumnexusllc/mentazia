import { sendEmail } from "@workspace/deployment/email";
import {
	type EvaluationResult,
	evaluateAllAlerts,
	failStaleLabTests,
	LAB_SIMULATION_QUEUE,
	runLabTest,
} from "@workspace/lib/lab";
import type { Job } from "pg-boss";
import { mentionAnalyzer } from "../mention-judge";

export { LAB_SIMULATION_QUEUE };
export const LAB_ALERTS_QUEUE = "lab-alerts";
/** Hourly at :17, after the rollup refreshes have caught up with the hour's runs. */
export const LAB_ALERTS_CRON = "17 * * * *";

export interface LabSimulationData {
	testId: string;
}

export interface LabAlertsData {
	source?: "scheduled" | "manual";
}

async function sweepStaleTests(): Promise<void> {
	const failed = await failStaleLabTests();
	if (failed > 0) console.log(`[lab] ${failed} test(s) stuck running failed, unused calls given back`);
}

export async function labSimulationJob(jobs: Job<LabSimulationData>[]): Promise<void> {
	await sweepStaleTests();
	for (const job of jobs) {
		await runLabTest(job.data.testId, { analyzer: mentionAnalyzer() });
	}
}

/** E-mail channels need Resend; the other channels work without it. */
function emailSender() {
	return process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL ? sendEmail : undefined;
}

export async function labAlertsJob(_jobs: Job<LabAlertsData>[]): Promise<EvaluationResult> {
	await sweepStaleTests();
	const result = await evaluateAllAlerts({ sendEmail: emailSender() });
	console.log(
		`[alerts] ${result.rules} rules: ${result.sent} sent, ${result.failed} failed, ${result.deduplicated} already sent, ${result.throttled} held back`,
	);
	return result;
}
