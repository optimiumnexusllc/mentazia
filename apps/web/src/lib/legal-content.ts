/**
 * Mentazia's legal documents, in French and English. These are starting drafts
 * written for Optimium Nexus, LLC; have a lawyer review them before relying on them.
 */
import { BRAND } from "@workspace/config/brand";
import { legalPageUrl } from "@workspace/config/legal";
import { PREPAID_GRACE_DAYS, PREPAID_MONTHS, PREPAID_REMINDER_DAYS } from "@workspace/config/mobile-money";
import type { Locale } from "@workspace/i18n";

export interface Localized<T> {
	fr: T;
	en: T;
}

export interface LegalSection {
	heading: Localized<string>;
	paragraphs: Localized<string[]>;
}

export interface LegalDocumentContent {
	title: Localized<string>;
	updated: string;
	intro: Localized<string>;
	sections: LegalSection[];
}

const COMPANY = BRAND.legalEntity;
const ADDRESS = "251 Little Falls Drive, Wilmington, DE 19808, USA";
const EMAIL = BRAND.supportEmail;
const UPDATED = "2026-11-29";
const REVISED = "2026-12-20";

const s = (fr: string, en: string): Localized<string> => ({ fr, en });
const p = (fr: string[], en: string[]): Localized<string[]> => ({ fr, en });

const [REMINDER_WEEK, REMINDER_DAY] = PREPAID_REMINDER_DAYS;
const MONTHS_FR = `${PREPAID_MONTHS.slice(0, -1).join(", ")} ou ${PREPAID_MONTHS.at(-1)}`;
const MONTHS_EN = `${PREPAID_MONTHS.slice(0, -1).join(", ")} or ${PREPAID_MONTHS.at(-1)}`;

const terms: LegalDocumentContent = {
	title: s("Conditions d’utilisation", "Terms of Service"),
	// Mobile money section, 2026-12-26.
	updated: "2026-12-26",
	intro: s(
		`Les présentes conditions régissent l’utilisation de Mentazia, service édité par ${COMPANY}, société à responsabilité limitée du Delaware (${ADDRESS}). En créant un compte ou en utilisant le service, vous les acceptez.`,
		`These terms govern your use of Mentazia, a service provided by ${COMPANY}, a Delaware limited liability company (${ADDRESS}). By creating an account or using the service, you agree to them.`,
	),
	sections: [
		{
			heading: s("1. Le service", "1. The service"),
			paragraphs: p(
				[
					"Mentazia mesure la présence d’une marque dans les réponses des assistants d’intelligence artificielle (ChatGPT, Gemini, Google AI, Claude, Perplexity et autres), analyse les sources qu’ils citent et propose des recommandations pour améliorer cette visibilité.",
					"Les réponses des IA varient d’une requête à l’autre et changent avec le temps. Les indicateurs fournis sont des mesures statistiques, pas une garantie de résultat, de classement ou de chiffre d’affaires.",
				],
				[
					"Mentazia measures how a brand appears in the answers of AI assistants (ChatGPT, Gemini, Google AI, Claude, Perplexity and others), analyzes the sources they cite and recommends ways to improve that visibility.",
					"AI answers vary from one query to the next and change over time. The metrics provided are statistical measurements, not a guarantee of any outcome, ranking or revenue.",
				],
			),
		},
		{
			heading: s("2. Compte", "2. Your account"),
			paragraphs: p(
				[
					"Vous devez fournir des informations exactes et garder vos identifiants confidentiels. Vous êtes responsable de l’activité réalisée depuis votre compte et des membres que vous invitez dans votre organisation.",
				],
				[
					"You must provide accurate information and keep your credentials confidential. You are responsible for activity under your account and for the members you invite to your organization.",
				],
			),
		},
		{
			heading: s("3. Abonnements et paiement", "3. Subscriptions and payment"),
			paragraphs: p(
				[
					"Paiement par carte : les offres payantes sont facturées d’avance, mensuellement ou annuellement, via Stripe. L’abonnement se renouvelle automatiquement jusqu’à sa résiliation depuis le portail de facturation. La résiliation prend effet à la fin de la période en cours.",
					"En cas d’échec d’un paiement par carte, le suivi continue pendant une courte période de grâce, puis il est suspendu jusqu’à régularisation. Vos données restent consultables.",
					`Paiement mobile money (Orange Money, Wave, MTN MoMo, Moov… en francs CFA, via pawaPay ou Flutterwave) : vous payez d’avance une période de ${MONTHS_FR} mois, sans renouvellement automatique. Un e-mail vous rappelle l’échéance ${REMINDER_WEEK} jours puis ${REMINDER_DAY} jour avant. Sans nouveau paiement, le suivi continue ${PREPAID_GRACE_DAYS} jours après l’échéance, puis s’arrête ; vos données restent consultables. Un nouveau paiement pour la même offre prolonge la période à partir de son échéance ; un changement d’offre s’applique aussitôt, les jours restants étant convertis au prorata des prix mensuels des deux offres.`,
					`Sauf obligation légale contraire, les périodes entamées ne sont pas remboursées, quel que soit le moyen de paiement. Une demande de remboursement d’un paiement mobile money s’adresse à ${EMAIL} ; si nous l’accordons, il porte sur le montant total du paiement, le prestataire le verse sur le portefeuille d’origine (cela peut prendre plusieurs jours) et la durée achetée par ce paiement est retirée de votre période dès que le prestataire accepte le remboursement.`,
					"Les prix peuvent évoluer ; tout changement vous est annoncé au moins 30 jours avant de s’appliquer à votre abonnement ou à votre prochaine période prépayée.",
				],
				[
					"Card payments: paid plans are billed in advance, monthly or annually, through Stripe. Subscriptions renew automatically until cancelled from the billing portal. Cancellation takes effect at the end of the current period.",
					"If a card payment fails, tracking continues for a short grace period and is then paused until payment is made. Your data stays readable.",
					`Mobile money (Orange Money, Wave, MTN MoMo, Moov… in CFA francs, through pawaPay or Flutterwave): you pay in advance for a period of ${MONTHS_EN} months, which does not renew automatically. An email reminds you ${REMINDER_WEEK} days and then ${REMINDER_DAY} day before it ends. Without a new payment, tracking continues for ${PREPAID_GRACE_DAYS} days after the end date and then stops; your data stays readable. A new payment for the same plan extends the period from its end date; a plan change applies at once, with the remaining days converted pro rata to the two plans’ monthly prices.`,
					`Unless the law requires otherwise, partial periods are not refunded, whatever the payment method. Refund requests for a mobile money payment go to ${EMAIL}; if we grant one, it covers the full amount of the payment, the provider pays it back to the original wallet (this can take several days) and the time bought with that payment is removed from your period as soon as the provider accepts the refund.`,
					"Prices may change; any change is announced at least 30 days before it applies to your subscription or to your next prepaid period.",
				],
			),
		},
		{
			heading: s("4. Vos données", "4. Your data"),
			paragraphs: p(
				[
					"Vous restez propriétaire des données que vous saisissez (marques, concurrents, prompts) et des rapports produits pour vous. Vous nous accordez le droit de les traiter uniquement pour fournir et améliorer le service, conformément à notre politique de confidentialité.",
				],
				[
					"You keep ownership of the data you enter (brands, competitors, prompts) and of the reports produced for you. You grant us the right to process it solely to provide and improve the service, as described in our privacy policy.",
				],
			),
		},
		{
			heading: s("5. Usage acceptable", "5. Acceptable use"),
			paragraphs: p(
				[
					"Vous vous engagez à respecter notre politique d’usage acceptable. Nous pouvons suspendre un compte qui la viole, après notification sauf en cas d’urgence.",
				],
				[
					"You agree to follow our acceptable use policy. We may suspend an account that violates it, after notice except in urgent cases.",
				],
			),
		},
		{
			heading: s("6. Propriété intellectuelle", "6. Intellectual property"),
			paragraphs: p(
				[
					"Le logiciel, la marque Mentazia et les contenus du site appartiennent à leurs titulaires respectifs. Mentazia s’appuie notamment sur le logiciel open source Elmo, distribué sous licence MIT.",
				],
				[
					"The software, the Mentazia brand and the site’s content belong to their respective owners. Mentazia builds on the open source Elmo software, distributed under the MIT license.",
				],
			),
		},
		{
			heading: s("7. Responsabilité", "7. Liability"),
			paragraphs: p(
				[
					"Le service est fourni « en l’état ». Dans les limites permises par la loi, notre responsabilité totale au titre du service est limitée aux sommes que vous nous avez versées au cours des 12 mois précédant l’événement en cause, et nous ne sommes pas responsables des dommages indirects (perte de chiffre d’affaires, de données ou d’opportunités).",
				],
				[
					"The service is provided “as is”. To the extent permitted by law, our total liability for the service is limited to the amounts you paid us in the 12 months before the event giving rise to the claim, and we are not liable for indirect damages (lost revenue, data or opportunities).",
				],
			),
		},
		{
			heading: s("8. Durée, modifications et droit applicable", "8. Term, changes and governing law"),
			paragraphs: p(
				[
					"Vous pouvez fermer votre compte à tout moment. Nous pouvons modifier ces conditions ; les changements importants vous sont notifiés par e-mail ou dans l’application au moins 30 jours à l’avance.",
					"Ces conditions sont régies par le droit de l’État du Delaware (États-Unis), sans préjudice des droits impératifs dont vous bénéficiez en tant que consommateur dans votre pays de résidence.",
				],
				[
					"You may close your account at any time. We may change these terms; material changes are notified by email or in the app at least 30 days in advance.",
					"These terms are governed by the laws of the State of Delaware (USA), without prejudice to the mandatory rights you enjoy as a consumer in your country of residence.",
				],
			),
		},
		{
			heading: s("9. Contact", "9. Contact"),
			paragraphs: p([`${COMPANY}, ${ADDRESS}. E-mail : ${EMAIL}.`], [`${COMPANY}, ${ADDRESS}. Email: ${EMAIL}.`]),
		},
	],
};

const privacy: LegalDocumentContent = {
	title: s("Politique de confidentialité", "Privacy Policy"),
	// Backup retention clause (12 months), 2026-12-23.
	updated: "2026-12-23",
	intro: s(
		`${COMPANY} (« nous ») est responsable du traitement des données personnelles collectées via Mentazia. Cette politique explique quelles données nous traitons, pourquoi, et quels sont vos droits.`,
		`${COMPANY} (“we”) is the controller of the personal data collected through Mentazia. This policy explains what we process, why, and what your rights are.`,
	),
	sections: [
		{
			heading: s("1. Données collectées", "1. Data we collect"),
			paragraphs: p(
				[
					"Compte : nom, adresse e-mail, mot de passe chiffré ou identifiant Google, organisation et rôle.",
					"Contenu du service : marques, sites web, concurrents, prompts suivis, réponses des IA et citations associées.",
					"Audit gratuit : adresse e-mail, site audité, résultat de l’audit, langue.",
					"Test IA gratuit : nom de la marque, site web, besoin décrit, adresse e-mail, résultat du test, langue.",
					"Demande de devis d’accompagnement : nom, adresse e-mail, téléphone, société, site web, pays, besoins cochés et message.",
					"Facturation : paiement par carte géré par Stripe ; nous ne stockons jamais vos numéros de carte. Paiement mobile money (Orange Money, Wave, MTN MoMo, Moov) traité par pawaPay ou Flutterwave : numéro de téléphone du portefeuille, opérateur, pays, montant et statut du paiement.",
					"Technique : journaux de connexion, adresse IP (sécurité et limitation des abus), préférences de langue et de devise.",
				],
				[
					"Account: name, email address, hashed password or Google identifier, organization and role.",
					"Service content: brands, websites, competitors, tracked prompts, AI answers and their citations.",
					"Free audit: email address, audited website, audit result, language.",
					"Free AI check: brand name, website, stated need, email address, check result, language.",
					"Services quote request: name, email address, phone, company, website, country, selected needs and message.",
					"Billing: card payments handled by Stripe; we never store your card numbers. Mobile money payments (Orange Money, Wave, MTN MoMo, Moov) processed by pawaPay or Flutterwave: wallet phone number, operator, country, amount and payment status.",
					"Technical: access logs, IP address (security and abuse prevention), language and currency preferences.",
				],
			),
		},
		{
			heading: s("2. Finalités et bases légales", "2. Purposes and legal bases"),
			paragraphs: p(
				[
					"Fournir le service et gérer votre abonnement (exécution du contrat) ; sécuriser la plateforme et prévenir les abus (intérêt légitime) ; vous recontacter au sujet du résultat de l’audit ou du test IA gratuit, et répondre à votre demande de devis (intérêt légitime ; vous pouvez vous y opposer à tout moment en nous écrivant) ; mesurer l’audience si vous l’acceptez (consentement) ; respecter nos obligations comptables et fiscales (obligation légale).",
				],
				[
					"Providing the service and managing your subscription (performance of contract); securing the platform and preventing abuse (legitimate interest); getting back to you about the result of the free audit or AI check, and answering your quote request (legitimate interest; you may object at any time by writing to us); measuring usage if you agree (consent); meeting accounting and tax obligations (legal obligation).",
				],
			),
		},
		{
			heading: s("3. Partage", "3. Sharing"),
			paragraphs: p(
				[
					"Nous ne vendons pas vos données. Nous les partageons uniquement avec les sous-traitants nécessaires au service, listés sur la page Sous-traitants, et lorsque la loi l’exige.",
				],
				[
					"We do not sell your data. We share it only with the processors needed to run the service, listed on the Subprocessors page, and when required by law.",
				],
			),
		},
		{
			heading: s("4. Transferts internationaux", "4. International transfers"),
			paragraphs: p(
				[
					"Certains sous-traitants sont situés aux États-Unis. Ces transferts sont encadrés par des clauses contractuelles types ou des mécanismes équivalents.",
				],
				[
					"Some processors are located in the United States. These transfers rely on standard contractual clauses or equivalent safeguards.",
				],
			),
		},
		{
			heading: s("5. Conservation", "5. Retention"),
			paragraphs: p(
				[
					"Données de compte et de service : pendant la durée du compte, puis supprimées de la base de production sous 90 jours après sa fermeture. Les sauvegardes chiffrées qui les contiennent encore sont détruites au fil de leur rotation, au plus tard 12 mois après ; elles ne servent qu’à rétablir le service après un incident. Adresses e-mail et résultats de l’audit et du test IA gratuits : 24 mois, puis supprimés automatiquement. Données de facturation : durée légale applicable.",
				],
				[
					"Account and service data: for the life of the account, then deleted from the production database within 90 days of closure. Encrypted backups that still contain them are destroyed as they rotate out, at the latest 12 months later; they are used only to restore the service after an incident. Email addresses and results of the free audit and AI check: 24 months, then deleted automatically. Billing records: the applicable legal period.",
				],
			),
		},
		{
			heading: s("6. Vos droits", "6. Your rights"),
			paragraphs: p(
				[
					"Selon votre pays (RGPD dans l’Union européenne, loi ivoirienne n° 2013-450, lois des États américains comme le CCPA…), vous pouvez demander l’accès, la rectification, l’effacement, la portabilité ou la limitation de vos données, et vous opposer à leur traitement. Écrivez-nous à " +
						EMAIL +
						". Vous pouvez aussi saisir l’autorité de protection des données de votre pays.",
				],
				[
					"Depending on where you live (GDPR in the European Union, Côte d’Ivoire law no. 2013-450, US state laws such as the CCPA…), you may request access, correction, deletion, portability or restriction of your data, and object to its processing. Write to us at " +
						EMAIL +
						". You may also contact your country’s data protection authority.",
				],
			),
		},
		{
			heading: s("7. Sécurité", "7. Security"),
			paragraphs: p(
				[
					"Chiffrement des échanges (HTTPS), secrets chiffrés au repos, accès restreints, sauvegardes quotidiennes et pare-feu. Aucune mesure n’étant infaillible, nous vous informerons en cas d’incident affectant vos données, comme la loi l’exige.",
				],
				[
					"Encrypted connections (HTTPS), secrets encrypted at rest, restricted access, daily backups and a firewall. As no measure is foolproof, we will notify you of any incident affecting your data as the law requires.",
				],
			),
		},
	],
};

const cookies: LegalDocumentContent = {
	title: s("Politique de cookies", "Cookie Policy"),
	// Time zone and Crisp, 2026-12-26.
	updated: "2026-12-26",
	intro: s(
		"Mentazia utilise un nombre minimal de cookies. Les cookies essentiels sont toujours actifs ; les autres ne sont déposés qu’avec votre accord.",
		"Mentazia uses as few cookies as possible. Essential cookies are always on; others are set only with your consent.",
	),
	sections: [
		{
			heading: s("Cookies essentiels", "Essential cookies"),
			paragraphs: p(
				[
					"Session de connexion (authentification et sécurité), protection anti-robots Cloudflare Turnstile (inscription, connexion et formulaires du site : audit, test IA, devis), préférence de langue (mentazia_locale, 12 mois), devise d’affichage des prix choisie sur le site (mentazia_currency, 12 mois), fuseau horaire de votre navigateur pour afficher les dates à votre heure dans l’application (tz, 30 jours) et mémorisation de vos choix de consentement.",
					"Chat d’assistance Crisp : rien n’est chargé tant que vous n’ouvrez pas le chat avec le bouton « Support ». Crisp dépose alors ses cookies (préfixe crisp-client, jusqu’à 6 mois, prolongés à chaque visite) pour retrouver votre conversation, et nous retenons dans votre navigateur que vous l’avez ouverte, jusqu’à votre déconnexion. Sur la démo, le chat se charge seulement si vous acceptez les statistiques.",
				],
				[
					"Sign-in session (authentication and security), Cloudflare Turnstile bot protection (sign-up, sign-in and the site’s forms: audit, AI check, quote), language preference (mentazia_locale, 12 months), the currency chosen for prices on the site (mentazia_currency, 12 months), your browser’s time zone so the app shows dates in your local time (tz, 30 days) and remembering your consent choices.",
					"Crisp support chat: nothing loads until you open the chat with the “Support” button. Crisp then sets its cookies (crisp-client prefix, up to 6 months, extended on each visit) to bring back your conversation, and we remember in your browser that you opened it, until you sign out. On the demo, the chat loads only if you accept analytics.",
				],
			),
		},
		{
			heading: s("Cookies optionnels", "Optional cookies"),
			paragraphs: p(
				[
					"Mesure d’audience et attribution publicitaire, uniquement si vous les acceptez dans la bannière, quel que soit votre pays. Vous pouvez changer d’avis à tout moment via le lien « Préférences cookies ».",
				],
				[
					"Analytics and ad attribution, only if you accept them in the banner, wherever you are. You can change your mind at any time via the “Cookie Preferences” link.",
				],
			),
		},
	],
};

function hostingLine(operator: LegalOperator): Localized<string> {
	const host = [operator.hostName, operator.hostAddress].filter(Boolean).join(", ");
	return host
		? s(`Hébergement du serveur et de la base de données : ${host}.`, `Server and database hosting: ${host}.`)
		: s(
				"Hébergement du serveur et de la base de données : notre fournisseur de serveur privé virtuel (VPS).",
				"Server and database hosting: our virtual private server (VPS) provider.",
			);
}

function subprocessors(operator: LegalOperator): LegalDocumentContent {
	const hosting = hostingLine(operator);
	return {
		title: s("Sous-traitants", "Subprocessors"),
		// Crisp loaded on request, 2026-12-26.
		updated: "2026-12-26",
		intro: s(
			"Voici les prestataires qui traitent des données pour faire fonctionner Mentazia. Nous annonçons tout ajout sur cette page.",
			"These are the providers that process data to run Mentazia. We announce any addition on this page.",
		),
		sections: [
			{
				heading: s("Liste", "List"),
				paragraphs: p(
					[
						hosting.fr,
						"cloro : collecte des réponses de ChatGPT, Google AI Mode, AI Overviews, Gemini et Bing pour vos prompts (prompts uniquement, aucune donnée personnelle).",
						"OpenRouter : interrogation des modèles d’IA et analyse des mentions (prompts et réponses).",
						"Stripe : paiements par carte et facturation.",
						"pawaPay et Flutterwave : paiements mobile money (Orange Money, Wave, MTN MoMo, Moov) en francs CFA, s’ils sont activés : numéro de téléphone du portefeuille, montant et statut du paiement.",
						"Resend : envoi des e-mails transactionnels.",
						"Google : connexion avec un compte Google, si vous la choisissez ; PageSpeed Insights (vitesse des pages auditées) et Search Console (données de recherche de votre site, si vous la connectez).",
						"DataForSEO : positions dans les moteurs de recherche, AI Overviews et liens entrants pour les mots-clés et domaines suivis, s’il est activé (aucune donnée personnelle).",
						"Sentry : suivi des erreurs de l’application, s’il est activé (message d’erreur, page concernée, navigateur ; les jetons des liens de partage sont masqués).",
						"Cloudflare (Turnstile) : protection anti-robots, si activée. PostHog et Microsoft Clarity : statistiques, uniquement s’ils sont activés et avec votre consentement. Crisp : chat d’assistance, s’il est activé, chargé seulement quand vous ouvrez le chat.",
					],
					[
						hosting.en,
						"cloro: collects ChatGPT, Google AI Mode, AI Overviews, Gemini and Bing answers to your prompts (prompts only, no personal data).",
						"OpenRouter: queries AI models and analyzes mentions (prompts and answers).",
						"Stripe: card payments and billing.",
						"pawaPay and Flutterwave: mobile money payments (Orange Money, Wave, MTN MoMo, Moov) in CFA francs, if enabled: wallet phone number, amount and payment status.",
						"Resend: transactional emails.",
						"Google: sign-in with a Google account, if you choose it; PageSpeed Insights (speed of audited pages) and Search Console (your site’s search data, if you connect it).",
						"DataForSEO: search engine rankings, AI Overviews and backlinks for tracked keywords and domains, if enabled (no personal data).",
						"Sentry: application error tracking, if enabled (error message, page, browser; share-link tokens are masked).",
						"Cloudflare (Turnstile): bot protection, if enabled. PostHog and Microsoft Clarity: analytics, only if enabled and with your consent. Crisp: support chat, if enabled, loaded only when you open the chat.",
					],
				),
			},
		],
	};
}

/** Lines shown only when the operator has filled them in (LEGAL_* variables): nothing is made up. */
function filled(lines: Array<[string, string, string | undefined]>): Localized<string[]> {
	const kept = lines.filter((line): line is [string, string, string] => Boolean(line[2]));
	return p(
		kept.map(([fr, , value]) => `${fr} : ${value}`),
		kept.map(([, en, value]) => `${en}: ${value}`),
	);
}

function legalNotice(operator: LegalOperator): LegalDocumentContent {
	const publisher = filled([
		["Adresse postale", "Postal address", operator.postalAddress],
		["Directeur de la publication", "Publication director", operator.publicationDirector],
	]);
	const host = filled([
		["Nom", "Name", operator.hostName],
		["Adresse", "Address", operator.hostAddress],
		["Téléphone", "Phone", operator.hostPhone],
	]);
	const sections: LegalSection[] = [
		{
			heading: s("Éditeur", "Publisher"),
			paragraphs: p(
				[
					`${COMPANY}, société à responsabilité limitée du Delaware, ${ADDRESS}.`,
					...publisher.fr,
					`E-mail : ${EMAIL}.`,
				],
				[`${COMPANY}, a Delaware limited liability company, ${ADDRESS}.`, ...publisher.en, `Email: ${EMAIL}.`],
			),
		},
	];
	if (host.fr.length > 0) sections.push({ heading: s("Hébergeur", "Host"), paragraphs: host });
	if (operator.euRepresentative) sections.push(euRepresentativeSection(operator.euRepresentative));
	return {
		title: s("Mentions légales", "Legal Notice"),
		updated: REVISED,
		intro: s(
			"Informations sur l’éditeur du site et du service Mentazia.",
			"Information about the publisher of the Mentazia website and service.",
		),
		sections,
	};
}

function euRepresentativeSection(representative: string): LegalSection {
	return {
		heading: s("Représentant dans l’Union européenne", "Representative in the European Union"),
		paragraphs: p(
			[`Pour les questions relatives à la protection des données (article 27 du RGPD) : ${representative}.`],
			[`For data protection matters (GDPR Article 27): ${representative}.`],
		),
	};
}

function withEuRepresentative(doc: LegalDocumentContent, representative: string | undefined): LegalDocumentContent {
	return representative ? { ...doc, sections: [...doc.sections, euRepresentativeSection(representative)] } : doc;
}

const acceptableUse: LegalDocumentContent = {
	title: s("Politique d’usage acceptable", "Acceptable Use Policy"),
	updated: UPDATED,
	intro: s(
		"Pour que Mentazia reste fiable pour tous, certains usages sont interdits.",
		"To keep Mentazia reliable for everyone, some uses are not allowed.",
	),
	sections: [
		{
			heading: s("Interdit", "Not allowed"),
			paragraphs: p(
				[
					"Utiliser le service à des fins illégales, frauduleuses ou pour porter atteinte aux droits d’autrui.",
					"Contourner les limites de votre offre, les limites de l’audit gratuit ou les mesures de sécurité, ou automatiser des requêtes massives sans accord écrit.",
					"Utiliser l’audit pour sonder des réseaux ou des systèmes que vous n’êtes pas autorisé à analyser.",
					"Suivre des prompts destinés à produire des contenus haineux, violents, sexuels impliquant des mineurs ou de la désinformation.",
					"Revendre l’accès au service sans offre ou accord prévu à cet effet.",
				],
				[
					"Using the service for illegal or fraudulent purposes or to infringe the rights of others.",
					"Circumventing your plan’s limits, the free audit’s limits or security measures, or automating bulk requests without written agreement.",
					"Using the audit to probe networks or systems you are not authorized to analyze.",
					"Tracking prompts meant to produce hateful, violent or sexual content involving minors, or disinformation.",
					"Reselling access to the service without a plan or agreement that allows it.",
				],
			),
		},
		{
			heading: s("Signalement", "Reporting"),
			paragraphs: p([`Signalez tout abus à ${EMAIL}.`], [`Report any abuse to ${EMAIL}.`]),
		},
	],
};

/** What only the operator knows, from LEGAL_* variables (docs/exploitation); each is shown only when set. */
export interface LegalOperator {
	publicationDirector?: string;
	postalAddress?: string;
	hostName?: string;
	hostAddress?: string;
	hostPhone?: string;
	euRepresentative?: string;
}

export const LEGAL_OPERATOR_ENV: Record<keyof LegalOperator, string> = {
	publicationDirector: "LEGAL_PUBLICATION_DIRECTOR",
	postalAddress: "LEGAL_POSTAL_ADDRESS",
	hostName: "LEGAL_HOST_NAME",
	hostAddress: "LEGAL_HOST_ADDRESS",
	hostPhone: "LEGAL_HOST_PHONE",
	euRepresentative: "LEGAL_EU_REPRESENTATIVE",
};

export function legalOperatorFromEnv(env: Record<string, string | undefined>): LegalOperator {
	const operator: LegalOperator = {};
	for (const [key, name] of Object.entries(LEGAL_OPERATOR_ENV) as Array<[keyof LegalOperator, string]>) {
		const value = env[name]?.trim();
		if (value) operator[key] = value;
	}
	return operator;
}

/** A legal document as published by this deployment, or undefined for an unknown slug. */
export function legalDocument(slug: string, operator: LegalOperator = {}): LegalDocumentContent | undefined {
	switch (slug) {
		case "terms":
			return terms;
		case "privacy":
			return withEuRepresentative(privacy, operator.euRepresentative);
		case "cookies":
			return cookies;
		case "subprocessors":
			return subprocessors(operator);
		case "acceptable-use":
			return acceptableUse;
		case "legal-notice":
			return legalNotice(operator);
		default:
			return undefined;
	}
}

/** Every document, without the operator's own details (titles, slugs, sitemap). */
export const LEGAL_CONTENT: Record<string, LegalDocumentContent> = Object.fromEntries(
	["terms", "privacy", "cookies", "subprocessors", "acceptable-use", "legal-notice"].flatMap((slug) => {
		const doc = legalDocument(slug);
		return doc ? [[slug, doc]] : [];
	}),
);

/** Title, canonical and hreflang of a legal page in `locale`. */
export function legalPageHead(slug: string, locale: Locale) {
	const doc = LEGAL_CONTENT[slug];
	return {
		meta: doc ? [{ title: `${doc.title[locale]} · ${BRAND.name}` }] : [],
		links: doc
			? [
					{ rel: "canonical", href: legalPageUrl(slug, locale) },
					{ rel: "alternate", hrefLang: "fr", href: legalPageUrl(slug, "fr") },
					{ rel: "alternate", hrefLang: "en", href: legalPageUrl(slug, "en") },
					{ rel: "alternate", hrefLang: "x-default", href: legalPageUrl(slug, "fr") },
				]
			: [],
	};
}

/** A legal page without ?lang follows the visitor's cookie or browser language: caches must keep them apart. */
export function legalPageHeaders(locale: Locale): Record<string, string> {
	return { "Content-Language": locale, Vary: "Accept-Language, Cookie" };
}
