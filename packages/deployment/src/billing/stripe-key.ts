import type { StripeMode } from "@workspace/lib/billing/config-store";

export type StripeKeyKind = "secret" | "restricted";

export interface StripeKeyInfo {
	mode: StripeMode;
	kind: StripeKeyKind;
	/** The last four characters, the only part of the key the console ever shows. */
	last4: string;
}

const KEY_SUFFIX_LENGTH = 4;

/** Null for anything that is not a server-side Stripe key (a publishable key, a typo). */
export function stripeKeyInfo(key: string | undefined): StripeKeyInfo | null {
	// Server keys only: matches "rk_live_51HxAbCdEf", "sk_test_4eC39HqLyjWD"; rejects "pk_live_51HxAbCdEf" and "sk_test_short".
	// Try it: https://regex101.com/?regex=%5E(sk%7Crk)_(test%7Clive)_%5BA-Za-z0-9%5D%7B8%2C%7D%24&testString=rk_live_51HxAbCdEf
	const match = /^(sk|rk)_(test|live)_[A-Za-z0-9]{8,}$/.exec(key?.trim() ?? "");
	if (!match) return null;
	const value = match[0];
	return {
		mode: match[2] === "live" ? "live" : "test",
		kind: match[1] === "rk" ? "restricted" : "secret",
		last4: value.slice(-KEY_SUFFIX_LENGTH),
	};
}

export function configuredStripeKey(): StripeKeyInfo | null {
	return stripeKeyInfo(process.env.STRIPE_SECRET_KEY);
}

/**
 * The permissions a restricted key needs, from the Stripe calls this codebase makes (checked against
 * https://docs.stripe.com/keys/permissions-reference). `runtime` is what checkout, the customer portal, the
 * add-on and the webhook use; `console` is what this page adds to create the webhook and synchronize prices.
 */
export const RESTRICTED_KEY_PERMISSIONS: ReadonlyArray<{
	resource: string;
	access: "Read" | "Write";
	code: string;
	use: "runtime" | "console" | "optional";
	why: { fr: string; en: string };
}> = [
	{
		resource: "Customers",
		access: "Write",
		code: "customer_write",
		use: "runtime",
		why: { fr: "client Stripe de chaque organisation", en: "each organization’s Stripe customer" },
	},
	{
		resource: "Checkout Sessions",
		access: "Write",
		code: "checkout_session_write",
		use: "runtime",
		why: { fr: "page de paiement Stripe Checkout", en: "Stripe Checkout payment page" },
	},
	{
		resource: "Customer portal",
		access: "Write",
		code: "customer_portal_write",
		use: "runtime",
		why: { fr: "portail client (factures, carte, résiliation)", en: "customer portal (invoices, card, cancellation)" },
	},
	{
		resource: "Subscriptions",
		access: "Write",
		code: "subscription_write",
		use: "runtime",
		why: {
			fr: "changement d’offre, résiliation, module complémentaire, échéanciers",
			en: "plan changes, cancellation, add-on, subscription schedules",
		},
	},
	{
		resource: "Prices",
		access: "Write",
		code: "plan_write",
		use: "console",
		why: {
			fr: "lecture des prix au paiement ; création lors de la synchronisation",
			en: "price lookup at checkout; creation when synchronizing",
		},
	},
	{
		resource: "Products",
		access: "Write",
		code: "product_write",
		use: "console",
		why: { fr: "création des produits lors de la synchronisation", en: "product creation when synchronizing" },
	},
	{
		resource: "Webhook Endpoints",
		access: "Write",
		code: "webhook_write",
		use: "console",
		why: { fr: "création et réparation du webhook", en: "webhook creation and repair" },
	},
	{
		resource: "Tax Settings",
		access: "Read",
		code: "tax_settings_read",
		use: "optional",
		why: { fr: "affiche l’état de Stripe Tax", en: "shows the Stripe Tax status" },
	},
];
