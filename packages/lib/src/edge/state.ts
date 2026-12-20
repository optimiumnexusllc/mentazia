/**
 * Whether a brand's interceptor is there and what it can do, for the apply
 * channel and the page. Kept apart from service.ts so the apply feature can
 * read it without depending on the rest of Edge.
 */

import { eq, sql } from "drizzle-orm";
import { db } from "../db/db";
import { brands } from "../db/schema";
import { type BrandEdgeSite, brandEdgeSites, type EdgePlatform } from "../db/schema-edge";
import { brandOverPlanLimit, getOrgEntitlements } from "../entitlements";
import { EDGE_FEATURES, type EdgeFeatures, isEdgePlatform } from "./interceptors";

export type EdgeState = "not-set-up" | "waiting" | "installed" | "paused" | "plan-required";

export interface EdgeChannel {
	readonly state: EdgeState;
	readonly platform: EdgePlatform | null;
	readonly features: EdgeFeatures | null;
}

/** A heartbeat or a passing installation test this recent (seven days) means the interceptor is in place. */
export const INSTALLED_WITHIN_MS = 604_800_000;
const PLAN_CACHE_MS = 300_000;
const planCache = new Map<string, { allowed: boolean; at: number }>();

/** Edge is part of every paid plan; outside cloud billing (self-hosted) it is always on. */
export async function edgeAllowed(brandId: string, now = Date.now()): Promise<boolean> {
	const cached = planCache.get(brandId);
	if (cached && now - cached.at < PLAN_CACHE_MS) return cached.allowed;
	const [brand] = await db
		.select({ organizationId: brands.organizationId })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!brand) return false;
	const entitlements = await getOrgEntitlements(brand.organizationId);
	const allowed =
		entitlements.unlimited ||
		(entitlements.trackingActive &&
			entitlements.planKey !== null &&
			entitlements.planKey !== "free" &&
			!(await brandOverPlanLimit(brandId, entitlements)));
	planCache.set(brandId, { allowed, at: now });
	return allowed;
}

export function forgetEdgePlan(brandId?: string): void {
	if (brandId) planCache.delete(brandId);
	else planCache.clear();
}

export function sitePlatform(site: Pick<BrandEdgeSite, "platform" | "heartbeatPlatform">): EdgePlatform | null {
	if (site.platform) return site.platform;
	return isEdgePlatform(site.heartbeatPlatform) ? site.heartbeatPlatform : null;
}

export function isInstalled(
	site: Pick<BrandEdgeSite, "heartbeatAt" | "lastTest" | "lastTestAt">,
	now = Date.now(),
): boolean {
	const beat = site.heartbeatAt ? now - site.heartbeatAt.getTime() < INSTALLED_WITHIN_MS : false;
	const tested =
		site.lastTest?.status === "ok" && site.lastTestAt ? now - site.lastTestAt.getTime() < INSTALLED_WITHIN_MS : false;
	return beat || tested;
}

export async function edgeChannel(brandId: string): Promise<EdgeChannel> {
	const [site] = await db.select().from(brandEdgeSites).where(eq(brandEdgeSites.brandId, brandId)).limit(1);
	if (!site) return { state: "not-set-up", platform: null, features: null };
	const platform = sitePlatform(site);
	const features = platform ? EDGE_FEATURES[platform] : null;
	if (!(await edgeAllowed(brandId))) return { state: "plan-required", platform, features };
	if (!site.active) return { state: "paused", platform, features };
	return { state: isInstalled(site) ? "installed" : "waiting", platform, features };
}

/** Anything that changes what the interceptor serves bumps the revision, so the manifest is rebuilt. */
export async function touchEdge(brandId: string): Promise<void> {
	await db
		.update(brandEdgeSites)
		.set({ revision: sql`${brandEdgeSites.revision} + 1` })
		.where(eq(brandEdgeSites.brandId, brandId));
}
