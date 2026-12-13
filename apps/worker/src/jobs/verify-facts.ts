import { VERIFY_FACTS_QUEUE, verifyRuns } from "@workspace/lib/facts";
import type { Job, PgBoss, QueueOptions } from "pg-boss";

export { VERIFY_FACTS_QUEUE };

export const VERIFY_FACTS_QUEUE_OPTIONS = {
	retryLimit: 2,
	retryDelay: 120,
	retryBackoff: true,
	expireInSeconds: 60 * 30,
} satisfies QueueOptions;

export interface VerifyFactsData {
	brandId: string;
	runIds: string[];
}

/** Answers that mention the brand, judged for the first time: the only ones worth a fact check. */
export async function sendVerifyFacts(boss: Pick<PgBoss, "send">, brandId: string, runIds: string[]): Promise<void> {
	if (runIds.length === 0) return;
	await boss
		.send(VERIFY_FACTS_QUEUE, { brandId, runIds } satisfies VerifyFactsData)
		.catch((error) => console.error("[verify-facts] Couldn't queue a fact check:", error));
}

export async function verifyFactsJob(jobs: Job<VerifyFactsData>[]): Promise<void> {
	for (const job of jobs) {
		const result = await verifyRuns(job.data.brandId, job.data.runIds);
		if (result.checked > 0 || result.failed > 0)
			console.log(
				`[verify-facts] brand ${job.data.brandId}: ${result.checked} checked, ${result.contradictions} errors seen, ${result.failed} failed`,
			);
	}
}
