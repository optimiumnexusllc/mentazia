import { type DemandRoundResult, refreshAllPromptDemand } from "@workspace/lib/content";
import type { Job } from "pg-boss";

export const CONTENT_DEMAND_QUEUE = "content-demand-refresh";
/** Every day at 04:41 UTC; each brand's volumes are only fetched again once they are a month old. */
export const CONTENT_DEMAND_CRON = "41 4 * * *";

export interface ContentDemandData {
	source?: "scheduled" | "manual";
}

export async function contentDemandJob(_jobs: Job<ContentDemandData>[]): Promise<DemandRoundResult> {
	const result = await refreshAllPromptDemand();
	console.log(
		`[content-demand] ${result.brands} brands due: ${result.refreshed} refreshed, ${result.failed} failed, about $${result.costUsd.toFixed(2)}`,
	);
	return result;
}
