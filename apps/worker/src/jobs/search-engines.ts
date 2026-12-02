import { type NightlyResult, syncAllSearchEngines } from "@workspace/lib/search-engines/sync";
import type { Job } from "pg-boss";

export const SEARCH_ENGINES_QUEUE = "search-engines-sync";
/** Every night at 02:23 UTC: IndexNow for changed pages, then Search Console and Bing figures. */
export const SEARCH_ENGINES_CRON = "23 2 * * *";

export interface SearchEnginesData {
	source?: "scheduled" | "manual";
}

/** Demo deployments have no real sites to send or read. */
export function searchEnginesEnabled(env: Record<string, string | undefined> = process.env): boolean {
	return (env.DEPLOYMENT_MODE ?? "local") !== "demo";
}

export async function searchEnginesJob(_jobs: Job<SearchEnginesData>[]): Promise<NightlyResult> {
	const result = await syncAllSearchEngines();
	console.log(
		`[search-engines] ${result.brands} brands: IndexNow ${result.indexnow}, Google ${result.google}, Bing ${result.bing}, ${result.failed} failed`,
	);
	return result;
}
