/**
 * After a downgrade an organization can hold more brands than its plan
 * includes. Creation is refused past the limit; the brands already there stay,
 * but only the plan's number of them keep running: the oldest enabled ones.
 * Disabling one frees its place for the next, so the customer chooses which
 * brands run without deleting any.
 */

import type { Entitlements } from "@workspace/config/entitlements";
import { eq } from "drizzle-orm";
import { db } from "../db/db";
import type { DbConnection } from "../db/db-connection";
import { brands } from "../db/schema";
import { getOrgEntitlements } from "./service";

export interface BrandForLimit {
	id: string;
	createdAt: Date;
	enabled: boolean;
}

/** The enabled brands the plan runs, oldest first; every brand when the plan sets no limit. */
export function brandsWithinLimit(orgBrands: readonly BrandForLimit[], maxBrands: number | null): Set<string> {
	const enabled = orgBrands.filter((brand) => brand.enabled);
	if (maxBrands === null) return new Set(enabled.map((brand) => brand.id));
	const oldestFirst = [...enabled].sort(
		(a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
	);
	return new Set(oldestFirst.slice(0, Math.max(0, maxBrands)).map((brand) => brand.id));
}

/** True for an enabled brand the plan has no room for. A disabled brand is never over: it runs nothing anyway. */
export function isOverBrandLimit(
	brand: Pick<BrandForLimit, "id" | "enabled">,
	orgBrands: readonly BrandForLimit[],
	entitlements: Pick<Entitlements, "unlimited" | "maxBrands">,
): boolean {
	if (entitlements.unlimited || entitlements.maxBrands === null || !brand.enabled) return false;
	return !brandsWithinLimit(orgBrands, entitlements.maxBrands).has(brand.id);
}

/** The organization's enabled brands the plan has no room for. */
export function brandsOverLimit(
	orgBrands: readonly BrandForLimit[],
	entitlements: Pick<Entitlements, "unlimited" | "maxBrands">,
): Set<string> {
	if (entitlements.unlimited || entitlements.maxBrands === null) return new Set();
	const within = brandsWithinLimit(orgBrands, entitlements.maxBrands);
	return new Set(orgBrands.filter((brand) => brand.enabled && !within.has(brand.id)).map((brand) => brand.id));
}

export async function orgBrandsForLimit(organizationId: string, conn: DbConnection = db): Promise<BrandForLimit[]> {
	return conn
		.select({ id: brands.id, createdAt: brands.createdAt, enabled: brands.enabled })
		.from(brands)
		.where(eq(brands.organizationId, organizationId));
}

/** For per-brand allowances (demand budget, Edge): an over-limit brand gets none. */
export async function brandOverPlanLimit(brandId: string, entitlements?: Entitlements): Promise<boolean> {
	const [brand] = await db
		.select({ id: brands.id, enabled: brands.enabled, organizationId: brands.organizationId })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!brand) return false;
	const resolved = entitlements ?? (await getOrgEntitlements(brand.organizationId));
	if (resolved.unlimited || resolved.maxBrands === null || !brand.enabled) return false;
	return isOverBrandLimit(brand, await orgBrandsForLimit(brand.organizationId), resolved);
}
