/**
 * The customer's side of mobile money: what can be bought, starting a payment
 * (organization admins only), and the return page's question "is it paid yet?",
 * which asks the provider from the server rather than believing the redirect.
 */

import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import {
	isMobileMoneyProviderId,
	isPrepaidMonths,
	PREPAID_MONTHS,
	paymentMethodsSentence,
} from "@workspace/config/mobile-money";
import { PLAN_KEYS } from "@workspace/config/plans";
import { isOrgAdminRole } from "@workspace/config/roles";
import { getDeployment } from "@workspace/deployment";
import { endUnpaidCard } from "@workspace/deployment/billing/reconcile";
import { notifyActivated } from "@workspace/deployment/mobile-money";
import { getLocale, tl } from "@workspace/i18n";
import { confirmPayment, startCheckout } from "@workspace/lib/mobile-money";
import { z } from "zod";
import { getFreshSession, isConfirmedPlatformAdmin, requireAuthSession, requireOrganization } from "@/lib/auth/helpers";
import {
	hasMobileMoney,
	type MobileMoneyOptions,
	mobileMoneyOptions,
	type PaymentView,
	paymentForOrganization,
	paymentView,
	publicPaymentMethods,
	shouldAskProvider,
} from "./mobile-money-core";

const MAX_ID = 200;
const COUNTRY_CODE_LENGTH = 2;
const MAX_PROVIDER = 20;
const organizationId = z.string().min(1).max(MAX_ID);

function requireBilling(): void {
	if (!getDeployment().features.billing) throw new Error("Billing is not enabled on this deployment");
}

export interface MobileMoneyPage extends MobileMoneyOptions {
	organization: { id: string; name: string; slug: string };
	isOrgAdmin: boolean;
	emailVerified: boolean;
}

export const getMobileMoneyOptionsFn = createServerFn({ method: "GET" })
	.validator(z.object({ organizationId }))
	.handler(async ({ data }): Promise<MobileMoneyPage> => {
		requireBilling();
		const session = await requireAuthSession();
		const org = await requireOrganization(session.user.id, data.organizationId);
		const headers = getRequestHeaders();
		const options = await mobileMoneyOptions(org.id, {
			ipCountry: headers.get("cf-ipcountry"),
			acceptLanguage: headers.get("accept-language"),
		});
		return {
			...options,
			organization: { id: org.id, name: org.name, slug: org.slug },
			isOrgAdmin: isOrgAdminRole(org.role),
			emailVerified: session.user.emailVerified === true,
		};
	});

/** Ends the organization's card refused at renewal, so the plan can be paid with mobile money instead. */
export const endUnpaidCardFn = createServerFn({ method: "POST" })
	.validator(z.object({ organizationId }))
	.handler(async ({ data }): Promise<{ ok: true }> => {
		requireBilling();
		const session = await requireAuthSession();
		const org = await requireOrganization(session.user.id, data.organizationId);
		if (!isOrgAdminRole(org.role)) {
			throw new Error(
				tl(
					"Seuls les administrateurs de l’organisation peuvent arrêter l’abonnement.",
					"Only organization admins can end the subscription.",
				),
			);
		}
		if (!(await endUnpaidCard(org.id))) {
			throw new Error(tl("Aucun abonnement par carte impayé à arrêter.", "No unpaid card subscription to end."));
		}
		return { ok: true };
	});

const CHECKOUT_ERRORS: Record<string, () => string> = {
	custom_plan: () => tl("Votre contrat sur mesure est facturé à part.", "Your custom agreement is billed separately."),
	stripe_active: () =>
		tl(
			"Un abonnement par carte est en cours : résiliez-le dans le portail de facturation avant de payer par mobile money.",
			"A card subscription is running: cancel it in the billing portal before paying with mobile money.",
		),
	no_provider: () =>
		tl("Le paiement mobile money n’est pas disponible dans ce pays.", "Mobile money isn’t available in this country."),
	unsupported_country: () =>
		tl(
			"Mentazia n’a pas encore de prix dans la devise de ce pays.",
			"Mentazia has no prices in this country’s currency yet.",
		),
	too_many: () =>
		tl(
			"Trop de paiements commencés en une heure. Réessayez plus tard.",
			"Too many payments started within an hour. Try again later.",
		),
	invalid_offer: () => tl("Offre inconnue.", "Unknown plan."),
	over_limit: () =>
		tl(
			"Ce montant dépasse le plafond des portefeuilles de ce pays. Choisissez une durée plus courte.",
			"This amount is above the limit of this country’s wallets. Choose a shorter period.",
		),
	wallets_closed: () =>
		tl(
			"Les portefeuilles mobile money de ce pays sont momentanément indisponibles. Réessayez plus tard.",
			"This country’s mobile money wallets are unavailable for now. Try again later.",
		),
};

export const startMobileMoneyCheckoutFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			organizationId,
			plan: z.enum(PLAN_KEYS as [string, ...string[]]),
			months: z
				.number()
				.int()
				.refine(isPrepaidMonths, { message: `One of ${PREPAID_MONTHS.join(", ")}` }),
			country: z.string().length(COUNTRY_CODE_LENGTH),
			provider: z.string().max(MAX_PROVIDER).nullable().optional(),
		}),
	)
	.handler(async ({ data }): Promise<{ url: string; paymentId: string }> => {
		requireBilling();
		const session = await requireAuthSession();
		const org = await requireOrganization(session.user.id, data.organizationId);
		if (!isOrgAdminRole(org.role)) {
			throw new Error(
				tl("Seuls les administrateurs de l’organisation peuvent payer.", "Only organization admins can pay."),
			);
		}
		if (session.user.emailVerified !== true) {
			throw new Error(tl("Vérifiez d’abord votre adresse e-mail.", "Verify your email address first."));
		}
		const result = await startCheckout({
			organizationId: org.id,
			userId: session.user.id,
			plan: data.plan,
			months: data.months as (typeof PREPAID_MONTHS)[number],
			country: data.country.toUpperCase(),
			provider: data.provider && isMobileMoneyProviderId(data.provider) ? data.provider : null,
			customer: { email: session.user.email, name: session.user.name || org.name },
			appUrl: getEnv("APP_URL", DEFAULT_APP_URL),
			locale: getLocale(),
		});
		if (!result.ok) {
			const message =
				CHECKOUT_ERRORS[result.error]?.() ??
				tl(
					"Le prestataire de paiement n’a pas pu ouvrir la page de paiement. Réessayez dans un instant.",
					"The payment provider couldn’t open the payment page. Try again in a moment.",
				);
			throw new Error(message);
		}
		return { url: result.url, paymentId: result.paymentId };
	});

export interface PaymentStatusView extends PaymentView {
	/** Null for an administrator's test payment, which belongs to no organization. */
	organizationSlug: string | null;
}

async function paymentAccess(
	session: Awaited<ReturnType<typeof requireAuthSession>>,
	organizationId: string | null,
): Promise<string | null> {
	if (!organizationId) {
		if (!(await isConfirmedPlatformAdmin(await getFreshSession()))) throw new Error("Payment not found");
		return null;
	}
	return (await requireOrganization(session.user.id, organizationId)).slug;
}

export const getMobileMoneyPaymentFn = createServerFn({ method: "GET" })
	.validator(z.object({ paymentId: z.string().uuid() }))
	.handler(async ({ data }): Promise<PaymentStatusView> => {
		requireBilling();
		const session = await requireAuthSession();
		const payment = await paymentForOrganization(data.paymentId);
		if (!payment) throw new Error("Payment not found");
		const organizationSlug = await paymentAccess(session, payment.organizationId);
		if (!shouldAskProvider(payment)) return { ...paymentView(payment), organizationSlug };
		const outcome = await confirmPayment(payment.id, { actor: `poll:${session.user.id}` });
		if (outcome?.state === "activated") await notifyActivated(payment.id);
		return { ...paymentView(outcome?.payment ?? payment), organizationSlug };
	});

export const hasMobileMoneyFn = createServerFn({ method: "GET" }).handler(async (): Promise<boolean> => {
	if (!getDeployment().features.billing) return false;
	await requireAuthSession();
	return hasMobileMoney();
});

/**
 * Public, read only: the payment sentence for the marketing site and the pricing
 * page, driven by the providers really switched on. It names countries, nothing about any customer.
 */
export const getPaymentMethodsSentenceFn = createServerFn({ method: "GET" }).handler(
	async (): Promise<{ fr: string; en: string }> => {
		if (!getDeployment().features.billing) return paymentMethodsSentence({});
		return publicPaymentMethods();
	},
);
