import type { Entitlements } from "@workspace/config/entitlements";
import { CONTENT_GENERATIONS_PER_MONTH, type PlanKey } from "@workspace/config/plans";
import { and, eq, gte, sql } from "drizzle-orm";
import { monthStart } from "../content/quota";
import { db } from "../db/db";
import type { DbConnection } from "../db/db-connection";
import { labUsage } from "../db/schema-lab";
import { getOrgEntitlements, withQuotaLock } from "../entitlements";

/** A draft is one long generation; a simulated answer costs about a tenth of one. */
const LAB_CALLS_PER_GENERATION = 10;

/** Simulated model calls per month (one answer, or one explanation, each), scaled from the content allowance. */
export const LAB_CALLS_PER_MONTH = Object.fromEntries(
	Object.entries(CONTENT_GENERATIONS_PER_MONTH).map(([plan, generations]) => [
		plan,
		generations * LAB_CALLS_PER_GENERATION,
	]),
) as Record<PlanKey, number>;

export interface LabAllowance {
	used: number;
	/** Null when unlimited (outside Mentazia Cloud). */
	limit: number | null;
	resetsAt: string;
}

export function labMonthlyLimit(entitlements: Entitlements): number | null {
	if (entitlements.unlimited) return null;
	if (!entitlements.trackingActive || entitlements.planKey === null) return 0;
	return LAB_CALLS_PER_MONTH[entitlements.planKey === "custom" ? "business" : entitlements.planKey];
}

export async function labCallsUsed(organizationId: string, now: Date, conn: DbConnection = db): Promise<number> {
	const [row] = await conn
		.select({ value: sql<number>`coalesce(sum(${labUsage.calls}), 0)::int` })
		.from(labUsage)
		.where(and(eq(labUsage.organizationId, organizationId), gte(labUsage.createdAt, monthStart(now))));
	return row?.value ?? 0;
}

export async function labAllowance(organizationId: string, now = new Date()): Promise<LabAllowance> {
	const [entitlements, used] = await Promise.all([
		getOrgEntitlements(organizationId),
		labCallsUsed(organizationId, now),
	]);
	const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
	return { used, limit: labMonthlyLimit(entitlements), resetsAt: next.toISOString() };
}

/**
 * Books `calls` against the month's allowance if they fit, under the
 * organization's quota lock; false (and nothing booked) when they don't.
 * Persona and follow-up conversations draw on it like the Lab's tests.
 */
export async function reserveLabCalls(
	organizationId: string,
	brandId: string,
	calls: number,
	now = new Date(),
): Promise<boolean> {
	return withQuotaLock(organizationId, async (tx) => {
		const limit = labMonthlyLimit(await getOrgEntitlements(organizationId, { conn: tx }));
		if (limit !== null && (await labCallsUsed(organizationId, now, tx)) + calls > limit) return false;
		await tx.insert(labUsage).values({ organizationId, brandId, calls, createdAt: now });
		return true;
	});
}
