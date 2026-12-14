import { tl } from "@workspace/i18n";

/** Every user-controlled string (inviter name, organization name) is HTML-escaped before it lands in markup. */

export interface EmailContent {
	subject: string;
	html: string;
	text: string;
	/** Extra headers, e.g. List-Unsubscribe on recurring e-mail. */
	headers?: Record<string, string>;
	attachments?: { filename: string; content: Buffer; contentType?: string }[];
	replyTo?: string;
	/** Shown as the sender's name, in front of RESEND_FROM_EMAIL's address. */
	fromName?: string;
}

export function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function wrapHtml(heading: string, sentence: string, url: string, cta = tl("Continuer", "Continue")): string {
	return `
		<div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
			<p style="font-size: 18px; font-weight: 700; color: #4338ca; margin: 0 0 16px;">Mentazia</p>
			<h1 style="font-size: 20px;">${heading}</h1>
			<p>${sentence}</p>
			<p>
				<a href="${url}" style="display: inline-block; padding: 10px 20px; background-color: #4338ca; color: #ffffff; text-decoration: none; border-radius: 6px;">
					${cta}
				</a>
			</p>
			<p style="color: #6b7280; font-size: 13px;">
				${tl("Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :", "If the button doesn’t work, paste this link into your browser:")} ${url}
			</p>
			<p style="color: #9ca3af; font-size: 12px;">Mentazia · Optimium Nexus, LLC</p>
		</div>
	`.trim();
}

export function verificationEmail(input: { url: string }): EmailContent {
	const { url } = input;
	const heading = tl("Vérifiez votre adresse e-mail", "Verify your email address");
	return {
		subject: heading,
		html: wrapHtml(
			heading,
			tl(
				"Cliquez sur le bouton ci-dessous pour vérifier votre e-mail et finaliser votre inscription.",
				"Click the button below to verify your email and finish signing up.",
			),
			url,
		),
		text: tl(
			`Vérifiez votre adresse e-mail en ouvrant ce lien : ${url}`,
			`Verify your email address by opening this link: ${url}`,
		),
	};
}

export function passwordResetEmail(input: { url: string }): EmailContent {
	const { url } = input;
	return {
		subject: tl("Réinitialisez votre mot de passe Mentazia", "Reset your Mentazia password"),
		html: wrapHtml(
			tl("Réinitialisez votre mot de passe", "Reset your password"),
			tl(
				"Cliquez sur le bouton ci-dessous pour choisir un nouveau mot de passe.",
				"Click the button below to choose a new password.",
			),
			url,
		),
		text: tl(
			`Réinitialisez votre mot de passe Mentazia en ouvrant ce lien : ${url}`,
			`Reset your Mentazia password by opening this link: ${url}`,
		),
	};
}

export function invitationEmail(input: { inviterName: string; orgName: string; url: string }): EmailContent {
	const { inviterName, orgName, url } = input;
	const safeInviterName = escapeHtml(inviterName);
	const safeOrgName = escapeHtml(orgName);
	return {
		subject: tl(
			`${inviterName} vous invite à rejoindre ${orgName} sur Mentazia`,
			`${inviterName} invited you to join ${orgName} on Mentazia`,
		),
		html: wrapHtml(
			tl(`Vous êtes invité à rejoindre ${safeOrgName}`, `You’re invited to join ${safeOrgName}`),
			tl(
				`${safeInviterName} vous invite à rejoindre ${safeOrgName} sur Mentazia. Cliquez sur le bouton ci-dessous pour accepter.`,
				`${safeInviterName} invited you to join ${safeOrgName} on Mentazia. Click the button below to accept.`,
			),
			url,
			tl("Accepter l’invitation", "Accept invitation"),
		),
		text: tl(
			`${inviterName} vous invite à rejoindre ${orgName} sur Mentazia. Acceptez l’invitation ici : ${url}`,
			`${inviterName} invited you to join ${orgName} on Mentazia. Accept the invitation here: ${url}`,
		),
	};
}

export function paymentFailedEmail(input: { orgName: string; graceDays: number; url: string }): EmailContent {
	const { orgName, graceDays, url } = input;
	const safeOrgName = escapeHtml(orgName);
	return {
		subject: tl(`Échec du paiement pour ${orgName} sur Mentazia`, `Payment failed for ${orgName} on Mentazia`),
		html: wrapHtml(
			tl("Échec du paiement", "Payment failed"),
			tl(
				`Nous n’avons pas pu renouveler l’abonnement de l’organisation ${safeOrgName}. Le suivi continue pendant que Stripe réessaie, mais il sera mis en pause après ${graceDays} jours sans paiement réussi. Mettez à jour votre carte dans le portail de facturation pour éviter une interruption.`,
				`We couldn’t renew the subscription for ${safeOrgName}. Tracking continues while Stripe retries, but it pauses after ${graceDays} days without a successful payment. Update your card in the billing portal to avoid a pause.`,
			),
			url,
			tl("Mettre à jour le moyen de paiement", "Update payment method"),
		),
		text: tl(
			`Nous n’avons pas pu renouveler l’abonnement de l’organisation ${orgName}. Mettez à jour votre carte sous ${graceDays} jours pour garder le suivi actif : ${url}`,
			`We couldn’t renew the subscription for ${orgName}. Update your card within ${graceDays} days to keep tracking active: ${url}`,
		),
	};
}

export function paymentRecoveredEmail(input: { orgName: string; url: string }): EmailContent {
	const { orgName, url } = input;
	const safeOrgName = escapeHtml(orgName);
	return {
		subject: tl(`Paiement reçu pour ${orgName} sur Mentazia`, `Payment received for ${orgName} on Mentazia`),
		html: wrapHtml(
			tl("Tout est en ordre", "You’re all set"),
			tl(
				`Le paiement de l’organisation ${safeOrgName} a bien été effectué et l’abonnement est de nouveau actif. Aucune action n’est nécessaire.`,
				`The payment for ${safeOrgName} went through and the subscription is active again. No action is needed.`,
			),
			url,
			tl("Voir la facturation", "View billing"),
		),
		text: tl(
			`Le paiement de l’organisation ${orgName} a bien été effectué et l’abonnement est de nouveau actif. Voir la facturation : ${url}`,
			`The payment for ${orgName} went through and the subscription is active again. View billing: ${url}`,
		),
	};
}

export function subscriptionEndedEmail(input: { orgName: string; url: string }): EmailContent {
	const { orgName, url } = input;
	const safeOrgName = escapeHtml(orgName);
	return {
		subject: tl(
			`Votre abonnement Mentazia pour ${orgName} est terminé`,
			`Your Mentazia subscription for ${orgName} has ended`,
		),
		html: wrapHtml(
			tl("Abonnement terminé", "Subscription ended"),
			tl(
				`L’abonnement de l’organisation ${safeOrgName} est terminé : le suivi des prompts est arrêté. Vos données restent consultables, et choisir une offre relance le suivi.`,
				`The subscription for ${safeOrgName} has ended, so prompt tracking has stopped. Your data stays readable, and choosing a plan restarts tracking.`,
			),
			url,
			tl("Voir la facturation", "View billing"),
		),
		text: tl(
			`L’abonnement de l’organisation ${orgName} est terminé : le suivi des prompts est arrêté. Vos données restent consultables, et choisir une offre relance le suivi. Voir la facturation : ${url}`,
			`The subscription for ${orgName} has ended, so prompt tracking has stopped. Your data stays readable, and choosing a plan restarts tracking. View billing: ${url}`,
		),
	};
}

export function apiKeyExpiryEmail(input: {
	keyName: string;
	orgName: string;
	expiresOn: string;
	url: string;
}): EmailContent {
	const { keyName, orgName, expiresOn, url } = input;
	const safeKey = escapeHtml(keyName);
	const safeOrg = escapeHtml(orgName);
	return {
		subject: tl(`Votre clé API « ${keyName} » expire bientôt`, `Your API key "${keyName}" expires soon`),
		html: wrapHtml(
			tl("Une clé API expire bientôt", "An API key expires soon"),
			tl(
				`La clé « ${safeKey} » de ${safeOrg} cessera de fonctionner le ${escapeHtml(expiresOn)}. Créez-en une nouvelle et remplacez-la dans vos intégrations avant cette date.`,
				`The key "${safeKey}" of ${safeOrg} stops working on ${escapeHtml(expiresOn)}. Create a new one and replace it in your integrations before then.`,
			),
			url,
			tl("Gérer les clés API", "Manage API keys"),
		),
		text: tl(
			`La clé « ${keyName} » de ${orgName} expire le ${expiresOn}. Remplacez-la ici : ${url}`,
			`The key "${keyName}" of ${orgName} expires on ${expiresOn}. Replace it here: ${url}`,
		),
	};
}
