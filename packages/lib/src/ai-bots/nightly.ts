/**
 * Every night: raw events past 30 days are dropped, GA4 figures are refreshed for brands that linked a property, and
 * the alerts of every brand that sends data are checked.
 */

import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "../db/db";
import { brands } from "../db/schema";
import { aiCollectSettings } from "../db/schema-ai-bots";
import { googleServiceAccount } from "../search-engines/sync";
import { runAlertChecks } from "./alerts-store";
import { syncGa4 } from "./ga4";
import { purgeRawEvents } from "./ingest";

export interface AiBotsNightlyResult {
	purged: number;
	ga4: number;
	failed: number;
	alerts: number;
	alertFailures: number;
}

export async function runAiBotsNightly(now = new Date()): Promise<AiBotsNightlyResult> {
	const purged = await purgeRawEvents(now);
	const account = googleServiceAccount();
	const linked = account
		? await db
				.select({ brandId: aiCollectSettings.brandId })
				.from(aiCollectSettings)
				.innerJoin(brands, eq(brands.id, aiCollectSettings.brandId))
				.where(and(isNotNull(aiCollectSettings.ga4Property), eq(brands.enabled, true)))
		: [];
	const results = await linked.reduce<Promise<boolean[]>>(async (done, row) => {
		const list = await done;
		const result = await syncGa4(row.brandId, account, { now }).catch(() => ({ ok: false }) as const);
		return [...list, result.ok];
	}, Promise.resolve([]));
	const checks = await runAlertChecks(now);
	return {
		purged,
		ga4: results.filter(Boolean).length,
		failed: results.filter((ok) => !ok).length,
		alerts: checks.alerts,
		alertFailures: checks.failed,
	};
}
