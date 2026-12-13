import {
	DEMAND_QUEUE,
	type DemandJobData,
	type DemandRoundResult,
	demandRound,
	refreshBrandDemand,
} from "@workspace/lib/demand";
import type { Job } from "pg-boss";

export { DEMAND_QUEUE };
/**
 * Every day at 05:13 UTC, after the night's rank checks: each brand's topics and volumes
 * once a month, its prompt discovery once a week, only when due.
 */
export const DEMAND_CRON = "13 5 * * *";

export async function demandJob(jobs: Job<DemandJobData>[]): Promise<DemandRoundResult[]> {
	const results: DemandRoundResult[] = [];
	for (const job of jobs) {
		const { brandId, topics = true, discovery = true } = job.data ?? {};
		if (brandId) {
			const { costUsd } = await refreshBrandDemand(brandId, { topics, discovery });
			results.push({ brands: 1, topics: topics ? 1 : 0, discoveries: discovery ? 1 : 0, failed: 0, costUsd });
			continue;
		}
		const result = await demandRound();
		console.log(
			`[demand] ${result.brands} brands due: ${result.topics} topic maps, ${result.discoveries} discoveries, ${result.failed} failed, about $${result.costUsd.toFixed(2)}`,
		);
		results.push(result);
	}
	return results;
}
