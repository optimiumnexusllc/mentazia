/** Every user-controlled string (inviter name, organization name) is HTML-escaped before it lands in markup. */

export interface EmailContent {
	subject: string;
	html: string;
	text: string;
}

function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function wrapHtml(heading: string, sentence: string, url: string, cta = "Continuer"): string {
	return `
		<div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
			<p style="font-size: 18px; font-weight: 700; color: #4338ca; margin: 0 0 16px;">Citexa</p>
			<h1 style="font-size: 20px;">${heading}</h1>
			<p>${sentence}</p>
			<p>
				<a href="${url}" style="display: inline-block; padding: 10px 20px; background-color: #4338ca; color: #ffffff; text-decoration: none; border-radius: 6px;">
					${cta}
				</a>
			</p>
			<p style="color: #6b7280; font-size: 13px;">
				Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur : ${url}
			</p>
		</div>
	`.trim();
}

export function verificationEmail(input: { url: string }): EmailContent {
	const { url } = input;
	return {
		subject: "Vérifiez votre adresse e-mail",
		html: wrapHtml(
			"Vérifiez votre adresse e-mail",
			"Cliquez sur le bouton ci-dessous pour vérifier votre e-mail et finaliser votre inscription.",
			url,
		),
		text: `Vérifiez votre adresse e-mail en ouvrant ce lien : ${url}`,
	};
}

export function passwordResetEmail(input: { url: string }): EmailContent {
	const { url } = input;
	return {
		subject: "Réinitialisez votre mot de passe Citexa",
		html: wrapHtml(
			"Réinitialisez votre mot de passe",
			"Cliquez sur le bouton ci-dessous pour choisir un nouveau mot de passe.",
			url,
		),
		text: `Réinitialisez votre mot de passe Citexa en ouvrant ce lien : ${url}`,
	};
}

export function invitationEmail(input: { inviterName: string; orgName: string; url: string }): EmailContent {
	const { inviterName, orgName, url } = input;
	const safeInviterName = escapeHtml(inviterName);
	const safeOrgName = escapeHtml(orgName);
	return {
		subject: `${inviterName} vous invite à rejoindre ${orgName} sur Citexa`,
		html: wrapHtml(
			`Vous êtes invité à rejoindre ${safeOrgName}`,
			`${safeInviterName} vous invite à rejoindre ${safeOrgName} sur Citexa. Cliquez sur le bouton ci-dessous pour accepter.`,
			url,
			"Accepter l’invitation",
		),
		text: `${inviterName} vous invite à rejoindre ${orgName} sur Citexa. Acceptez l’invitation ici : ${url}`,
	};
}

export function paymentFailedEmail(input: { orgName: string; graceDays: number; url: string }): EmailContent {
	const { orgName, graceDays, url } = input;
	const safeOrgName = escapeHtml(orgName);
	return {
		subject: `Échec du paiement pour ${orgName} sur Citexa`,
		html: wrapHtml(
			"Échec du paiement",
			`Nous n’avons pas pu renouveler l’abonnement de l’organisation ${safeOrgName}. Le suivi continue pendant que Stripe réessaie, mais il sera mis en pause après ${graceDays} jours sans paiement réussi. Mettez à jour votre carte dans le portail de facturation pour éviter une interruption.`,
			url,
			"Mettre à jour le moyen de paiement",
		),
		text: `Nous n’avons pas pu renouveler l’abonnement de l’organisation ${orgName}. Mettez à jour votre carte sous ${graceDays} jours pour garder le suivi actif : ${url}`,
	};
}

export function paymentRecoveredEmail(input: { orgName: string; url: string }): EmailContent {
	const { orgName, url } = input;
	const safeOrgName = escapeHtml(orgName);
	return {
		subject: `Paiement reçu pour ${orgName} sur Citexa`,
		html: wrapHtml(
			"Tout est en ordre",
			`Le paiement de l’organisation ${safeOrgName} a bien été effectué et l’abonnement est de nouveau actif. Aucune action n’est nécessaire.`,
			url,
			"Voir la facturation",
		),
		text: `Le paiement de l’organisation ${orgName} a bien été effectué et l’abonnement est de nouveau actif. Voir la facturation : ${url}`,
	};
}

export function subscriptionEndedEmail(input: { orgName: string; url: string }): EmailContent {
	const { orgName, url } = input;
	const safeOrgName = escapeHtml(orgName);
	return {
		subject: `Votre abonnement Citexa pour ${orgName} est terminé`,
		html: wrapHtml(
			"Abonnement terminé",
			`L’abonnement de l’organisation ${safeOrgName} est terminé : le suivi des prompts est arrêté. Vos données restent consultables, et choisir une offre relance le suivi.`,
			url,
			"Voir la facturation",
		),
		text: `L’abonnement de l’organisation ${orgName} est terminé : le suivi des prompts est arrêté. Vos données restent consultables, et choisir une offre relance le suivi. Voir la facturation : ${url}`,
	};
}
