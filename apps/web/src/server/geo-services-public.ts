/** The services quote sent from the public site's form (server only). */

import { getLocale, tl } from "@workspace/i18n";
import { createSiteRequest, ServiceError } from "@/server/geo-services";
import { takePublicAuditSlot } from "@/server/site-audit";

export interface PublicQuote {
	offer: string;
	contactName: string;
	contactEmail: string;
	contactPhone: string;
	company: string;
	website: string;
	country: string;
	interests: string[];
	message: string;
	/** The honeypot: people leave it empty. */
	hp: string;
}

/** Records the request and tells the team; a bot that filled the honeypot is told it worked, and nothing is sent. */
export async function submitPublicQuote(quote: PublicQuote, clientKey: string): Promise<{ ok: true }> {
	const { hp, ...input } = quote;
	if (hp) return { ok: true };
	if (
		!takePublicAuditSlot(`svc-ip:${clientKey}`) ||
		!takePublicAuditSlot(`svc-email:${input.contactEmail.toLowerCase()}`)
	) {
		throw new Error(
			tl("Trop de demandes. Réessayez demain ou écrivez-nous.", "Too many requests. Try again tomorrow or email us."),
		);
	}
	try {
		await createSiteRequest({ ...input, locale: getLocale() === "en" ? "en" : "fr" });
	} catch (error) {
		if (error instanceof ServiceError && error.message === "offer") {
			throw new Error(tl("Cette offre n’existe pas.", "This offer does not exist."));
		}
		console.error("[geo-services]", error);
		throw new Error(
			tl(
				"Une erreur est survenue. Réessayez dans un instant ; si elle persiste, écrivez-nous.",
				"Something went wrong. Try again in a moment; if it persists, email us.",
			),
		);
	}
	return { ok: true };
}
