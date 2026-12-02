import { type NightlyResult, syncAllSearchEngines } from "@workspace/lib/search-engines/nightly";
import type { Job } from "pg-boss";

export const SEARCH_ENGINES_QUEUE = "search-engines-sync";
/**
 * Every night at 02:23 UTC: IndexNow, Search Console, Bing and index coverage; once a
 * week per brand: keyword positions, links and the pages AI assistants cite.
 */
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
		`[search-engines] ${result.brands} brands: IndexNow ${result.indexnow}, Google ${result.google}, Bing ${result.bing}, coverage ${result.coverage}, ranks ${result.ranks}, links ${result.backlinks}, cited sources ${result.citedSources}, ${result.failed} failed`,
	);
	return result;
}
