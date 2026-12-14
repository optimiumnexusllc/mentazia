/** Billing and e-mail probes, then every integration of the instance in one list. */

import { readStoredWebhook } from "@workspace/lib/billing/config-store";
import type { CheckContext, IntegrationCheck } from "@workspace/lib/proof";
import { libChecks } from "@workspace/lib/proof";
import { resendDomainsShape, stripePriceListShape } from "@workspace/lib/proof/shapes";
import { Resend } from "resend";
import Stripe from "stripe";
import { catalogLookupKeys, pricesByLookupKey } from "./billing/catalog";

/** The domain mail is sent from: "Mentazia <hello@mail.example.com>" → "mail.example.com". */
export function senderDomain(from: string | undefined): string | null {
	const address = /<([^>]+)>/.exec(from ?? "")?.[1] ?? from ?? "";
	const domain = address.split("@")[1]?.trim().toLowerCase();
	return domain || null;
}

export const resendCheck: IntegrationCheck = {
	id: "resend",
	label: "Resend (domaine d’envoi)",
	group: "email",
	cost: "free",
	missing: () => {
		if (!process.env.RESEND_API_KEY) return "RESEND_API_KEY absent";
		return senderDomain(process.env.RESEND_FROM_EMAIL) ? null : "RESEND_FROM_EMAIL absent ou sans adresse";
	},
	async run() {
		const domain = senderDomain(process.env.RESEND_FROM_EMAIL) ?? "";
		const { data, error } = await new Resend(process.env.RESEND_API_KEY).domains.list();
		if (error) throw new Error(`Resend : ${error.message}`);
		const found = data?.data.find((entry) => entry.name.toLowerCase() === domain);
		const shapes = [{ name: "domains.list", schema: resendDomainsShape, value: data }];
		if (!found) throw new Error(`le domaine ${domain} n’est pas ajouté dans Resend`);
		if (found.status !== "verified") {
			throw new Error(
				`le domaine ${domain} n’est pas vérifié (statut ${found.status}) : ajoutez ses enregistrements DNS`,
			);
		}
		const sending = found.capabilities?.sending;
		return {
			detail: `Domaine ${domain} vérifié, aucun e-mail envoyé`,
			warning: sending === "disabled" ? "l’envoi est désactivé sur ce domaine" : undefined,
			shapes,
		};
	},
};

export const stripeCheck: IntegrationCheck = {
	id: "stripe",
	label: "Stripe (prix du catalogue)",
	group: "billing",
	cost: "free",
	missing: () => (process.env.STRIPE_SECRET_KEY ? null : "STRIPE_SECRET_KEY absent"),
	async run(context: CheckContext) {
		const key = process.env.STRIPE_SECRET_KEY ?? "";
		const stripe = new Stripe(key, { httpClient: Stripe.createFetchHttpClient(context.fetch), maxNetworkRetries: 0 });
		const wanted = catalogLookupKeys();
		const prices = await pricesByLookupKey(stripe, wanted);
		const found = new Set(prices.map((price) => price.lookup_key));
		const absent = wanted.filter((lookupKey) => !found.has(lookupKey));
		const shapes = context.recorded
			.filter((entry) => entry.url.startsWith("https://api.stripe.com/v1/prices"))
			.map((entry) => ({ name: "prices.list", schema: stripePriceListShape, value: entry.body }));
		if (absent.length > 0) {
			throw new Error(`prix absents : ${absent.join(", ")}. Lancez « deploy/mentazia.sh stripe-setup »`);
		}
		const mode = key.startsWith("sk_live_") || key.startsWith("rk_live_") ? "live" : "test";
		const stored = await readStoredWebhook(mode).catch(() => null);
		const warnings = [
			process.env.STRIPE_WEBHOOK_SECRET || stored?.hasSecret
				? null
				: "aucun secret de webhook : créez le webhook sur /admin/billing (ou STRIPE_WEBHOOK_SECRET)",
			key.startsWith("sk_") ? "clé à accès complet : préférez une clé restreinte (rk_)" : null,
			mode === "test" && process.env.DEPLOYMENT_MODE === "cloud" ? "clé de test sur une instance cloud" : null,
		].filter((value): value is string => value !== null);
		return {
			detail: `${wanted.length} prix trouvés (mode ${mode})`,
			warning: warnings.length > 0 ? warnings.join(" ; ") : undefined,
			shapes,
		};
	},
};

/** Every probe of the instance, in the order the report shows them. */
export function allIntegrationChecks(): IntegrationCheck[] {
	const lib = libChecks();
	const ai = lib.filter((check) => check.group === "ai");
	return [...ai, ...lib.filter((check) => check.group !== "ai"), resendCheck, stripeCheck];
}
