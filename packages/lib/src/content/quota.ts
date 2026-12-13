import type { Entitlements } from "@workspace/config/entitlements";
import { CONTENT_GENERATIONS_PER_MONTH } from "@workspace/config/plans";
import { and, count, eq, gte } from "drizzle-orm";
import { db } from "../db/db";
import type { DbConnection } from "../db/db-connection";
import { contentGenerations } from "../db/schema-content";
import { getOrgEntitlements } from "../entitlements";

export interface GenerationAllowance {
	used: number;
	/** Null when unlimited (outside Mentazia Cloud). */
	limit: number | null;
	resetsAt: string;
}

/** Generations allowed per month: none without a live plan; custom plans get Business's. */
export function monthlyLimit(entitlements: Entitlements): number | null {
	if (entitlements.unlimited) return null;
	if (!entitlements.trackingActive || entitlements.planKey === null) return 0;
	return CONTENT_GENERATIONS_PER_MONTH[entitlements.planKey === "custom" ? "business" : entitlements.planKey];
}

export function monthStart(now: Date): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function nextMonth(now: Date): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

export async function generationsUsed(organizationId: string, now: Date, conn: DbConnection = db): Promise<number> {
	const [row] = await conn
		.select({ value: count() })
		.from(contentGenerations)
		.where(
			and(eq(contentGenerations.organizationId, organizationId), gte(contentGenerations.createdAt, monthStart(now))),
		);
	return row?.value ?? 0;
}

export async function generationAllowance(organizationId: string, now = new Date()): Promise<GenerationAllowance> {
	const [entitlements, used] = await Promise.all([
		getOrgEntitlements(organizationId),
		generationsUsed(organizationId, now),
	]);
	return { used, limit: monthlyLimit(entitlements), resetsAt: nextMonth(now).toISOString() };
}
