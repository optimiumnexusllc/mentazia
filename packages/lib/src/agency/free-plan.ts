/**
 * The free plan needs no card: an org admin takes it from the plan picker. One
 * free organization per person, so a second workspace means choosing a paid plan.
 */

import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { organizationFreePlans } from "../db/schema-agency";
import { isUniqueViolation } from "../db/unique-names";
import { getOrgEntitlements } from "../entitlements";

const FREE_PLAN_USER_INDEX = "organization_free_plans_user_idx";

export type FreePlanResult = { ok: true } | { ok: false; reason: "has-plan" | "already-used" };

/** False once the person has taken the free plan for another organization. */
export async function freePlanAvailable(organizationId: string, userId: string): Promise<boolean> {
	const [used] = await db
		.select({ organizationId: organizationFreePlans.organizationId })
		.from(organizationFreePlans)
		.where(eq(organizationFreePlans.activatedByUserId, userId))
		.limit(1);
	return !used || used.organizationId === organizationId;
}

export async function activateFreePlan(organizationId: string, userId: string): Promise<FreePlanResult> {
	const entitlements = await getOrgEntitlements(organizationId);
	if (entitlements.unlimited || entitlements.standing !== "none") return { ok: false, reason: "has-plan" };
	if (!(await freePlanAvailable(organizationId, userId))) return { ok: false, reason: "already-used" };
	try {
		// Only a second request for the same organization is harmless; one per person is the unique index's job.
		await db
			.insert(organizationFreePlans)
			.values({ organizationId, activatedByUserId: userId })
			.onConflictDoNothing({ target: organizationFreePlans.organizationId });
	} catch (error) {
		if (isUniqueViolation(error, FREE_PLAN_USER_INDEX)) return { ok: false, reason: "already-used" };
		throw error;
	}
	return { ok: true };
}
