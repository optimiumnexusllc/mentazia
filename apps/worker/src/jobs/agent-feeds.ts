import { refreshAllFeeds } from "@workspace/lib/agentic/store";
import type { Job } from "pg-boss";

export const AGENT_FEEDS_QUEUE = "agent-feeds";
/** Nightly, after shops update stock and prices for the day. */
export const AGENT_FEEDS_CRON = "17 4 * * *";

export interface AgentFeedsData {
	source?: "scheduled" | "manual";
}

export async function agentFeedsJob(_jobs: Job<AgentFeedsData>[]): Promise<{ refreshed: number; failed: number }> {
	const result = await refreshAllFeeds();
	if (result.refreshed + result.failed > 0) {
		console.log(`[agent-feeds] refreshed ${result.refreshed} product feeds, ${result.failed} failed`);
	}
	return result;
}
