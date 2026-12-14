/**
 * Only cloud constructs this, so no Stripe routes exist in other modes. The
 * webhook is the single writer of subscription status.
 *
 * subscription.enabled and organization.enabled are mirrored in
 * packages/lib/scripts/generate-auth-schema.sh; keep them in sync.
 */

import { stripe } from "@better-auth/stripe";
import { PLAN_KEYS, stripePlanLookupKey } from "@workspace/config/plans";
import { isOrgAdminRole } from "@workspace/config/roles";
import { db } from "@workspace/lib/db/db";
import { member } from "@workspace/lib/db/schema";
import { prepaidPeriodRunning } from "@workspace/lib/mobile-money";
import { and, eq } from "drizzle-orm";
import { savePremiumAddonQuantity, syncPremiumAddonFromSubscription } from "./addon";
import { checkoutCurrency } from "./checkout-currency";
import { dunningNoticeForStatusChange, sendDunningNotice } from "./dunning";
import { getStripeClient } from "./stripe-client";
import { configuredStripeKey } from "./stripe-key";
import { onStripeEvent } from "./tracking";
import { STORED_SECRET_PLACEHOLDER, withConfiguredWebhookSecrets } from "./webhook-verify";

/** Priced by lookup key, so one build runs against any bootstrapped Stripe account. */
export function buildStripePlans() {
	return PLAN_KEYS.map((key) => ({
		name: key,
		lookupKey: stripePlanLookupKey(key, "monthly"),
		annualDiscountLookupKey: stripePlanLookupKey(key, "annual"),
	}));
}

/** Managing the org's subscription (upgrade, cancel, restore, portal) is an org-admin action. */
export async function isOrgBillingAdmin(userId: string, organizationId: string): Promise<boolean> {
	const [row] = await db
		.select({ role: member.role })
		.from(member)
		.where(and(eq(member.userId, userId), eq(member.organizationId, organizationId)))
		.limit(1);
	return isOrgAdminRole(row?.role);
}

/**
 * Puts the promotion code field on Stripe Checkout; the codes live in the Stripe
 * dashboard. Only first checkout uses a Session, so an existing subscriber's
 * discount is applied to their subscription in Stripe instead. Stripe rejects
 * this alongside a pre-applied `discounts`, so it must stay the only discount here.
 */
const CHECKOUT_SESSION_PARAMS = { allow_promotion_codes: true } as const;

export function createStripeBillingPlugin() {
	const mode = configuredStripeKey()?.mode ?? "test";
	return stripe({
		// Verifies deliveries with the secret stored by /admin/billing first, STRIPE_WEBHOOK_SECRET second.
		stripeClient: withConfiguredWebhookSecrets(getStripeClient(), mode),
		stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || STORED_SECRET_PLACEHOLDER,
		// Billing is per org, so the customer is created at the org's first checkout.
		createCustomerOnSignUp: false,
		// Journals every verified event for /admin/billing/suivi; it swallows its own errors so Stripe never sees one.
		onEvent: onStripeEvent,
		organization: { enabled: true },
		subscription: {
			enabled: true,
			plans: buildStripePlans,
			requireEmailVerification: true,
			authorizeReference: async ({ user, referenceId, action }) => {
				// A running mobile money period is already paid for: no card checkout on top of it.
				if (action === "upgrade-subscription" && (await prepaidPeriodRunning(referenceId))) return false;
				return isOrgBillingAdmin(user.id, referenceId);
			},
			getCheckoutSessionParams: async ({ plan }, request) => {
				const currency = await checkoutCurrency(getStripeClient(), request?.headers.get("cookie"), plan);
				return { params: currency ? { ...CHECKOUT_SESSION_PARAMS, currency } : CHECKOUT_SESSION_PARAMS };
			},
			// Add-on changes from the app, the customer portal or the Stripe dashboard
			// all arrive here, so this is where they reach organization_settings.
			onSubscriptionUpdate: async ({ event, subscription, stripeSubscription }) => {
				await syncPremiumAddonFromSubscription(subscription.referenceId, stripeSubscription);
				if (event.type === "customer.subscription.updated") {
					const notice = dunningNoticeForStatusChange(
						event.data.previous_attributes?.status,
						stripeSubscription.status,
					);
					if (notice) await sendDunningNotice(subscription.referenceId, notice);
				}
			},
			onSubscriptionDeleted: async ({ subscription }) => {
				await savePremiumAddonQuantity(subscription.referenceId, 0);
				await sendDunningNotice(subscription.referenceId, "subscription-ended");
			},
		},
	});
}
