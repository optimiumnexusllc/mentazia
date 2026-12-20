/**
 * Server-only helpers for the async brand-analysis job. All pg-boss coupling
 * for the onboarding analysis lives here (on top of ./brand-jobs) so the
 * server functions in `@/server/onboarding` stay free of direct db imports.
 */

import { tl } from "@workspace/i18n";
import { extractDomain } from "@workspace/lib/citations/domain-categories";
import { ANALYZE_BRAND_RUNS_PER_DAY } from "@workspace/lib/constants";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import { getOrgEntitlements } from "@workspace/lib/entitlements";
import type { AiLocale } from "@workspace/lib/markets";
import { cleanOnboardingUrl, type OnboardingSuggestion } from "@workspace/lib/onboarding";
import { eq } from "drizzle-orm";
import { getBoss } from "@/lib/boss-client";
import {
	brandJobs,
	cancelLatestBrandJob,
	describeWait,
	IN_FLIGHT_STATES,
	readBrandJob,
	runsInLastDay,
} from "@/lib/brand-jobs";
import { takeManualSlot } from "@/lib/manual-slot";

const ANALYZE_BRAND_QUEUE = "analyze-brand";

const START_GAP_MS = 30_000;

const GENERIC_FAILURE = "L’analyse de la marque a échoué. Veuillez réessayer.";

/** Discriminated status returned to the wizard while it polls. */
export type AnalyzeBrandStatus =
	| { status: "pending" }
	| { status: "done"; suggestion: OnboardingSuggestion }
	| { status: "failed"; error: string };

export interface AnalyzeBrandInput {
	/** Brand id (== org id) the analysis belongs to. Must be access-checked by the caller. */
	brandId: string;
	/** Ignored: the job reads the brand's stored site and name, so a caller can't point it elsewhere. */
	website?: string;
	brandName?: string;
	/** The market prompts are suggested for, as the person confirmed it. */
	market?: AiLocale;
}

/**
 * The page an enqueued job will actually read. Two runs are "the same" only if
 * they research the same URL — `nike.com/golf` and `nike.com/running` share a
 * domain but produce completely different suggestions.
 */
function analysisKey(website: string): string {
	return cleanOnboardingUrl(website) || extractDomain(website);
}

/**
 * Enqueue a brand analysis of the brand's own site, deduped by the page it runs for.
 *
 * If an analysis for this page is already in flight we reuse it instead of
 * paying for a second run; once a job reaches a terminal state a fresh analysis
 * is allowed again (so "try again" works), within a daily cap per brand and
 * only while the organization's plan runs.
 *
 * We guard with an explicit in-flight check rather than pg-boss's `singletonKey`
 * because that would be a no-op here: `singleton_key` only enforces uniqueness
 * under a non-standard queue policy (short/singleton/stately) or with a
 * `singletonSeconds` window, and this queue uses the default `standard` policy
 * with no window. The manual slot, taken after the checks, keeps two clicks
 * racing past them from both enqueuing.
 */
export async function enqueueAnalyzeBrand(input: AnalyzeBrandInput): Promise<void> {
	const brand = await db.query.brands.findFirst({ where: eq(brands.id, input.brandId) });
	if (!brand) throw new Error("Brand not found");
	const entitlements = await getOrgEntitlements(brand.organizationId);
	if (!entitlements.unlimited && !entitlements.trackingActive) {
		throw new Error(
			tl("L’analyse de la marque demande une offre active.", "Analyzing the brand needs an active plan."),
		);
	}

	const job = { ...input, website: brand.website || (input.website ?? ""), brandName: brand.name };
	const key = analysisKey(job.website);
	const jobs = await brandJobs(ANALYZE_BRAND_QUEUE, input.brandId);
	const latest = jobs[0];
	const latestWebsite = typeof latest?.data?.website === "string" ? latest.data.website : "";
	if (latest && IN_FLIGHT_STATES.has(latest.state) && analysisKey(latestWebsite) === key) {
		return;
	}

	const { used, resetsAt } = runsInLastDay(jobs);
	if (used >= ANALYZE_BRAND_RUNS_PER_DAY) {
		throw new Error(
			tl(
				`Cette marque a déjà été analysée ${ANALYZE_BRAND_RUNS_PER_DAY} fois aujourd’hui. Réessayez dans ${describeWait(resetsAt)}.`,
				`This brand has been analyzed ${ANALYZE_BRAND_RUNS_PER_DAY} times today. Try again in ${describeWait(resetsAt)}.`,
			),
		);
	}
	takeManualSlot(`analyze-brand:${input.brandId}`, START_GAP_MS);

	const boss = await getBoss();
	await boss.send(ANALYZE_BRAND_QUEUE, job);
}

export async function getAnalyzeBrandStatus(brandId: string): Promise<AnalyzeBrandStatus> {
	const job = await readBrandJob<OnboardingSuggestion>(ANALYZE_BRAND_QUEUE, brandId, GENERIC_FAILURE);
	return job.status === "done" ? { status: "done", suggestion: job.output } : job;
}

export async function cancelAnalyzeBrand(brandId: string): Promise<void> {
	await cancelLatestBrandJob(ANALYZE_BRAND_QUEUE, brandId);
}
