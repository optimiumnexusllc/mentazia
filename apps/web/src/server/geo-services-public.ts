/** The services quote sent from the public site's form (server only). */

import { getLocale, tl } from "@workspace/i18n";
import { createSiteRequest, ServiceError } from "@/server/geo-services";
import { addressGroup } from "./client-address";
import { DAY_MS, emailLimitKey, limitFromEnv, takeSlot, takeSlots } from "./public-limits";
import { VisitorError } from "./visitor-error";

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

const PER_VISITOR_PER_DAY = 5;
/** Confirmations sent to whoever filled the form, across the deployment: the address is not verified. */
const DEFAULT_CONFIRMATIONS_PER_DAY = 50;

/** `confirmed`: an acknowledgement really went to the address typed in the form. */
export interface PublicQuoteResult {
	ok: true;
	confirmed: boolean;
}

export interface PublicQuoteDeps {
	confirmationsPerDay?: number;
	create?: typeof createSiteRequest;
}

/** Records the request and tells the team; a bot that filled the honeypot is told it worked, and nothing is sent. */
export async function submitPublicQuote(
	quote: PublicQuote,
	clientKey: string,
	deps: PublicQuoteDeps = {},
): Promise<PublicQuoteResult> {
	const { hp, ...input } = quote;
	if (hp) return { ok: true, confirmed: false };
	const allowed = await takeSlots([
		{ key: `quote:ip:${addressGroup(clientKey)}`, max: PER_VISITOR_PER_DAY, windowMs: DAY_MS },
		{ key: `quote:email:${emailLimitKey(input.contactEmail)}`, max: PER_VISITOR_PER_DAY, windowMs: DAY_MS },
	]);
	if (!allowed) {
		throw new VisitorError(
			tl("Trop de demandes. Réessayez demain ou écrivez-nous.", "Too many requests. Try again tomorrow or email us."),
			VisitorError.TOO_MANY,
		);
	}
	const confirm = await takeSlot({
		key: "quote:confirmations:day",
		max: deps.confirmationsPerDay ?? limitFromEnv("QUOTE_CONFIRMATION_DAILY_LIMIT", DEFAULT_CONFIRMATIONS_PER_DAY),
		windowMs: DAY_MS,
	});
	let confirmed = false;
	try {
		({ confirmed } = await (deps.create ?? createSiteRequest)(
			{ ...input, locale: getLocale() === "en" ? "en" : "fr" },
			{ confirmToContact: confirm },
		));
	} catch (error) {
		if (error instanceof ServiceError && error.message === "offer") {
			throw new VisitorError(tl("Cette offre n’existe pas.", "This offer does not exist."));
		}
		console.error("[geo-services]", error);
		throw new VisitorError(
			tl(
				"Une erreur est survenue. Réessayez dans un instant ; si elle persiste, écrivez-nous.",
				"Something went wrong. Try again in a moment; if it persists, email us.",
			),
			VisitorError.FAILED,
		);
	}
	return { ok: true, confirmed };
}
