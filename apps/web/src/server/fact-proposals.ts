/**
 * Proposing a fact sheet reads the brand's site and calls a model, in the request
 * itself: it needs an active plan, and a brand gets a few a day, counted in the
 * database so every instance and every restart share the count.
 */

import { tl } from "@workspace/i18n";
import { FACT_PROPOSAL_RUNS_PER_DAY } from "@workspace/lib/constants";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import { getOrgEntitlements } from "@workspace/lib/entitlements";
import { eq } from "drizzle-orm";
import { describeWait } from "@/lib/brand-jobs";
import { DAY_MS, takeSlot, windowStart } from "./public-limits";

export interface FactProposalDeps {
	entitlements?: typeof getOrgEntitlements;
	now?: Date;
}

/** Throws, with a message for the user, when the brand may not run another proposal now. */
export async function takeFactProposalRun(brandId: string, deps: FactProposalDeps = {}): Promise<void> {
	const now = deps.now ?? new Date();
	const [brand] = await db.select({ organizationId: brands.organizationId }).from(brands).where(eq(brands.id, brandId));
	if (!brand) throw new Error("Brand not found");
	const entitlements = await (deps.entitlements ?? getOrgEntitlements)(brand.organizationId);
	if (!entitlements.unlimited && !entitlements.trackingActive) {
		throw new Error(tl("Proposer les faits demande une offre active.", "Proposing the facts needs an active plan."));
	}
	const limit = { key: `facts-prefill:${brandId}`, max: FACT_PROPOSAL_RUNS_PER_DAY, windowMs: DAY_MS };
	if (await takeSlot(limit, now)) return;
	const wait = describeWait(new Date(windowStart(DAY_MS, now).getTime() + DAY_MS), now.getTime());
	throw new Error(
		tl(
			`Les faits de cette marque ont déjà été proposés ${FACT_PROPOSAL_RUNS_PER_DAY} fois aujourd’hui. Réessayez dans ${wait}.`,
			`Facts have already been proposed ${FACT_PROPOSAL_RUNS_PER_DAY} times today for this brand. Try again in ${wait}.`,
		),
	);
}
