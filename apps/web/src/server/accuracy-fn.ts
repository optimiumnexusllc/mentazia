/**
 * Exactitude: what AI answers get wrong about a brand, measured against the facts the
 * customer vouches for, and the fact sheet itself.
 */

import { createServerFn } from "@tanstack/react-start";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import {
	type AccuracyOverview,
	accuracyOverview,
	ERROR_STATUSES,
	type ErrorView,
	errorDetail,
	type FactView,
	factInputSchema,
	listErrors,
	listFacts,
	MAX_FACTS,
	type OccurrenceView,
	saveFacts,
	setErrorStatus,
	uncheckedRecentRuns,
	VERIFY_FACTS_QUEUE,
} from "@workspace/lib/facts";
import { type FactProposal, proposeFacts } from "@workspace/lib/facts/prefill";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireBrandSession, requireBrandWrite } from "@/lib/auth/helpers";
import { getBoss } from "@/lib/boss-client";
import { takeManualSlot } from "@/lib/manual-slot";
import { takeFactProposalRun } from "./fact-proposals";

const brandInput = z.object({ brandId: z.string() });
const CLOSED_STATUSES = ["fixed", "ignored", "false_positive"];
const PREFILL_GAP_MS = 120_000;

export interface AccuracyView {
	overview: AccuracyOverview;
	open: ErrorView[];
	closed: ErrorView[];
	factCount: number;
}

export const getAccuracyFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<AccuracyView> => {
		await requireBrandSession(data.brandId);
		const [overview, open, closed, facts] = await Promise.all([
			accuracyOverview(data.brandId),
			listErrors(data.brandId),
			listErrors(data.brandId, { statuses: CLOSED_STATUSES }),
			listFacts(data.brandId),
		]);
		return { overview, open, closed, factCount: facts.length };
	});

export const getAccuracyErrorFn = createServerFn({ method: "GET" })
	.validator(z.object({ brandId: z.string(), errorId: z.uuid() }))
	.handler(async ({ data }): Promise<{ error: ErrorView; occurrences: OccurrenceView[] } | null> => {
		await requireBrandSession(data.brandId);
		return errorDetail(data.brandId, data.errorId);
	});

export const setAccuracyErrorStatusFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), errorId: z.uuid(), status: z.enum(ERROR_STATUSES) }))
	.handler(async ({ data }): Promise<{ ok: boolean }> => {
		await requireBrandWrite(data.brandId);
		return { ok: await setErrorStatus(data.brandId, data.errorId, data.status) };
	});

export const getFactsFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<FactView[]> => {
		await requireBrandSession(data.brandId);
		return listFacts(data.brandId);
	});

/** Answers from the last few days are checked as soon as there are facts to check them against. */
async function catchUp(brandId: string): Promise<void> {
	const runIds = await uncheckedRecentRuns(brandId);
	if (runIds.length === 0) return;
	const boss = await getBoss();
	await boss.send(VERIFY_FACTS_QUEUE, { brandId, runIds });
}

export const saveFactsFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), facts: z.array(factInputSchema).max(MAX_FACTS) }))
	.handler(async ({ data }): Promise<FactView[]> => {
		await requireBrandWrite(data.brandId);
		const saved = await saveFacts(data.brandId, data.facts);
		if (saved > 0) await catchUp(data.brandId).catch((error) => console.error("[accuracy] catch-up failed:", error));
		return listFacts(data.brandId);
	});

export const proposeFactsFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<FactProposal[]> => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`facts-prefill:${data.brandId}`, PREFILL_GAP_MS);
		await takeFactProposalRun(data.brandId);
		const [brand] = await db
			.select({ name: brands.name, website: brands.website })
			.from(brands)
			.where(eq(brands.id, data.brandId));
		if (!brand) return [];
		return proposeFacts(brand);
	});
