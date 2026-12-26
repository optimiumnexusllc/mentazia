/**
 * DataForSEO is paid per request, so rank checks and link refreshes, by hand or
 * weekly, are booked against the brand's monthly budget (zero without an active
 * plan) before they run, and settled at what they really cost.
 */

import { reserveBudget, settleBudget } from "../demand/budget";
import { syncBacklinks } from "./backlinks-sync";
import { checkRanks, ENGINES, keywordCount, type RankCheckResult } from "./ranks-sync";

/** A live SERP task with the AI Overview loaded, rounded up: what one keyword costs on one engine. */
export const RANK_TASK_USD = 0.004;

/** One link refresh, rounded up: at most 14 Backlinks requests at $0.02, plus their rows. */
export const BACKLINKS_SYNC_USD = 0.4;

/** Checks the given keywords (all of them when omitted); null when the check doesn't fit in what is left. */
export async function budgetedRankCheck(
	brandId: string,
	options: { keywordIds?: string[]; now?: Date } = {},
): Promise<RankCheckResult | null> {
	const count = options.keywordIds?.length ?? (await keywordCount(brandId));
	const reserved = count * ENGINES.length * RANK_TASK_USD;
	if (!(await reserveBudget(brandId, reserved, options.now))) return null;
	const result = await checkRanks(brandId, { keywordIds: options.keywordIds }).catch(async (error: unknown) => {
		await settleBudget(brandId, reserved, 0, options.now);
		throw error;
	});
	await settleBudget(brandId, reserved, result.checked * RANK_TASK_USD, options.now);
	return result;
}

/** Refreshes the link profile; null when it doesn't fit. The booking stays: a failed sync may have been billed. */
export async function budgetedBacklinksSync(
	brandId: string,
	now = new Date(),
): Promise<{ ok: boolean; code?: string } | null> {
	if (!(await reserveBudget(brandId, BACKLINKS_SYNC_USD, now))) return null;
	return syncBacklinks(brandId, now);
}
