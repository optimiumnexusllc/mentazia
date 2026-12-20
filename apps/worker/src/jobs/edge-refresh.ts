import * as Sentry from "@sentry/node";
import { EDGE_REFRESH_QUEUE, refreshAllEdgeSites, refreshEdgeBrand } from "@workspace/lib/edge";
import type { Job } from "pg-boss";

export { EDGE_REFRESH_QUEUE };
/** Nightly, after most sites publish their changes of the day. */
export const EDGE_REFRESH_CRON = "41 3 * * *";

export interface EdgeRefreshData {
	/** One brand, asked from the Edge page; none for the nightly pass over every brand. */
	brandId?: string;
	source?: "scheduled" | "manual";
}

export async function edgeRefreshJob(jobs: Job<EdgeRefreshData>[]): Promise<void> {
	await jobs.reduce(async (previous, job) => {
		await previous;
		const deps = { onError: (error: unknown) => Sentry.captureException(error) };
		const result = job.data.brandId
			? await refreshEdgeBrand(job.data.brandId, deps)
			: await refreshAllEdgeSites(deps);
		console.log(
			`[edge-refresh] ${result.pages} pages read, ${result.changed} new versions to review, ${result.failed} failed`,
		);
	}, Promise.resolve());
}
