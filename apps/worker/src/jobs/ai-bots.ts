import { type AiBotsNightlyResult, runAiBotsNightly } from "@workspace/lib/ai-bots/nightly";
import type { Job } from "pg-boss";

export const AI_BOTS_QUEUE = "ai-bots-nightly";
/** Every night at 03:41 UTC: raw AI traffic events past 30 days are dropped, GA4 figures refreshed and alerts checked. */
export const AI_BOTS_CRON = "41 3 * * *";

export interface AiBotsData {
	source?: "scheduled" | "manual";
}

export async function aiBotsJob(_jobs: Job<AiBotsData>[]): Promise<AiBotsNightlyResult> {
	const result = await runAiBotsNightly();
	console.log(
		`[ai-bots] purged ${result.purged} raw events, GA4 ${result.ga4} synced, ${result.failed} failed, ${result.alerts} open alerts, ${result.alertFailures} alert checks failed`,
	);
	return result;
}
