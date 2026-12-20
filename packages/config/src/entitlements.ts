/**
 * Pure, so the plan matrix is unit-testable; @workspace/lib/entitlements loads
 * the rows. Every mode except cloud resolves to UNLIMITED_ENTITLEMENTS.
 */

import { z } from "zod";
import { derivePrepaidStanding } from "./mobile-money";
import {
	isPlanKey,
	MAX_STANDARD_RUNS_PER_DAY,
	PAST_DUE_GRACE_DAYS,
	PLANS,
	type PlanKey,
	PREMIUM_RUNS_PER_DAY,
	STALE_ACTIVE_GRACE_DAYS,
} from "./plans";
import type { DeploymentMode } from "./types";

/**
 * - grace:  past_due within the dunning window — tracking continues
 * - paused: past_due beyond it — tracking stops, data stays readable
 * - none:   no live subscription — paywall
 */
export type SubscriptionStanding = "active" | "grace" | "paused" | "none";

/** Sparse per-org overrides on top of the plan, so a custom plan is config-only. */
export const entitlementOverridesSchema = z
	.object({
		/** Billed outside Stripe: always "active", with unspecified limits taken from Business. */
		planOverride: z.literal("custom").optional(),
		maxBrands: z.number().int().min(0).optional(),
		maxPrompts: z.number().int().min(0).optional(),
		/** Extra allowed platforms beyond the standard menu. */
		extraPlatforms: z.array(z.string().min(1)).optional(),
		platformPicks: z.number().int().min(0).optional(),
		standardRunsPerDay: z.number().int().min(1).max(MAX_STANDARD_RUNS_PER_DAY).optional(),
		/** Add-on quantity still adds on top. */
		premiumPoolIncluded: z.number().int().min(0).optional(),
		/** Replaces the fixed once-daily cadence for grounded premium calls. */
		premiumRunsPerDay: z.number().int().min(1).max(MAX_STANDARD_RUNS_PER_DAY).optional(),
		/** Runs per firing for standard targets (cloud default 1). */
		replication: z.number().int().min(1).max(10).optional(),
	})
	.strict();

export type EntitlementOverrides = z.infer<typeof entitlementOverridesSchema>;

/** Malformed overrides read as none, failing toward the paid plan rather than unlimited. */
export function parseEntitlementOverrides(value: unknown): EntitlementOverrides | null {
	if (value == null) return null;
	const parsed = entitlementOverridesSchema.safeParse(value);
	return parsed.success ? parsed.data : null;
}

export interface Entitlements {
	/** True outside cloud; every limit field is then null. */
	unlimited: boolean;
	planKey: PlanKey | "custom" | null;
	standing: SubscriptionStanding;
	/** Standing active or grace. */
	trackingActive: boolean;
	maxBrands: number | null;
	maxPrompts: number | null;
	/** Allowed platform model names (menu + custom extras). Null = any. */
	platformMenu: string[] | null;
	platformPicks: number | null;
	standardRunsPerDay: number | null;
	/** Runs per firing for standard targets. Null = the deployment default. */
	replication: number | null;
	/** Included plus purchased add-on; one slot tracks one prompt on one premium model. */
	premiumPool: number;
	premiumRunsPerDay: number;
}

export const UNLIMITED_ENTITLEMENTS: Entitlements = {
	unlimited: true,
	planKey: null,
	standing: "active",
	trackingActive: true,
	maxBrands: null,
	maxPrompts: null,
	platformMenu: null,
	platformPicks: null,
	standardRunsPerDay: null,
	replication: null,
	premiumPool: 0,
	premiumRunsPerDay: PREMIUM_RUNS_PER_DAY,
};

/** An unsubscribed cloud org: nothing may be created, nothing runs. */
export const NO_PLAN_ENTITLEMENTS: Entitlements = {
	unlimited: false,
	planKey: null,
	standing: "none",
	trackingActive: false,
	maxBrands: 0,
	maxPrompts: 0,
	platformMenu: [],
	platformPicks: 0,
	standardRunsPerDay: 0,
	replication: 1,
	premiumPool: 0,
	premiumRunsPerDay: PREMIUM_RUNS_PER_DAY,
};

export interface SubscriptionSnapshot {
	/** As stored by @better-auth/stripe from webhooks. */
	status: string;
	/** Lowercased by the plugin. */
	plan: string;
	/**
	 * Stripe moves the period to the renewal even when its invoice fails, so on a
	 * past_due row this is when the unpaid period began.
	 */
	periodStart?: Date | null;
	periodEnd: Date | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A scheduled cancellation stays "active" until the period ends, as Stripe keeps
 * it. past_due leaves grace PAST_DUE_GRACE_DAYS after the unpaid period began.
 * An "active" row whose period ended more than STALE_ACTIVE_GRACE_DAYS ago missed
 * the webhooks that should have renewed or ended it; it pauses rather than ends,
 * so a lost renewal event never cuts a paying customer off.
 */
export function deriveSubscriptionStanding(subscription: SubscriptionSnapshot | null, now: Date): SubscriptionStanding {
	if (!subscription) return "none";
	switch (subscription.status) {
		case "active":
		case "trialing": {
			const { periodEnd } = subscription;
			if (periodEnd && now.getTime() > periodEnd.getTime() + STALE_ACTIVE_GRACE_DAYS * DAY_MS) return "paused";
			return "active";
		}
		case "past_due": {
			const unpaidSince = subscription.periodStart ?? subscription.periodEnd;
			if (!unpaidSince) return "grace";
			const graceEndsMs = unpaidSince.getTime() + PAST_DUE_GRACE_DAYS * DAY_MS;
			return now.getTime() <= graceEndsMs ? "grace" : "paused";
		}
		default:
			// canceled, incomplete, incomplete_expired, unpaid, paused, …
			return "none";
	}
}

/** A period paid in advance (mobile money), which counts like an active subscription until it ends. */
export interface PrepaidSnapshot {
	plan: string;
	/** A period scheduled after a card subscription grants nothing before it starts. */
	periodStart?: Date | null;
	periodEnd: Date;
}

/**
 * A prepaid period that has started and not run out, with its grace days. Once
 * over it grants nothing: the organization meets the paywall, which offers the
 * free plan under its usual rule (one free organization per person).
 */
function prepaidBase(
	prepaid: PrepaidSnapshot | null | undefined,
	now: Date,
): { plan: (typeof PLANS)[PlanKey]; standing: SubscriptionStanding } | null {
	if (!prepaid || !isPlanKey(prepaid.plan)) return null;
	if (prepaid.periodStart && now.getTime() < prepaid.periodStart.getTime()) return null;
	const standing = derivePrepaidStanding(prepaid.periodEnd, now);
	return standing === "expired" ? null : { plan: PLANS[prepaid.plan], standing };
}

export interface ResolveEntitlementsInput {
	mode: DeploymentMode;
	subscription: SubscriptionSnapshot | null;
	prepaid?: PrepaidSnapshot | null;
	premiumAddonQuantity: number;
	overrides: EntitlementOverrides | null;
	now: Date;
	/** The org took the free plan; a live subscription or a custom plan still wins. */
	freePlan?: boolean;
}

/** Where the plan comes from: the card add-on only counts on top of a card subscription. */
type PlanSource = "stripe" | "prepaid" | "free" | "custom";

function stripePlanFor(
	subscription: SubscriptionSnapshot | null,
	stripeStanding: SubscriptionStanding,
	prepaidRunning: boolean,
): (typeof PLANS)[PlanKey] | null {
	// A card subscription paused for non-payment yields to a running prepaid period.
	if (!subscription || stripeStanding === "none" || (stripeStanding === "paused" && prepaidRunning)) return null;
	return isPlanKey(subscription.plan) ? PLANS[subscription.plan] : null;
}

/**
 * Fully-custom orgs start from Business; custom on top of a purchased plan keeps
 * that plan. An org on the free plan with no live subscription gets Free. Null
 * when nothing is owed to the org.
 */
function resolveBasePlan(
	subscription: SubscriptionSnapshot | null,
	isCustom: boolean,
	freePlan: boolean,
	now: Date,
	prepaid?: PrepaidSnapshot | null,
): { basePlan: (typeof PLANS)[PlanKey]; standing: SubscriptionStanding; source: PlanSource } | null {
	const stripeStanding = deriveSubscriptionStanding(subscription, now);
	const prepaidLive = prepaidBase(prepaid, now);
	const stripePlan = stripePlanFor(subscription, stripeStanding, prepaidLive !== null);
	if (stripePlan) return { basePlan: stripePlan, standing: isCustom ? "active" : stripeStanding, source: "stripe" };
	if (prepaidLive)
		return { basePlan: prepaidLive.plan, standing: isCustom ? "active" : prepaidLive.standing, source: "prepaid" };
	if (isCustom) return { basePlan: PLANS.business, standing: "active", source: "custom" };
	return freePlan ? { basePlan: PLANS.free, standing: "active", source: "free" } : null;
}

/** The add-on is billed with a card subscription: a quantity left from an old one buys nothing on a prepaid period. */
function addonCounted(basePlan: (typeof PLANS)[PlanKey], source: PlanSource, isCustom: boolean): boolean {
	return isCustom || (basePlan.premiumAddonAvailable && source === "stripe");
}

export function resolveEntitlements(input: ResolveEntitlementsInput): Entitlements {
	if (input.mode !== "cloud") return UNLIMITED_ENTITLEMENTS;

	const overrides = input.overrides ?? {};
	const isCustom = overrides.planOverride === "custom";
	const base = resolveBasePlan(input.subscription, isCustom, input.freePlan === true, input.now, input.prepaid);
	if (!base) return NO_PLAN_ENTITLEMENTS;
	const { basePlan, standing, source } = base;

	const premiumIncluded = overrides.premiumPoolIncluded ?? basePlan.premiumIncluded;
	const addonQuantity = addonCounted(basePlan, source, isCustom)
		? Math.max(0, Math.floor(input.premiumAddonQuantity))
		: 0;

	const menu = [...basePlan.platformMenu, ...(overrides.extraPlatforms ?? [])];

	return {
		unlimited: false,
		planKey: isCustom ? "custom" : basePlan.key,
		standing,
		trackingActive: standing === "active" || standing === "grace",
		maxBrands: overrides.maxBrands ?? basePlan.maxBrands,
		maxPrompts: overrides.maxPrompts ?? basePlan.maxPrompts,
		platformMenu: [...new Set(menu)],
		platformPicks: overrides.platformPicks ?? basePlan.platformPicks,
		standardRunsPerDay: Math.min(
			overrides.standardRunsPerDay ?? basePlan.standardRunsPerDay,
			MAX_STANDARD_RUNS_PER_DAY,
		),
		replication: overrides.replication ?? 1,
		premiumPool: premiumIncluded + addonQuantity,
		premiumRunsPerDay: Math.min(overrides.premiumRunsPerDay ?? PREMIUM_RUNS_PER_DAY, MAX_STANDARD_RUNS_PER_DAY),
	};
}
