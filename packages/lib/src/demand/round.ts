/**
 * The worker's rounds: topics and volumes once a month, prompt discovery once a
 * week, per brand, only when due. Running a round twice changes nothing more:
 * every write is keyed (topic key, question key) and paid answers are cached.
 */

import { and, eq, isNull, lt, or } from "drizzle-orm";
import { db } from "../db/db";
import { brands, prompts } from "../db/schema";
import { brandDemandState } from "../db/schema-demand";
import { discoverPrompts } from "./discovery";
import { refreshAiMode } from "./serp";
import { refreshTopics } from "./topics";

const DAY_MS = 86_400_000;
export const TOPICS_EVERY_DAYS = 28;
export const DISCOVERY_EVERY_DAYS = 7;

export interface DemandRoundResult {
	brands: number;
	topics: number;
	discoveries: number;
	failed: number;
	costUsd: number;
}

export async function dueBrands(now: Date): Promise<{ id: string; topics: boolean; discovery: boolean }[]> {
	const topicsBefore = new Date(now.getTime() - TOPICS_EVERY_DAYS * DAY_MS);
	const discoveryBefore = new Date(now.getTime() - DISCOVERY_EVERY_DAYS * DAY_MS);
	const rows = await db
		.selectDistinct({ id: brands.id, topicsAt: brandDemandState.topicsAt, discoveryAt: brandDemandState.discoveryAt })
		.from(brands)
		.innerJoin(prompts, and(eq(prompts.brandId, brands.id), eq(prompts.enabled, true)))
		.leftJoin(brandDemandState, eq(brandDemandState.brandId, brands.id))
		.where(
			and(
				eq(brands.enabled, true),
				or(
					isNull(brandDemandState.topicsAt),
					lt(brandDemandState.topicsAt, topicsBefore),
					isNull(brandDemandState.discoveryAt),
					lt(brandDemandState.discoveryAt, discoveryBefore),
				),
			),
		);
	return rows.map((row) => ({
		id: row.id,
		topics: row.topicsAt === null || row.topicsAt < topicsBefore,
		discovery: row.discoveryAt === null || row.discoveryAt < discoveryBefore,
	}));
}

/** One brand: topics first (discovery files prompts into them), then AI Mode, then discovery. */
export async function refreshBrandDemand(
	brandId: string,
	what: { topics: boolean; discovery: boolean },
	options: { fetcher?: typeof fetch; now?: Date } = {},
): Promise<{ costUsd: number }> {
	let costUsd = 0;
	if (what.topics) {
		costUsd += (await refreshTopics(brandId, options)).costUsd;
		costUsd += (await refreshAiMode(brandId, options)).costUsd;
	}
	if (what.discovery) costUsd += (await discoverPrompts(brandId, options)).costUsd;
	return { costUsd };
}

export async function demandRound(now = new Date()): Promise<DemandRoundResult> {
	const due = await dueBrands(now);
	const result: DemandRoundResult = { brands: due.length, topics: 0, discoveries: 0, failed: 0, costUsd: 0 };
	for (const brand of due) {
		try {
			const outcome = await refreshBrandDemand(brand.id, brand, { now });
			result.topics += brand.topics ? 1 : 0;
			result.discoveries += brand.discovery ? 1 : 0;
			result.costUsd += outcome.costUsd;
		} catch (error) {
			result.failed++;
			console.error(`[demand] brand ${brand.id} failed`, error);
		}
	}
	return result;
}

/** The worker queue: no brand means the scheduled round, a brand means a refresh asked by hand. */
export const DEMAND_QUEUE = "demand-refresh";

export interface DemandJobData {
	brandId?: string;
	topics?: boolean;
	discovery?: boolean;
}
