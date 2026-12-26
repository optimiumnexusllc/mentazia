import { PLANS } from "@workspace/config/plans";
import type { Faq } from "./content";
import { MOBILE_MONEY_OFFER } from "./payment-methods";

export const PRICING_FAQ: Faq[] = [
	{
		q: { fr: "Puis-je changer d’offre à tout moment ?", en: "Can I change plans at any time?" },
		a: {
			fr: "Oui. Le changement prend effet immédiatement. Par carte, la différence est calculée au prorata par Stripe ; en mobile money, les jours restants de votre période sont convertis au prorata des prix des deux offres.",
			en: "Yes. The change applies immediately. By card, Stripe prorates the difference; with mobile money, the days left in your period are converted pro rata to the two plans’ prices.",
		},
	},
	{
		q: { fr: "Y a-t-il un engagement ?", en: "Is there a commitment?" },
		a: {
			fr: "Non. L’abonnement mensuel se résilie en un clic. L’abonnement annuel offre deux mois.",
			en: "No. The monthly plan cancels in one click. The annual plan gives you two months free.",
		},
	},
	{
		q: { fr: "Proposez-vous une offre pour les agences ?", en: "Do you offer a plan for agencies?" },
		a: {
			fr: `Oui : l’offre ${PLANS.agency.name} suit ${PLANS.agency.maxBrands} marques, en marque blanche. Les offres ${PLANS.pro.name} et ${PLANS.business.name} incluent aussi la marque blanche. Au-delà, ou pour un tarif revendeur, écrivez-nous.`,
			en: `Yes: the ${PLANS.agency.name} plan tracks ${PLANS.agency.maxBrands} brands, white-labeled. The ${PLANS.pro.name} and ${PLANS.business.name} plans include white-label too. For more, or reseller pricing, write to us.`,
		},
	},
	{
		q: { fr: "Quels moyens de paiement acceptez-vous ?", en: "Which payment methods do you accept?" },
		a: {
			fr: `Carte bancaire via Stripe, et ${MOBILE_MONEY_OFFER.fr}. Pour un paiement par virement, contactez-nous.`,
			en: `Card through Stripe, and ${MOBILE_MONEY_OFFER.en}. For bank transfer, contact us.`,
		},
	},
];
