/**
 * Billing server functions (cloud mode). Read paths power the paywall, the
 * plan picker, and the billing settings page; the single write path adjusts
 * the extra premium slots add-on quantity. Checkout, plan changes, portal,
 * and cancellation all go through better-auth's Stripe endpoints client-side —
 * no custom payment surface here.
 */

import { createServerFn } from "@tanstack/react-start";
import type { Entitlements } from "@workspace/config/entitlements";
import { isPremiumAddonAvailable, premiumPlanNames } from "@workspace/config/plans";
import { isClientRole, isOrgAdminRole } from "@workspace/config/roles";
import { getDeployment } from "@workspace/deployment";
import { setPremiumAddonQuantity } from "@workspace/deployment/billing";
import { tl } from "@workspace/i18n";
import { freePlanAvailable } from "@workspace/lib/agency";
import { firstInvoiceAmount, minorToMajor } from "@workspace/lib/billing/metrics";
import { db } from "@workspace/lib/db/db";
import { organization } from "@workspace/lib/db/schema";
import { billingSubscriptionPrices } from "@workspace/lib/db/schema-billing";
import {
	countOrgAssignedPremiumSlots,
	countOrgBrands,
	countOrgEnabledPrompts,
	getOrgBillingState,
	getOrgEntitlementsMap,
} from "@workspace/lib/entitlements";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { listUserOrganizations, requireAuthSession, requireOrganization } from "@/lib/auth/helpers";
import { hasMobileMoney, type PrepaidSummary, prepaidSummary } from "./mobile-money-core";

export type BillingState = {
	billingEnabled: boolean;
	organization: { id: string; name: string; role: string };
	entitlements: Entitlements;
	subscription: {
		id: string;
		stripeSubscriptionId: string | null;
		plan: string;
		status: string;
		periodEnd: string | null;
		cancelAtPeriodEnd: boolean;
		billingInterval: string | null;
		seats: number | null;
	} | null;
	hasBillingAccount: boolean;
	premiumAddonQuantity: number;
	premiumAddonAvailable: boolean;
	usage: { brands: number; enabledPrompts: number; premiumAssigned: number };
	/** A period paid in advance by mobile money; in effect only while no card subscription is live. */
	prepaid: PrepaidSummary | null;
	mobileMoneyAvailable: boolean;
};

export type PaywallRequired = {
	needsPlan: true;
	/** The org that needs the plan — always carried, so checkout can't target the wrong one. */
	organizationId: string;
	organizationName: string;
	isOrgAdmin: boolean;
	/** False once this person took the free plan for another organization. */
	freePlanAvailable: boolean;
};

export type PaywallState = { needsPlan: false } | PaywallRequired;

const LIVE_SUBSCRIPTION_STATUSES = new Set(["active", "trialing", "past_due"]);

function liveSubscription<T extends { status: string | null }>(row: T | null): T | null {
	return row && LIVE_SUBSCRIPTION_STATUSES.has(row.status ?? "") ? row : null;
}

export const getBillingStateFn = createServerFn({ method: "GET" })
	.validator(z.object({ organizationId: z.string() }))
	.handler(async ({ data }): Promise<BillingState> => {
		const session = await requireAuthSession();
		const org = await requireOrganization(session.user.id, data.organizationId);
		const deployment = getDeployment();

		const [state, [billingAccount], mobileMoneyAvailable] = await Promise.all([
			getOrgBillingState(org.id),
			db
				.select({ stripeCustomerId: organization.stripeCustomerId })
				.from(organization)
				.where(eq(organization.id, org.id))
				.limit(1),
			hasMobileMoney(),
		]);
		const subscription = liveSubscription(state.subscription);
		const [brandsUsed, promptsUsed, premiumAssigned] = state.entitlements.unlimited
			? [0, 0, 0]
			: await Promise.all([
					countOrgBrands(org.id),
					countOrgEnabledPrompts(org.id),
					countOrgAssignedPremiumSlots(org.id),
				]);

		return {
			billingEnabled: deployment.features.billing,
			organization: org,
			entitlements: state.entitlements,
			subscription: subscription
				? {
						id: subscription.id,
						stripeSubscriptionId: subscription.stripeSubscriptionId ?? null,
						plan: subscription.plan,
						status: subscription.status ?? "incomplete",
						periodEnd: subscription.periodEnd?.toISOString() ?? null,
						cancelAtPeriodEnd: subscription.cancelAtPeriodEnd ?? false,
						billingInterval: subscription.billingInterval ?? null,
						seats: subscription.seats ?? null,
					}
				: null,
			hasBillingAccount: subscription !== null || Boolean(billingAccount?.stripeCustomerId),
			premiumAddonQuantity: state.settings?.premiumAddonQuantity ?? 0,
			premiumAddonAvailable: isPremiumAddonAvailable(state.entitlements.planKey),
			usage: { brands: brandsUsed, enabledPrompts: promptsUsed, premiumAssigned },
			prepaid: prepaidSummary(state.prepaid),
			mobileMoneyAvailable,
		};
	});

export interface PurchaseConversion {
	/** The Stripe subscription: the platforms dedupe the purchase on it. */
	id: string;
	/** What the first invoice charged, in the currency the customer paid in; null until the webhook recorded it. */
	value: { amount: number; currency: string } | null;
}

/** The purchase as the webhook recorded it, never as the success URL claims it. */
export const getPurchaseConversionFn = createServerFn({ method: "GET" })
	.validator(z.object({ organizationId: z.string() }))
	.handler(async ({ data }): Promise<PurchaseConversion | null> => {
		const session = await requireAuthSession();
		const org = await requireOrganization(session.user.id, data.organizationId);
		const { subscription } = await getOrgBillingState(org.id);
		const live = liveSubscription(subscription);
		if (!live?.stripeSubscriptionId) return null;
		const [price] = await db
			.select()
			.from(billingSubscriptionPrices)
			.where(eq(billingSubscriptionPrices.stripeSubscriptionId, live.stripeSubscriptionId))
			.limit(1);
		const value = price
			? { amount: minorToMajor(firstInvoiceAmount(price), price.currency), currency: price.currency.toUpperCase() }
			: null;
		return { id: live.stripeSubscriptionId, value };
	});

export const getPaywallStateFn = createServerFn({ method: "GET" })
	.validator(z.object({ organizationId: z.string().optional() }).optional())
	.handler(async ({ data }): Promise<PaywallState> => {
		const deployment = getDeployment();
		if (!deployment.features.billing) return { needsPlan: false };

		const session = await requireAuthSession();
		// The agency pays; its clients are never sent to a plan page.
		const orgs = (await listUserOrganizations(session.user.id)).filter((org) => !isClientRole(org.role));
		if (orgs.length === 0) return { needsPlan: false };

		const requested = data?.organizationId;
		// An org the caller doesn't belong to isn't theirs to be paywalled on;
		// whatever they were reaching for will 404 on its own access check.
		const scoped = requested ? orgs.find((org) => org.id === requested) : undefined;
		if (requested && !scoped) return { needsPlan: false };

		const entitlementsByOrg = await getOrgEntitlementsMap(orgs.map((org) => org.id));
		const needsPlan = (org: { id: string }) => entitlementsByOrg.get(org.id)?.standing === "none";

		const subject = scoped ?? orgs[0];
		if (scoped ? !needsPlan(scoped) : !orgs.every(needsPlan)) {
			return { needsPlan: false };
		}

		return {
			needsPlan: true,
			organizationId: subject.id,
			organizationName: subject.name,
			isOrgAdmin: isOrgAdminRole(subject.role),
			freePlanAvailable: await freePlanAvailable(subject.id, session.user.id),
		};
	});

export const setPremiumAddonQuantityFn = createServerFn({ method: "POST" })
	.validator(z.object({ organizationId: z.string(), quantity: z.number().int().min(0).max(1000) }))
	.handler(async ({ data }) => {
		const deployment = getDeployment();
		if (!deployment.features.billing) throw new Error("Billing is not enabled on this deployment");

		const session = await requireAuthSession();
		const org = await requireOrganization(session.user.id, data.organizationId);
		if (!isOrgAdminRole(org.role)) {
			throw new Error("Only organization admins can change billing");
		}

		const state = await getOrgBillingState(org.id);
		if (!isPremiumAddonAvailable(state.entitlements.planKey)) {
			throw new Error(
				tl(
					`Les associations premium supplémentaires sont disponibles avec les offres ${premiumPlanNames()}`,
					`Extra premium pairings are available on the ${premiumPlanNames()} plans`,
				),
			);
		}
		const subscription = liveSubscription(state.subscription);
		if (!subscription?.stripeSubscriptionId) {
			throw new Error("No active subscription to attach the add-on to");
		}

		// Shrinking the add-on below what's assigned would orphan assignments;
		// the worker would stop running the newest ones. Require unassigning first.
		const included = state.entitlements.premiumPool - (state.settings?.premiumAddonQuantity ?? 0);
		const assigned = await countOrgAssignedPremiumSlots(org.id);
		if (assigned > included + data.quantity) {
			throw new Error(
				tl(
					`${assigned} associations premium sont utilisées ; libérez-en ${assigned - included - data.quantity} avant de réduire l’option`,
					`${assigned} premium pairings are in use; unassign ${assigned - included - data.quantity} before reducing the add-on`,
				),
			);
		}

		const quantity = await setPremiumAddonQuantity({
			stripeSubscriptionId: subscription.stripeSubscriptionId,
			organizationId: org.id,
			quantity: data.quantity,
		});
		return { quantity };
	});
