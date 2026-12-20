/**
 * Every paid DataForSEO call of the demand pages is booked against the brand's
 * monthly budget first, under a lock, so parallel jobs can't overspend it; a
 * call DataForSEO refused gives its share back. Answers that don't depend on the brand
 * are cached for a month and shared.
 */

import { DEMAND_BUDGET_USD_PER_MONTH } from "@workspace/config/plans";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/db";
import { brands } from "../db/schema";
import { brandDemandState, demandApiCache, demandBudget } from "../db/schema-demand";
import { brandOverPlanLimit, getOrgEntitlements } from "../entitlements";
import { definitelyNotBilled } from "../search-engines/dataforseo";

const MONTH_CHARS = 7;
const DAY_MS = 86_400_000;
/** Shared answers are paid again after this. */
export const CACHE_MAX_AGE_DAYS = 28;
const SELF_HOSTED_DEFAULT_USD = 5;
/** Cents' worth of rounding is not worth refusing a call over. */
const EPSILON = 1e-9;

export function budgetMonth(now: Date): string {
	return now.toISOString().slice(0, MONTH_CHARS);
}

function selfHostedLimit(): number {
	const raw = Number.parseFloat(process.env.DEMAND_MONTHLY_BUDGET_USD ?? "");
	return Number.isFinite(raw) && raw >= 0 ? raw : SELF_HOSTED_DEFAULT_USD;
}

/** The brand's monthly allowance in USD: per plan on Mentazia Cloud, from the environment elsewhere. */
export async function monthlyBudget(brandId: string): Promise<number> {
	const [brand] = await db
		.select({ organizationId: brands.organizationId })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!brand) return 0;
	const entitlements = await getOrgEntitlements(brand.organizationId);
	if (entitlements.unlimited) return selfHostedLimit();
	if (!entitlements.trackingActive || entitlements.planKey === null) return 0;
	if (await brandOverPlanLimit(brandId, entitlements)) return 0;
	return DEMAND_BUDGET_USD_PER_MONTH[entitlements.planKey === "custom" ? "business" : entitlements.planKey];
}

export interface BudgetStatus {
	month: string;
	limitUsd: number;
	spentUsd: number;
	calls: number;
}

export async function budgetStatus(brandId: string, now = new Date()): Promise<BudgetStatus> {
	const month = budgetMonth(now);
	const [limitUsd, [row]] = await Promise.all([
		monthlyBudget(brandId),
		db
			.select()
			.from(demandBudget)
			.where(and(eq(demandBudget.brandId, brandId), eq(demandBudget.month, month))),
	]);
	return { month, limitUsd, spentUsd: row?.reservedUsd ?? 0, calls: row?.calls ?? 0 };
}

const budgetLock = (brandId: string) =>
	sql`select pg_advisory_xact_lock(hashtext('mentazia-demand-budget'), hashtext(${brandId}))`;

/** Books `usd` if it fits in what is left of the month; false (and nothing booked) when it doesn't. */
export async function reserveBudget(brandId: string, usd: number, now = new Date(), limit?: number): Promise<boolean> {
	if (!(usd > 0)) return true;
	const allowed = limit ?? (await monthlyBudget(brandId));
	const month = budgetMonth(now);
	return db.transaction(async (tx) => {
		await tx.execute(budgetLock(brandId));
		const [row] = await tx
			.select()
			.from(demandBudget)
			.where(and(eq(demandBudget.brandId, brandId), eq(demandBudget.month, month)));
		if ((row?.reservedUsd ?? 0) + usd > allowed + EPSILON) return false;
		await tx
			.insert(demandBudget)
			.values({ brandId, month, reservedUsd: usd, calls: 1 })
			.onConflictDoUpdate({
				target: [demandBudget.brandId, demandBudget.month],
				set: {
					reservedUsd: sql`${demandBudget.reservedUsd} + ${usd}`,
					calls: sql`${demandBudget.calls} + 1`,
				},
			});
		return true;
	});
}

/** Replaces a reservation by what was really spent (nothing when the call failed), under the same lock. */
export async function settleBudget(brandId: string, reserved: number, spent: number, now = new Date()): Promise<void> {
	const delta = Math.max(0, spent) - reserved;
	if (Math.abs(delta) < EPSILON) return;
	await db.transaction(async (tx) => {
		await tx.execute(budgetLock(brandId));
		await tx
			.update(demandBudget)
			.set({ reservedUsd: sql`greatest(0, ${demandBudget.reservedUsd} + ${delta})` })
			.where(and(eq(demandBudget.brandId, brandId), eq(demandBudget.month, budgetMonth(now))));
	});
}

export async function cachedPayload<T>(key: string, now = new Date()): Promise<T | null> {
	const [row] = await db.select().from(demandApiCache).where(eq(demandApiCache.key, key)).limit(1);
	if (!row || now.getTime() - row.fetchedAt.getTime() >= CACHE_MAX_AGE_DAYS * DAY_MS) return null;
	return row.payload as T;
}

export async function storePayload(key: string, payload: unknown, now = new Date()): Promise<void> {
	await db
		.insert(demandApiCache)
		.values({ key, payload, fetchedAt: now })
		.onConflictDoUpdate({ target: demandApiCache.key, set: { payload, fetchedAt: now } });
}

export type PaidOutcome<T> =
	| { ok: true; value: T; cached: boolean; costUsd: number }
	| { ok: false; code: "budget" | "error"; error?: unknown };

/** One paid call: from the cache when fresh, else booked against the budget, made, cached. */
export async function paidCall<T>(input: {
	brandId: string;
	key: string;
	costUsd: number;
	now?: Date;
	limit?: number;
	call: () => Promise<T>;
}): Promise<PaidOutcome<T>> {
	const now = input.now ?? new Date();
	const cached = await cachedPayload<T>(input.key, now);
	if (cached !== null) return { ok: true, value: cached, cached: true, costUsd: 0 };
	if (!(await reserveBudget(input.brandId, input.costUsd, now, input.limit))) return { ok: false, code: "budget" };
	let value: T;
	try {
		value = await input.call();
	} catch (error) {
		// A timeout or a dropped connection may still have been billed: only a refusal gives the share back.
		if (definitelyNotBilled(error)) await settleBudget(input.brandId, input.costUsd, 0, now);
		return { ok: false, code: "error", error };
	}
	await storePayload(input.key, value, now).catch((error) =>
		console.warn("[demand] could not cache a paid answer", input.key, error),
	);
	return { ok: true, value, cached: false, costUsd: input.costUsd };
}

export async function saveDemandState(
	brandId: string,
	values: Partial<typeof brandDemandState.$inferInsert>,
): Promise<void> {
	await db
		.insert(brandDemandState)
		.values({ brandId, ...values })
		.onConflictDoUpdate({ target: brandDemandState.brandId, set: { ...values, updatedAt: new Date() } });
}

export async function demandState(brandId: string) {
	const [row] = await db.select().from(brandDemandState).where(eq(brandDemandState.brandId, brandId)).limit(1);
	return row ?? null;
}
