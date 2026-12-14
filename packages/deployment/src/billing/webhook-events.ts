/**
 * The events the billing webhook must receive: the four types @better-auth/stripe (1.7) acts on in its
 * /stripe/webhook handler (our add-on and dunning handlers run inside its subscription callbacks), plus every
 * type the payment log records through `onEvent` (TRACKED_EVENT_TYPES: payment failures, disputes, refunds…).
 */

import { TRACKED_EVENT_TYPES } from "@workspace/lib/billing/extract";

export interface RequiredWebhookEvent {
	type: string;
	why: { fr: string; en: string };
}

export const BETTER_AUTH_STRIPE_EVENTS: readonly RequiredWebhookEvent[] = [
	{
		type: "checkout.session.completed",
		why: {
			fr: "active l’abonnement payé sur Stripe Checkout",
			en: "activates the subscription paid on Stripe Checkout",
		},
	},
	{
		type: "customer.subscription.created",
		why: {
			fr: "enregistre un abonnement créé depuis le tableau de bord Stripe",
			en: "records a subscription created from the Stripe Dashboard",
		},
	},
	{
		type: "customer.subscription.updated",
		why: {
			fr: "suit les changements d’offre et de statut, la quantité du module complémentaire et les relances d’impayés",
			en: "follows plan and status changes, the add-on quantity and the dunning e-mails",
		},
	},
	{
		type: "customer.subscription.deleted",
		why: {
			fr: "met fin à l’abonnement et envoie l’e-mail de fin",
			en: "ends the subscription and sends the closing e-mail",
		},
	},
];

const TRACKING_REASONS: ReadonlyArray<[string, { fr: string; en: string }]> = [
	["invoice.", { fr: "suivi des factures et des échecs de paiement", en: "invoice and failed-payment tracking" }],
	["charge.dispute.", { fr: "suivi des litiges", en: "dispute tracking" }],
	["charge.refunded", { fr: "suivi des remboursements", en: "refund tracking" }],
	["radar.", { fr: "alerte de fraude précoce", en: "early fraud warning" }],
	["customer.subscription.", { fr: "suivi des abonnements", en: "subscription tracking" }],
];

const DEFAULT_REASON = { fr: "journal des paiements", en: "payment log" };

/** The payment log's types (Paiements › Suivi), each with why the webhook asks for it. */
export const EXTRA_BILLING_EVENTS: readonly RequiredWebhookEvent[] = TRACKED_EVENT_TYPES.map((type) => ({
	type,
	why: TRACKING_REASONS.find(([prefix]) => type.startsWith(prefix))?.[1] ?? DEFAULT_REASON,
}));

export function requiredWebhookEvents(): RequiredWebhookEvent[] {
	const seen = new Set<string>();
	return [...BETTER_AUTH_STRIPE_EVENTS, ...EXTRA_BILLING_EVENTS].filter((event) => {
		if (seen.has(event.type)) return false;
		seen.add(event.type);
		return true;
	});
}

export function requiredWebhookEventTypes(): string[] {
	return requiredWebhookEvents().map((event) => event.type);
}

export const WEBHOOK_PATH = "/api/auth/stripe/webhook";

export type WebhookUrlResult = { ok: true; url: string } | { ok: false; reason: "missing" | "invalid" | "not-https" };

/** Stripe requires a public HTTPS address in live mode; a local or plain-HTTP APP_URL cannot receive events. */
export function billingWebhookUrl(appUrl: string | undefined): WebhookUrlResult {
	if (!appUrl?.trim()) return { ok: false, reason: "missing" };
	let parsed: URL;
	try {
		parsed = new URL(appUrl.trim());
	} catch {
		return { ok: false, reason: "invalid" };
	}
	const local =
		parsed.hostname === "localhost" || parsed.hostname.endsWith(".localhost") || parsed.hostname === "127.0.0.1";
	if (parsed.protocol !== "https:" || local) return { ok: false, reason: "not-https" };
	return { ok: true, url: `${parsed.origin}${WEBHOOK_PATH}` };
}
