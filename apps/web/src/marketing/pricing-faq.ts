import type { Faq } from "./content";
import { MOBILE_MONEY_OFFER } from "./payment-methods";

export const PRICING_FAQ: Faq[] = [
	{
		q: { fr: "Puis-je changer d’offre à tout moment ?", en: "Can I change plans at any time?" },
		a: {
			fr: "Oui. Le changement prend effet immédiatement et la différence est calculée au prorata par Stripe.",
			en: "Yes. The change applies immediately and Stripe prorates the difference.",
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
			fr: "Les offres Pro et Business incluent la marque blanche. Pour plus de marques ou un tarif revendeur, écrivez-nous.",
			en: "The Pro and Business plans include white-label. For more brands or reseller pricing, write to us.",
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
