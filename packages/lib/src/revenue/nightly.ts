/**
 * Every night: the ECB's reference rates when the operator turned that source on (REVENUE_FX_SOURCE=ecb), then
 * the GA4 revenue of every brand that linked a property. The monthly reports due are listed for the sender.
 */

import { and, eq, isNotNull, ne, or, isNull, sql } from "drizzle-orm";
import { db } from "../db/db";
import { brands } from "../db/schema";
import { aiCollectSettings } from "../db/schema-ai-bots";
import { revenueSettings } from "../db/schema-roi";
import { googleServiceAccount } from "../search-engines/sync";
import { ECB_SOURCE, fetchEcbRates } from "./fx";
import { syncGa4Revenue } from "./ga4-revenue";
import { previousMonth } from "./report";
import { saveReferenceRates } from "./store";

export function fxSource(env: Record<string, string | undefined> = process.env): typeof ECB_SOURCE | null {
	return env.REVENUE_FX_SOURCE?.trim().toLowerCase() === ECB_SOURCE ? ECB_SOURCE : null;
}

export interface RevenueNightlyResult {
	rates: number | "off" | "failed";
	ga4: number;
	failed: number;
}

async function refreshRates(fetcher: typeof fetch): Promise<RevenueNightlyResult["rates"]> {
	if (!fxSource()) return "off";
	try {
		return await saveReferenceRates(await fetchEcbRates(fetcher));
	} catch (error) {
		console.error("[revenue] ECB rates failed:", error);
		return "failed";
	}
}

export async function runRevenueNightly(
	options: { now?: Date; fetcher?: typeof fetch } = {},
): Promise<RevenueNightlyResult> {
	const now = options.now ?? new Date();
	const fetcher = options.fetcher ?? fetch;
	const rates = await refreshRates(fetcher);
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
		const result = await syncGa4Revenue(row.brandId, account, { now, fetcher }).catch(() => ({ ok: false }) as const);
		return [...list, result.ok];
	}, Promise.resolve([]));
	return { rates, ga4: results.filter(Boolean).length, failed: results.filter((ok) => !ok).length };
}

/** Brands with recipients whose report for last month has not gone out yet. */
export async function dueRevenueReports(now = new Date()): Promise<{ brandId: string; month: string }[]> {
	const { month } = previousMonth(now);
	const rows = await db
		.select({ brandId: revenueSettings.brandId })
		.from(revenueSettings)
		.innerJoin(brands, eq(brands.id, revenueSettings.brandId))
		.where(
			and(
				eq(brands.enabled, true),
				sql`cardinality(${revenueSettings.reportRecipients}) > 0`,
				or(isNull(revenueSettings.reportLastMonth), ne(revenueSettings.reportLastMonth, month)),
			),
		);
	return rows.map((row) => ({ brandId: row.brandId, month }));
}
