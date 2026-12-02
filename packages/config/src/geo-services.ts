/**
 * "Accompagnement GEO": the done-for-you services sold on top of the
 * subscription. One place for the offers, what each includes, their prices in
 * every currency, and the kinds of deliverables the team produces.
 *
 * Prices are monthly, excluding the subscription. Change them here: the public
 * site, the app and the admin console all read this file.
 */

import type { Currency } from "./currency";

type Text = { fr: string; en: string };

export type ServiceOfferId = "essential" | "growth" | "enterprise";

export interface ServiceOffer {
	id: ServiceOfferId;
	name: Text;
	tagline: Text;
	/** Monthly price per currency; null means "on quote". */
	monthly: Record<Currency, number> | null;
	/** Minimum commitment in months. */
	commitmentMonths: number;
	includes: Text[];
	highlighted?: boolean;
}

export const SERVICE_OFFERS: readonly ServiceOffer[] = [
	{
		id: "essential",
		name: { fr: "Essentiel", en: "Essential" },
		tagline: {
			fr: "Les bases solides pour apparaître dans les réponses des IA.",
			en: "Solid foundations to show up in AI answers.",
		},
		monthly: { usd: 490, eur: 490, xof: 290_000, xaf: 290_000 },
		commitmentMonths: 3,
		includes: [
			{
				fr: "Mise en conformité technique du site (robots, llms.txt, données structurées)",
				en: "Technical compliance of the site (robots, llms.txt, structured data)",
			},
			{
				fr: "2 pages rédigées ou réécrites par mois pour répondre aux questions des IA",
				en: "2 pages written or rewritten per month to answer AI questions",
			},
			{
				fr: "3 fiches créées ou corrigées par mois sur les annuaires et sites cités",
				en: "3 listings created or fixed per month on cited directories and sites",
			},
			{ fr: "Rapport mensuel de progression", en: "Monthly progress report" },
		],
	},
	{
		id: "growth",
		name: { fr: "Croissance", en: "Growth" },
		tagline: {
			fr: "Pour passer devant vos concurrents sur les questions qui comptent.",
			en: "To get ahead of your competitors on the questions that matter.",
		},
		monthly: { usd: 1_290, eur: 1_290, xof: 790_000, xaf: 790_000 },
		commitmentMonths: 3,
		highlighted: true,
		includes: [
			{ fr: "Tout Essentiel", en: "Everything in Essential" },
			{
				fr: "5 pages rédigées ou réécrites par mois (FAQ, comparatifs, guides)",
				en: "5 pages written or rewritten per month (FAQs, comparisons, guides)",
			},
			{
				fr: "1 communiqué ou article de presse diffusé par mois auprès des médias que les IA citent",
				en: "1 press release or article placed per month with the media AI cites",
			},
			{
				fr: "8 fiches et profils par mois sur les sites cités (annuaires, comparateurs, avis)",
				en: "8 listings and profiles per month on cited sites (directories, comparison sites, reviews)",
			},
			{
				fr: "Correction des informations fausses dites par les IA",
				en: "Correction of false information stated by AI",
			},
			{ fr: "Point mensuel avec votre chargé de compte", en: "Monthly call with your account manager" },
		],
	},
	{
		id: "enterprise",
		name: { fr: "Entreprise", en: "Enterprise" },
		tagline: {
			fr: "Plusieurs marques, plusieurs pays, et un circuit de validation exigeant.",
			en: "Several brands, several countries, and a demanding approval process.",
		},
		monthly: null,
		commitmentMonths: 12,
		includes: [
			{
				fr: "Volume de pages, presse et fiches sur mesure, multi-marques et multi-pays",
				en: "Custom volume of pages, press and listings, multi-brand and multi-country",
			},
			{
				fr: "Chef de projet dédié et comité de pilotage mensuel",
				en: "Dedicated project manager and monthly steering committee",
			},
			{
				fr: "Circuit de validation (marketing, juridique, conformité) avant toute publication",
				en: "Approval process (marketing, legal, compliance) before anything is published",
			},
			{
				fr: "Engagement de délai : réponse sous 1 jour ouvré, livrables à date fixe",
				en: "Service levels: answer within 1 business day, deliverables on fixed dates",
			},
			{
				fr: "Accord de confidentialité, facturation annuelle, bon de commande",
				en: "Non-disclosure agreement, annual invoicing, purchase orders",
			},
			{ fr: "Formation de vos équipes au GEO", en: "GEO training for your teams" },
		],
	},
];

export function serviceOffer(id: string): ServiceOffer | undefined {
	return SERVICE_OFFERS.find((offer) => offer.id === id);
}

export function isServiceOfferId(value: unknown): value is ServiceOfferId {
	return SERVICE_OFFERS.some((offer) => offer.id === value);
}

export type DeliverableKind =
	| "page"
	| "page-update"
	| "press"
	| "listing"
	| "review"
	| "correction"
	| "social"
	| "technical";

export interface DeliverableKindInfo {
	id: DeliverableKind;
	label: Text;
	description: Text;
}

export const DELIVERABLE_KINDS: readonly DeliverableKindInfo[] = [
	{
		id: "page",
		label: { fr: "Rédaction de page", en: "New page" },
		description: {
			fr: "Une page qui répond clairement à une question que vos clients posent aux IA.",
			en: "A page that clearly answers a question your customers ask AI.",
		},
	},
	{
		id: "page-update",
		label: { fr: "Réécriture de page", en: "Page rewrite" },
		description: {
			fr: "Une page existante rendue plus précise, plus complète et plus facile à citer.",
			en: "An existing page made more precise, complete and easy to cite.",
		},
	},
	{
		id: "press",
		label: { fr: "Relations presse", en: "Press relations" },
		description: {
			fr: "Un communiqué ou un article publié dans les médias que les IA lisent.",
			en: "A press release or article published in the media AI reads.",
		},
	},
	{
		id: "listing",
		label: { fr: "Fiche sur un site cité", en: "Listing on a cited site" },
		description: {
			fr: "Une fiche créée ou corrigée sur un annuaire, un comparateur ou un site de référence.",
			en: "A listing created or fixed on a directory, comparison site or reference site.",
		},
	},
	{
		id: "review",
		label: { fr: "Avis clients", en: "Customer reviews" },
		description: {
			fr: "Une campagne pour recueillir des avis sur les plateformes que les IA consultent.",
			en: "A campaign to collect reviews on the platforms AI consults.",
		},
	},
	{
		id: "correction",
		label: { fr: "Correction d’information", en: "Fact correction" },
		description: {
			fr: "Une information fausse sur votre marque corrigée à sa source.",
			en: "False information about your brand fixed at its source.",
		},
	},
	{
		id: "social",
		label: { fr: "Présence sociale", en: "Social presence" },
		description: {
			fr: "Des publications et des réponses sur les forums et réseaux que les IA citent.",
			en: "Posts and answers on the forums and networks AI cites.",
		},
	},
	{
		id: "technical",
		label: { fr: "SEO technique", en: "Technical SEO" },
		description: {
			fr: "Votre site rendu lisible par Google, Bing et les IA : indexation, vitesse, canonical, hreflang, liens cassés, robots.txt, llms.txt, données structurées, IndexNow.",
			en: "Your site made readable by Google, Bing and AI: indexing, speed, canonical, hreflang, broken links, robots.txt, llms.txt, structured data, IndexNow.",
		},
	},
];

export function deliverableKind(id: string): DeliverableKindInfo | undefined {
	return DELIVERABLE_KINDS.find((kind) => kind.id === id);
}

export function isDeliverableKind(value: unknown): value is DeliverableKind {
	return DELIVERABLE_KINDS.some((kind) => kind.id === value);
}
