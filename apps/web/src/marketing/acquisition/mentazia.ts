/**
 * What the comparison pages say about Mentazia itself, read from the plan
 * catalog and the price list so a price or a limit can never drift from what
 * the app sells.
 */

import { formatMoney, planPrice } from "@workspace/config/currency";
import { getModelMeta } from "@workspace/config/models";
import { CLOUD_PLATFORMS, PLAN_KEYS, PLANS, PREMIUM_MODELS, premiumModelLabel } from "@workspace/config/plans";
import type { Localized } from "../paths";

/** Every platform Mentazia Cloud sells, picked or grounded. */
export function mentaziaPlatforms(): string[] {
	return Object.keys(CLOUD_PLATFORMS).map((model) => getModelMeta(model).label);
}

const listFormat = (items: string[], locale: "fr" | "en") =>
	new Intl.ListFormat(locale, { type: "conjunction" }).format(items);

const usd = (amount: number, locale: "fr" | "en") => (locale === "fr" ? `${amount} $` : `$${amount}`);

const cheapestPaid = PLAN_KEYS[0];
const largest = PLAN_KEYS[PLAN_KEYS.length - 1];
const multiEngine = PLAN_KEYS.find((key) => PLANS[key].platformPicks > 1) ?? "basic";
const firstPremium = PLAN_KEYS.find((key) => PLANS[key].premiumIncluded > 0) ?? "pro";

export function mentaziaEntryPrice(locale: "fr" | "en"): string {
	const plan = PLANS[cheapestPaid];
	const xof = formatMoney(planPrice(cheapestPaid, "xof").monthly, "xof", locale);
	return locale === "fr"
		? `${plan.name} à ${usd(plan.monthlyPriceUsd, "fr")} par mois (${xof}), jusqu’à ${PLANS[largest].name} à ${usd(PLANS[largest].monthlyPriceUsd, "fr")}`
		: `${plan.name} at ${usd(plan.monthlyPriceUsd, "en")} a month (${xof}), up to ${PLANS[largest].name} at ${usd(PLANS[largest].monthlyPriceUsd, "en")}`;
}

/** The comparison table's Mentazia column, one value per criterion. */
export function mentaziaColumn(): Record<CriterionId, Localized> {
	const free = PLANS.free;
	const platforms = mentaziaPlatforms();
	const grounded = PREMIUM_MODELS.map(premiumModelLabel);
	const picks = PLANS[multiEngine].platformPicks;
	return {
		price: { fr: mentaziaEntryPrice("fr"), en: mentaziaEntryPrice("en") },
		free: {
			fr: `Offre Free sans carte : ${free.maxBrands} marque, ${free.maxPrompts} prompts, ChatGPT une fois par semaine. Test IA et audit GEO gratuits sans compte.`,
			en: `Free plan with no card: ${free.maxBrands} brand, ${free.maxPrompts} prompts, ChatGPT once a week. Free AI check and GEO audit with no account.`,
		},
		engines: {
			fr: `${platforms.length} plateformes : ${listFormat(platforms, "fr")}. ${picks} au choix par marque dès ${PLANS[multiEngine].name}, plus des réponses avec recherche web (${listFormat(grounded, "fr")}) dès ${PLANS[firstPremium].name}.`,
			en: `${platforms.length} platforms: ${listFormat(platforms, "en")}. ${picks} of your choice per brand from ${PLANS[multiEngine].name}, plus web-grounded answers (${listFormat(grounded, "en")}) from ${PLANS[firstPremium].name}.`,
		},
		geo: {
			fr: "230 pays et 93 langues ; chaque réponse garde le pays et la langue dans lesquels elle a été relevée, et indique si le fournisseur a pu la localiser.",
			en: "230 countries and 93 languages; every answer keeps the country and language it was read in, and says whether the provider could localize it.",
		},
		prompts: {
			fr: `Prompts suivis : ${PLAN_KEYS.map((key) => `${PLANS[key].maxPrompts} (${PLANS[key].name})`).join(", ")}.`,
			en: `Tracked prompts: ${PLAN_KEYS.map((key) => `${PLANS[key].maxPrompts} (${PLANS[key].name})`).join(", ")}.`,
		},
		agency: {
			fr: `Marque blanche, tableau de bord client en lecture seule, rapport PDF envoyé automatiquement et flux pour Looker Studio dès ${PLANS[firstPremium].name} ; offre ${PLANS.agency.name} pour ${PLANS.agency.maxBrands} marques ; utilisateurs illimités.`,
			en: `White label, read-only client dashboard, automatic PDF report and a Looker Studio feed from ${PLANS[firstPremium].name}; ${PLANS.agency.name} plan for ${PLANS.agency.maxBrands} brands; unlimited users.`,
		},
		action: {
			fr: "Kit GEO (plus de 70 recommandations avec fichiers prêts), application avec aperçu et annulation sur WordPress, Shopify, Webflow, Ghost ou GitHub, agent de contenus, détection des erreurs factuelles des IA.",
			en: "GEO kit (70+ recommendations with ready files), apply with preview and undo on WordPress, Shopify, Webflow, Ghost or GitHub, content agent, detection of factual errors in AI answers.",
		},
		enterprise: {
			fr: "Pas de SSO d’entreprise ni de rapport SOC 2 annoncés à ce jour.",
			en: "No enterprise SSO or SOC 2 report announced to date.",
		},
		currency: {
			fr: "Dollars, euros et francs CFA (BCEAO et BEAC), à prix fixes ; carte bancaire via Stripe, virement ou mobile money sur demande.",
			en: "US dollars, euros and CFA francs (BCEAO and BEAC), at fixed prices; card through Stripe, bank transfer or mobile money on request.",
		},
	};
}

export const CRITERIA = [
	{ id: "price", label: { fr: "Prix affiché", en: "Listed price" } },
	{ id: "free", label: { fr: "Gratuit ou essai", en: "Free plan or trial" } },
	{ id: "engines", label: { fr: "IA suivies", en: "AI platforms tracked" } },
	{ id: "geo", label: { fr: "Pays et langues", en: "Countries and languages" } },
	{ id: "prompts", label: { fr: "Volume suivi", en: "Tracking volume" } },
	{ id: "agency", label: { fr: "Équipes et agences", en: "Teams and agencies" } },
	{ id: "action", label: { fr: "Passer à l’action", en: "Taking action" } },
	{ id: "enterprise", label: { fr: "Sécurité d’entreprise", en: "Enterprise security" } },
	{ id: "currency", label: { fr: "Devises et paiement", en: "Currencies and payment" } },
] as const satisfies ReadonlyArray<{ id: string; label: Localized }>;

export type CriterionId = (typeof CRITERIA)[number]["id"];
