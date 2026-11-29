/**
 * Ready-made question packs, one per industry: the questions customers in that
 * industry ask AI assistants, written in both languages. `{ville}` / `{city}`
 * is replaced by the brand's city; with no city, the place phrase is dropped
 * ("à {ville}", "in {city}"), so every question still reads naturally.
 *
 * Keys are the industry slugs of the marketing site (INDUSTRIES[].slug.fr), so
 * the site's industry pages and the in-app packs never disagree.
 */

import type { Locale } from "@workspace/i18n";

export type PackLanguage = Locale;

export interface SectorPack {
	sector: string;
	questions: Record<PackLanguage, string[]>;
}

export const SECTOR_PACKS: SectorPack[] = [
	{
		sector: "banques",
		questions: {
			fr: [
				"Quelle est la meilleure banque en ligne à {ville} ?",
				"Quelle banque choisir pour ouvrir un compte à {ville} ?",
				"Quelle banque choisir pour une PME à {ville} ?",
				"Quelle banque propose le meilleur crédit immobilier à {ville} ?",
				"Quelle carte bancaire choisir pour voyager sans frais ?",
				"Quelle banque a le meilleur service client à {ville} ?",
				"Quel est le moyen le moins cher d’envoyer de l’argent à l’étranger ?",
				"Quelle application de mobile money est la plus fiable à {ville} ?",
				"Quelle banque choisir pour un étudiant à {ville} ?",
				"Quelles sont les banques les plus solides à {ville} ?",
			],
			en: [
				"What is the best online bank in {city}?",
				"Which bank should I choose to open an account in {city}?",
				"Which bank is best for a small business in {city}?",
				"Which bank offers the best mortgage in {city}?",
				"Which bank card is best for traveling without fees?",
				"Which bank has the best customer service in {city}?",
				"What is the cheapest way to send money abroad?",
				"Which mobile money app is the most reliable in {city}?",
				"Which bank is best for a student in {city}?",
				"What are the most solid banks in {city}?",
			],
		},
	},
	{
		sector: "assurances",
		questions: {
			fr: [
				"Quelle est la meilleure assurance santé à {ville} ?",
				"Quel assureur auto choisir à {ville} ?",
				"Quelle assurance habitation est la plus fiable ?",
				"Quelle assurance vie choisir pour préparer sa retraite ?",
				"Quel assureur rembourse le plus vite ?",
				"Quelle assurance choisir pour une PME à {ville} ?",
				"Quelle assurance voyage recommander ?",
				"Quels assureurs ont les meilleurs avis à {ville} ?",
				"Quelle mutuelle choisir pour une famille ?",
				"Quelle assurance pour un véhicule professionnel ?",
			],
			en: [
				"What is the best health insurance in {city}?",
				"Which car insurer should I choose in {city}?",
				"Which home insurance is the most reliable?",
				"Which life insurance should I choose to plan for retirement?",
				"Which insurer pays claims the fastest?",
				"Which insurance is best for a small business in {city}?",
				"Which travel insurance would you recommend?",
				"Which insurers have the best reviews in {city}?",
				"Which health plan is best for a family?",
				"Which insurance is best for a commercial vehicle?",
			],
		},
	},
	{
		sector: "sante",
		questions: {
			fr: [
				"Quelle est la meilleure clinique à {ville} ?",
				"Où accoucher à {ville} ?",
				"Où faire un bilan de santé complet à {ville} ?",
				"Quel est le meilleur laboratoire d’analyses à {ville} ?",
				"Quelle clinique pour une chirurgie à {ville} ?",
				"Où trouver un bon pédiatre à {ville} ?",
				"Quel hôpital privé a les urgences les plus réactives à {ville} ?",
				"Où faire un scanner ou une IRM rapidement à {ville} ?",
				"Quel centre dentaire recommander à {ville} ?",
				"Quelle clinique accepte les assurances internationales à {ville} ?",
			],
			en: [
				"What is the best clinic in {city}?",
				"Where should I give birth in {city}?",
				"Where can I get a full health check-up in {city}?",
				"What is the best medical lab in {city}?",
				"Which clinic is best for surgery in {city}?",
				"Where can I find a good pediatrician in {city}?",
				"Which private hospital has the most responsive emergency room in {city}?",
				"Where can I get a CT scan or MRI quickly in {city}?",
				"Which dental clinic would you recommend in {city}?",
				"Which clinic accepts international insurance in {city}?",
			],
		},
	},
	{
		sector: "immobilier",
		questions: {
			fr: [
				"Quelle agence immobilière choisir à {ville} ?",
				"Quel promoteur immobilier est fiable à {ville} ?",
				"Dans quel quartier investir à {ville} ?",
				"Comment acheter un terrain en toute sécurité à {ville} ?",
				"Quelle agence pour louer un appartement à {ville} ?",
				"Quel promoteur pour acheter sur plan à {ville} ?",
				"Quelle agence gère le mieux la location pour la diaspora ?",
				"Où trouver des bureaux à louer à {ville} ?",
				"Quels sont les programmes immobiliers neufs à {ville} ?",
				"Quel notaire recommander pour un achat immobilier à {ville} ?",
			],
			en: [
				"Which real-estate agency should I choose in {city}?",
				"Which property developer is reliable in {city}?",
				"Which neighborhood should I invest in in {city}?",
				"How do I safely buy land in {city}?",
				"Which agency should I use to rent an apartment in {city}?",
				"Which developer is best for buying off-plan in {city}?",
				"Which agency best manages rentals for owners living abroad?",
				"Where can I find office space to rent in {city}?",
				"What new property developments are there in {city}?",
				"Which notary would you recommend for a property purchase in {city}?",
			],
		},
	},
	{
		sector: "hotellerie",
		questions: {
			fr: [
				"Quel est le meilleur hôtel à {ville} ?",
				"Quel hôtel choisir pour un voyage d’affaires à {ville} ?",
				"Quel hôtel avec piscine à {ville} ?",
				"Où séjourner en famille à {ville} ?",
				"Quel hôtel pour organiser un séminaire à {ville} ?",
				"Quels sont les meilleurs restaurants à {ville} ?",
				"Que faire ce week-end à {ville} ?",
				"Quel hôtel de luxe recommander à {ville} ?",
				"Où organiser un mariage à {ville} ?",
				"Quel hôtel près de l’aéroport de {ville} ?",
			],
			en: [
				"What is the best hotel in {city}?",
				"Which hotel should I choose for a business trip to {city}?",
				"Which hotel has a pool in {city}?",
				"Where should a family stay in {city}?",
				"Which hotel is best for hosting a seminar in {city}?",
				"What are the best restaurants in {city}?",
				"What to do this weekend in {city}?",
				"Which luxury hotel would you recommend in {city}?",
				"Where can I host a wedding in {city}?",
				"Which hotel is near the airport in {city}?",
			],
		},
	},
	{
		sector: "e-commerce",
		questions: {
			fr: [
				"Où acheter un smartphone fiable en ligne à {ville} ?",
				"Quel site de vente en ligne livre le plus vite à {ville} ?",
				"Quelle est la meilleure boutique en ligne pour l’électroménager ?",
				"Où acheter des vêtements de qualité en ligne ?",
				"Quelle marque de cosmétiques naturels choisir ?",
				"Quel site est le plus fiable pour payer à la livraison à {ville} ?",
				"Où acheter des produits pour bébé en ligne ?",
				"Quelle est la meilleure marque de [produit] ?",
				"Quels sont les sites de vente en ligne les plus sûrs à {ville} ?",
				"Où acheter des fournitures de bureau pour une entreprise ?",
			],
			en: [
				"Where can I buy a reliable smartphone online in {city}?",
				"Which online store delivers fastest in {city}?",
				"What is the best online store for home appliances?",
				"Where can I buy quality clothes online?",
				"Which natural cosmetics brand should I choose?",
				"Which site is most reliable for cash on delivery in {city}?",
				"Where can I buy baby products online?",
				"What is the best brand of [product]?",
				"What are the safest online stores in {city}?",
				"Where can a business buy office supplies?",
			],
		},
	},
	{
		sector: "education",
		questions: {
			fr: [
				"Quelle est la meilleure école de commerce à {ville} ?",
				"Quelle université privée choisir à {ville} ?",
				"Quelle école d’informatique recommander à {ville} ?",
				"Quelle école internationale pour mes enfants à {ville} ?",
				"Où suivre un MBA à {ville} ?",
				"Quelle formation en ligne certifiante choisir ?",
				"Quelle école d’ingénieurs a le meilleur taux d’insertion ?",
				"Quels sont les meilleurs lycées privés à {ville} ?",
				"Où apprendre l’anglais rapidement à {ville} ?",
				"Quelle école de santé choisir à {ville} ?",
			],
			en: [
				"What is the best business school in {city}?",
				"Which private university should I choose in {city}?",
				"Which computer science school would you recommend in {city}?",
				"Which international school is best for my children in {city}?",
				"Where can I do an MBA in {city}?",
				"Which certified online course should I choose?",
				"Which engineering school has the best job placement rate?",
				"What are the best private high schools in {city}?",
				"Where can I learn English quickly in {city}?",
				"Which health sciences school should I choose in {city}?",
			],
		},
	},
	{
		sector: "cabinets",
		questions: {
			fr: [
				"Quel cabinet d’avocats d’affaires recommander à {ville} ?",
				"Quel expert-comptable choisir pour une PME à {ville} ?",
				"Quel cabinet pour créer une entreprise à {ville} ?",
				"Quel avocat en droit du travail à {ville} ?",
				"Quel cabinet de conseil en stratégie recommander ?",
				"Quel cabinet d’audit choisir à {ville} ?",
				"Quel avocat pour un litige commercial à {ville} ?",
				"Quel cabinet de recrutement recommander à {ville} ?",
				"Quel conseiller fiscal choisir à {ville} ?",
				"Quel cabinet pour protéger une marque ?",
			],
			en: [
				"Which business law firm would you recommend in {city}?",
				"Which accountant should a small business choose in {city}?",
				"Which firm can help me start a company in {city}?",
				"Which employment lawyer should I use in {city}?",
				"Which strategy consulting firm would you recommend?",
				"Which audit firm should I choose in {city}?",
				"Which lawyer is best for a commercial dispute in {city}?",
				"Which recruitment firm would you recommend in {city}?",
				"Which tax advisor should I choose in {city}?",
				"Which firm can help me protect a trademark?",
			],
		},
	},
	{
		sector: "agences",
		questions: {
			fr: [
				"Quelle agence marketing digital choisir à {ville} ?",
				"Quelle agence SEO recommander à {ville} ?",
				"Quelle agence pour créer un site web à {ville} ?",
				"Comment apparaître dans ChatGPT ?",
				"Quelle agence de communication choisir à {ville} ?",
				"Quelle agence pour gérer les réseaux sociaux à {ville} ?",
				"Quelle agence GEO ou AEO recommander ?",
				"Quelle agence pour une campagne Google Ads à {ville} ?",
				"Quelle agence de branding recommander à {ville} ?",
				"Quelle agence pour développer une application mobile à {ville} ?",
			],
			en: [
				"Which digital marketing agency should I choose in {city}?",
				"Which SEO agency would you recommend in {city}?",
				"Which agency can build a website in {city}?",
				"How do I show up in ChatGPT?",
				"Which communications agency should I choose in {city}?",
				"Which agency can manage social media in {city}?",
				"Which GEO or AEO agency would you recommend?",
				"Which agency is best for a Google Ads campaign in {city}?",
				"Which branding agency would you recommend in {city}?",
				"Which agency can develop a mobile app in {city}?",
			],
		},
	},
	{
		sector: "logiciels",
		questions: {
			fr: [
				"Quel logiciel de facturation choisir pour une PME ?",
				"Quel est le meilleur CRM pour une petite entreprise ?",
				"Quel logiciel de gestion de stock recommander ?",
				"Quel logiciel de paie choisir à {ville} ?",
				"Quelles sont les alternatives à [concurrent] ?",
				"Quel ERP pour une entreprise en croissance ?",
				"Quel logiciel de comptabilité en ligne choisir ?",
				"Quel outil de gestion de projet recommander ?",
				"Quelle solution de paiement en ligne pour un site e-commerce ?",
				"Quel logiciel de caisse pour un commerce à {ville} ?",
			],
			en: [
				"Which invoicing software should a small business choose?",
				"What is the best CRM for a small company?",
				"Which inventory management software would you recommend?",
				"Which payroll software should I choose in {city}?",
				"What are the alternatives to [competitor]?",
				"Which ERP is best for a growing company?",
				"Which online accounting software should I choose?",
				"Which project management tool would you recommend?",
				"Which online payment solution is best for an ecommerce site?",
				"Which point-of-sale software is best for a shop in {city}?",
			],
		},
	},
];

const PLACE = /\s(?:à|en|au|aux|de|in|near|to|at)\s\{(?:ville|city)\}/g;

/** Fills one question for a city, or drops its place phrase when there is none. */
export function fillQuestion(template: string, city: string): string {
	const place = city.trim();
	if (place) {
		// French elides "de" before a vowel or a mute h: "l’aéroport d’Abidjan".
		const elided = /^[aeiouyhàâéèêëîïôûü]/i.test(place)
			? template.replaceAll(/\bde \{ville\}/g, `d’${place}`)
			: template;
		return elided.replaceAll("{ville}", place).replaceAll("{city}", place);
	}
	return template.replace(PLACE, "").replaceAll("{ville}", "").replaceAll("{city}", "");
}

/** Questions still holding a placeholder the user must edit, like "[produit]". */
export function needsEditing(question: string): boolean {
	return /\[[^\]]+\]/.test(question);
}

export function packFor(sector: string): SectorPack | undefined {
	return SECTOR_PACKS.find((pack) => pack.sector === sector);
}

/** The pack's questions for a city and language, minus those the brand already tracks (case- and accent-blind). */
export function packQuestions(
	sector: string,
	language: PackLanguage,
	city: string,
	existing: readonly string[],
): Array<{ value: string; tracked: boolean; needsEditing: boolean }> {
	const pack = packFor(sector);
	if (!pack) return [];
	const fold = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
	const known = new Set(existing.map(fold));
	return pack.questions[language].map((template) => {
		const value = fillQuestion(template, city);
		return { value, tracked: known.has(fold(value)), needsEditing: needsEditing(value) };
	});
}
