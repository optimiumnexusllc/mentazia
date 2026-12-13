/**
 * The free plan needs no card: an org admin takes it from the plan picker. One
 * free organization per person, so a second workspace means choosing a paid plan.
 */

import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { organizationFreePlans } from "../db/schema-agency";
import { getOrgEntitlements } from "../entitlements";

export type FreePlanResult = { ok: true } | { ok: false; reason: "has-plan" | "already-used" };

export async function activateFreePlan(organizationId: string, userId: string): Promise<FreePlanResult> {
	const entitlements = await getOrgEntitlements(organizationId);
	if (entitlements.unlimited || entitlements.standing !== "none") return { ok: false, reason: "has-plan" };
	const [used] = await db
		.select({ organizationId: organizationFreePlans.organizationId })
		.from(organizationFreePlans)
		.where(eq(organizationFreePlans.activatedByUserId, userId))
		.limit(1);
	if (used && used.organizationId !== organizationId) return { ok: false, reason: "already-used" };
	await db.insert(organizationFreePlans).values({ organizationId, activatedByUserId: userId }).onConflictDoNothing();
	return { ok: true };
}
