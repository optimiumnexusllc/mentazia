import type { Localized } from "./paths";

/**
 * Mobile money is paid from the customer's account (routes/_authed/mobile-money), through whichever
 * provider the operator switched on for the visitor's country, so the site promises it only "where offered".
 */
export const MOBILE_MONEY_OFFER: Localized = {
	fr: "mobile money en francs CFA (Orange Money, Wave, MTN MoMo ou Moov), payé depuis votre compte là où il est proposé",
	en: "mobile money in CFA francs (Orange Money, Wave, MTN MoMo or Moov), paid from your account where it is offered",
};

/** Every way to pay, as one clause: card, mobile money, bank transfer. */
export const PAYMENT_METHODS: Localized = {
	fr: `carte bancaire via Stripe ; ${MOBILE_MONEY_OFFER.fr} ; virement sur demande`,
	en: `card through Stripe; ${MOBILE_MONEY_OFFER.en}; bank transfer on request`,
};
