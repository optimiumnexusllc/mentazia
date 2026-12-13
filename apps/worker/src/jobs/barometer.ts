import { barometerEnabled, pruneBarometerAnswers, runBarometer } from "@workspace/lib/proof/barometer/run";
import type { Job } from "pg-boss";

export const BAROMETER_QUEUE = "barometer";
/** The first five mornings of each month: the first run reads everything, the others resume what failed. */
export const BAROMETER_CRON = "23 5 1-5 * *";

export interface BarometerData {
	source?: "scheduled" | "manual";
	panelId?: string;
}

export { barometerEnabled };

export async function barometerJob(jobs: Job<BarometerData>[]) {
	const panelId = jobs.find((job) => job.data?.panelId)?.data.panelId;
	const result = await runBarometer({ panelId });
	await pruneBarometerAnswers();
	console.log(
		`[barometer] ${result.panels} panel(s), ${result.calls} call(s), ${result.skippedForBudget} skipped for the monthly budget`,
	);
	return result;
}
