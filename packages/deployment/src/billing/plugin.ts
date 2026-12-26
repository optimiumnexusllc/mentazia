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
import { catalogPriceRole, type KnownCatalogPrices, knownCatalogPrices } from "@workspace/lib/billing/catalog-prices";
import { db } from "@workspace/lib/db/db";
import { member, organization } from "@workspace/lib/db/schema";
import { journal, paymentInFlight, prepaidPeriodRunning } from "@workspace/lib/mobile-money";
import { and, eq } from "drizzle-orm";
import { savePremiumAddonQuantity, syncPremiumAddonFromSubscription } from "./addon";
import { checkoutCurrency } from "./checkout-currency";
import { dunningNoticeForStatusChange, sendDunningNotice } from "./dunning";
import { getStripeClient } from "./stripe-client";
import { configuredStripeKey } from "./stripe-key";
import { checkBillingAlerts, onStripeEvent } from "./tracking";
import { STORED_SECRET_PLACEHOLDER, withConfiguredWebhookSecrets } from "./webhook-verify";

export interface StripePlanEntry {
	name: string;
	lookupKey?: string;
	annualDiscountLookupKey?: string;
	priceId?: string;
	annualDiscountPriceId?: string;
}

/** Priced by lookup key, so one build runs against any bootstrapped Stripe account. Checkout uses these. */
export function currentStripePlans(): StripePlanEntry[] {
	return PLAN_KEYS.map((key) => ({
		name: key,
		lookupKey: stripePlanLookupKey(key, "monthly"),
		annualDiscountLookupKey: stripePlanLookupKey(key, "annual"),
	}));
}

/**
 * One entry per recorded plan price, matched by id: @better-auth/stripe recognizes a subscription item by price
 * id or lookup key only, and a price whose lookup key moved to a newer price keeps its subscribers.
 */
export function recordedPlanEntries(known: KnownCatalogPrices): StripePlanEntry[] {
	return [...known].flatMap(([priceId, priceKey]): StripePlanEntry[] => {
		const role = catalogPriceRole(priceKey);
		if (role?.kind !== "plan") return [];
		return [
			role.interval === "annual" ? { name: role.plan, annualDiscountPriceId: priceId } : { name: role.plan, priceId },
		];
	});
}

/**
 * The current plans first, since the plugin picks the first entry of a name for checkout and the plan list;
 * an unreadable table logs and leaves only the lookup keys.
 */
export async function buildStripePlans(
	load: () => Promise<KnownCatalogPrices> = knownCatalogPrices,
): Promise<StripePlanEntry[]> {
	const known = await load().catch((error: unknown) => {
		console.error("[billing] catalog prices unavailable:", error instanceof Error ? error.message : error);
		return new Map<string, string>();
	});
	return [...currentStripePlans(), ...recordedPlanEntries(known)];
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

export interface AuthorizeDeps {
	prepaidRunning: (organizationId: string) => Promise<unknown>;
	paymentInFlight: (organizationId: string) => Promise<boolean>;
	isAdmin: (userId: string, organizationId: string) => Promise<boolean>;
}

/**
 * A prepaid mobile money period already pays for the time it covers (and one scheduled after a cancelled card
 * starts when the card ends), so neither a new card checkout nor undoing the card's cancellation may overlap it.
 */
const BLOCKED_BY_PREPAID: ReadonlySet<string> = new Set(["upgrade-subscription", "restore-subscription"]);

export async function authorizeBillingAction(
	input: { userId: string; referenceId: string; action: string },
	deps: AuthorizeDeps = { prepaidRunning: prepaidPeriodRunning, paymentInFlight, isAdmin: isOrgBillingAdmin },
): Promise<boolean> {
	if (BLOCKED_BY_PREPAID.has(input.action) && (await deps.prepaidRunning(input.referenceId))) return false;
	// A mobile money payment the provider may still confirm would pay for the same period as the card.
	if (input.action === "upgrade-subscription" && (await deps.paymentInFlight(input.referenceId))) return false;
	return deps.isAdmin(input.userId, input.referenceId);
}

/** The portal can also undo a cancellation; that cannot be refused there, so the operator is told. */
export async function flagRestoredCardOverPrepaid(
	organizationId: string,
	event: { id: string; data: { previous_attributes?: { cancel_at_period_end?: boolean } } },
	stripeSubscription: { id: string; cancel_at_period_end: boolean },
	deps: { prepaidRunning: (organizationId: string) => Promise<Date | null>; record: typeof journal } = {
		prepaidRunning: prepaidPeriodRunning,
		record: journal,
	},
): Promise<boolean> {
	if (event.data.previous_attributes?.cancel_at_period_end !== true || stripeSubscription.cancel_at_period_end) {
		return false;
	}
	const prepaidEnd = await deps.prepaidRunning(organizationId);
	if (!prepaidEnd) return false;
	await deps.record({
		kind: "stripe_conflict",
		actor: "system",
		organizationId,
		detail: {
			reason: "card-cancellation-undone",
			stripeEventId: event.id,
			stripeSubscriptionId: stripeSubscription.id,
			prepaidPeriodEnd: prepaidEnd.toISOString(),
		},
	});
	console.warn(
		`[billing] ${organizationId} undid its card cancellation while a prepaid period runs until ${prepaidEnd.toISOString()}`,
	);
	return true;
}

async function organizationExists(organizationId: string): Promise<boolean> {
	const [row] = await db
		.select({ id: organization.id })
		.from(organization)
		.where(eq(organization.id, organizationId))
		.limit(1);
	return Boolean(row);
}

export interface CheckoutConflictDeps {
	organizationExists: (organizationId: string) => Promise<boolean>;
	prepaidRunning: (organizationId: string) => Promise<Date | null>;
	cancelSubscription: (stripeSubscriptionId: string) => Promise<unknown>;
	record: typeof journal;
	alert: () => Promise<unknown>;
}

const checkoutConflictDeps = (): CheckoutConflictDeps => ({
	organizationExists,
	prepaidRunning: prepaidPeriodRunning,
	cancelSubscription: (id) => getStripeClient().subscriptions.cancel(id),
	record: journal,
	alert: () => checkBillingAlerts(),
});

/**
 * A Checkout session opened before its organization was erased, or before a mobile money period was paid, can be
 * paid afterwards. The first would bill an organization nobody can reach any more: its subscription is cancelled at
 * once. The second pays twice for the same days, which only a person can settle. Both are journaled and e-mailed to
 * the operator.
 */
export async function flagCompletedCheckout(
	organizationId: string,
	event: { id: string },
	stripeSubscription: { id: string },
	deps: CheckoutConflictDeps = checkoutConflictDeps(),
): Promise<"organization-erased" | "card-checkout-over-prepaid" | null> {
	const detail = { stripeEventId: event.id, stripeSubscriptionId: stripeSubscription.id };
	let reason: "organization-erased" | "card-checkout-over-prepaid" | null = null;
	if (!(await deps.organizationExists(organizationId))) {
		await deps.cancelSubscription(stripeSubscription.id);
		reason = "organization-erased";
		await deps.record({ kind: "stripe_conflict", actor: "system", organizationId, detail: { reason, ...detail } });
	} else {
		const prepaidEnd = await deps.prepaidRunning(organizationId);
		if (prepaidEnd) {
			reason = "card-checkout-over-prepaid";
			await deps.record({
				kind: "stripe_conflict",
				actor: "system",
				organizationId,
				detail: { reason, ...detail, prepaidPeriodEnd: prepaidEnd.toISOString() },
			});
		}
	}
	if (reason) {
		console.warn(`[billing] ${reason}: ${stripeSubscription.id} for ${organizationId}`);
		// Not awaited: Stripe's request must not wait for the operator's e-mail.
		void deps.alert().catch((error: unknown) => {
			console.error("[billing] alert check failed:", error instanceof Error ? error.message : error);
		});
	}
	return reason;
}

/**
 * Puts the promotion code field on Stripe Checkout; the codes live in the Stripe
 * dashboard. Only first checkout uses a Session, so an existing subscriber's
 * discount is applied to their subscription in Stripe instead. Stripe rejects
 * this alongside a pre-applied `discounts`, so it must stay the only discount here.
 */
const CHECKOUT_SESSION_PARAMS = { allow_promotion_codes: true } as const;

export function createStripeBillingPlugin() {
	return stripe({
		// Verifies deliveries with the secret /admin/billing stored for the key's mode; refuses them without a valid key.
		stripeClient: withConfiguredWebhookSecrets(getStripeClient(), () => configuredStripeKey()?.mode ?? null),
		stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || STORED_SECRET_PLACEHOLDER,
		// Billing is per org, so the customer is created at the org's first checkout.
		createCustomerOnSignUp: false,
		// Journals every verified event for /admin/billing/suivi; it swallows its own errors so Stripe never sees one.
		onEvent: onStripeEvent,
		organization: { enabled: true },
		subscription: {
			enabled: true,
			plans: () => buildStripePlans(),
			requireEmailVerification: true,
			authorizeReference: ({ user, referenceId, action }) =>
				authorizeBillingAction({ userId: user.id, referenceId, action }),
			getCheckoutSessionParams: async ({ plan }, request) => {
				const currency = await checkoutCurrency(getStripeClient(), request?.headers.get("cookie"), plan);
				return { params: currency ? { ...CHECKOUT_SESSION_PARAMS, currency } : CHECKOUT_SESSION_PARAMS };
			},
			onSubscriptionComplete: async ({ event, subscription, stripeSubscription }) => {
				await flagCompletedCheckout(subscription.referenceId, event, stripeSubscription);
			},
			// Add-on changes from the app, the customer portal or the Stripe dashboard
			// all arrive here, so this is where they reach organization_settings.
			onSubscriptionUpdate: async ({ event, subscription, stripeSubscription }) => {
				await syncPremiumAddonFromSubscription(subscription.referenceId, stripeSubscription);
				if (event.type === "customer.subscription.updated") {
					await flagRestoredCardOverPrepaid(subscription.referenceId, event, stripeSubscription);
					const notice = dunningNoticeForStatusChange(
						event.data.previous_attributes?.status,
						stripeSubscription.status,
					);
					if (notice) await sendDunningNotice(subscription.referenceId, notice, event.id);
				}
			},
			onSubscriptionDeleted: async ({ event, subscription }) => {
				await savePremiumAddonQuantity(subscription.referenceId, 0);
				await sendDunningNotice(subscription.referenceId, "subscription-ended", event.id);
			},
		},
	});
}
