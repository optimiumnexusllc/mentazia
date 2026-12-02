/**
 * E-mails of the GEO services ("Accompagnement GEO"). Every value that comes
 * from a customer or the team is escaped before it reaches the markup.
 */

import { type EmailContent, escapeHtml } from "./email-templates";

export type { EmailContent };

type Locale = "fr" | "en";

function layout(heading: string, paragraphs: string[], url: string, cta: string): string {
	const body = paragraphs.map((text) => `<p style="line-height:1.55;">${text}</p>`).join("");
	return `
		<div style="font-family: sans-serif; max-width: 520px; margin: 0 auto; color: #1f2937;">
			<p style="font-size: 18px; font-weight: 700; color: #4338ca; margin: 0 0 16px;">Mentazia · Accompagnement GEO</p>
			<h1 style="font-size: 20px;">${heading}</h1>
			${body}
			<p>
				<a href="${escapeHtml(url)}" style="display: inline-block; padding: 10px 20px; background-color: #4338ca; color: #ffffff; text-decoration: none; border-radius: 6px;">${cta}</a>
			</p>
			<p style="color: #9ca3af; font-size: 12px;">Mentazia · Optimium Nexus, LLC</p>
		</div>
	`.trim();
}

function quote(text: string): string {
	return `<span style="display:block;border-left:3px solid #c7d2fe;padding-left:12px;color:#374151;">${escapeHtml(text).replaceAll("\n", "<br>")}</span>`;
}

export interface NewRequestInput {
	offerName: string;
	company: string;
	contactName: string;
	contactEmail: string;
	contactPhone: string;
	website: string;
	country: string;
	interests: string[];
	message: string;
	source: "app" | "site";
	url: string;
}

/** To the team, in French: a new quote or mission request. */
export function newServiceRequestEmail(input: NewRequestInput): EmailContent {
	const who = input.company || input.contactName || input.contactEmail;
	const lines = [
		`<strong>Offre :</strong> ${escapeHtml(input.offerName)}`,
		`<strong>Contact :</strong> ${escapeHtml(input.contactName)} &lt;${escapeHtml(input.contactEmail)}&gt;${input.contactPhone ? ` · ${escapeHtml(input.contactPhone)}` : ""}`,
		input.website ? `<strong>Site :</strong> ${escapeHtml(input.website)}` : "",
		input.country ? `<strong>Pays :</strong> ${escapeHtml(input.country)}` : "",
		input.interests.length ? `<strong>Besoins :</strong> ${escapeHtml(input.interests.join(", "))}` : "",
		`<strong>Origine :</strong> ${input.source === "site" ? "site vitrine (prospect)" : "client dans l’application"}`,
	].filter(Boolean);
	return {
		subject: `Nouvelle demande d’accompagnement GEO : ${who}`,
		html: layout(
			`Nouvelle demande : ${escapeHtml(who)}`,
			[lines.join("<br>"), input.message ? quote(input.message) : ""].filter(Boolean),
			input.url,
			"Ouvrir la demande",
		),
		text: `Nouvelle demande d’accompagnement GEO (${input.offerName}) de ${who} <${input.contactEmail}>.\n${input.message}\n${input.url}`,
	};
}

/** To the person who asked from the public site: we got it. */
export function serviceRequestReceivedEmail(input: {
	name: string;
	offerName: string;
	locale: Locale;
	url: string;
}): EmailContent {
	const fr = input.locale === "fr";
	const hello = input.name
		? fr
			? `Bonjour ${escapeHtml(input.name)},`
			: `Hello ${escapeHtml(input.name)},`
		: fr
			? "Bonjour,"
			: "Hello,";
	return {
		subject: fr ? "Votre demande d’accompagnement GEO est bien reçue" : "We received your GEO services request",
		html: layout(
			fr ? "Demande reçue" : "Request received",
			[
				hello,
				fr
					? `Merci pour votre intérêt pour l’offre <strong>${escapeHtml(input.offerName)}</strong>. Un expert Mentazia vous répond sous 1 jour ouvré avec une première analyse de votre visibilité dans les IA et une proposition adaptée.`
					: `Thank you for your interest in the <strong>${escapeHtml(input.offerName)}</strong> offer. A Mentazia expert will get back to you within 1 business day with a first look at your AI visibility and a tailored proposal.`,
				fr
					? "En attendant, vous pouvez tester gratuitement si les IA recommandent votre marque."
					: "Meanwhile, you can check for free whether AI recommends your brand.",
			],
			input.url,
			fr ? "Faire le test IA gratuit" : "Take the free AI check",
		),
		text: fr
			? `Merci, votre demande d’accompagnement GEO (${input.offerName}) est bien reçue. Nous vous répondons sous 1 jour ouvré.`
			: `Thank you, we received your GEO services request (${input.offerName}). We will answer within 1 business day.`,
	};
}

export type ClientUpdate = "review" | "published" | "proposal" | "active" | "comment";

type Copy = Record<ClientUpdate, { subject: string; heading: string; text: string; cta: string }>;

/** `rawTitle` goes in subjects (plain text); `title` and `brand` are already escaped for the HTML. */
function frenchCopy(rawTitle: string, title: string, brand: string): Copy {
	return {
		review: {
			subject: `À valider : ${rawTitle}`,
			heading: "Un livrable attend votre validation",
			text: `L’équipe Mentazia a terminé « ${title} » pour ${brand}. Rien n’est publié sans votre accord : relisez-le, puis validez ou demandez des modifications.`,
			cta: "Relire et valider",
		},
		published: {
			subject: `Publié : ${rawTitle}`,
			heading: "C’est en ligne",
			text: `« ${title} » est publié. Mentazia mesure son effet sur votre visibilité dans les IA dans les prochaines semaines.`,
			cta: "Voir le livrable",
		},
		proposal: {
			subject: "Votre proposition d’accompagnement GEO",
			heading: "Votre proposition est prête",
			text: `Nous avons préparé une proposition d’accompagnement pour ${brand}, avec le plan d’action prévu.`,
			cta: "Voir la proposition",
		},
		active: {
			subject: "Votre accompagnement GEO démarre",
			heading: "C’est parti",
			text: `L’accompagnement de ${brand} démarre. Vous suivez chaque livrable et le validez depuis Mentazia.`,
			cta: "Suivre l’accompagnement",
		},
		comment: {
			subject: `Nouveau message : ${rawTitle}`,
			heading: "L’équipe Mentazia vous a écrit",
			text: `À propos de « ${title} » :`,
			cta: "Répondre",
		},
	};
}

function englishCopy(rawTitle: string, title: string, brand: string): Copy {
	return {
		review: {
			subject: `To approve: ${rawTitle}`,
			heading: "A deliverable awaits your approval",
			text: `The Mentazia team finished “${title}” for ${brand}. Nothing goes live without your approval: review it, then approve or ask for changes.`,
			cta: "Review and approve",
		},
		published: {
			subject: `Published: ${rawTitle}`,
			heading: "It is live",
			text: `“${title}” is published. Mentazia measures its effect on your AI visibility over the coming weeks.`,
			cta: "See the deliverable",
		},
		proposal: {
			subject: "Your GEO services proposal",
			heading: "Your proposal is ready",
			text: `We prepared a services proposal for ${brand}, with the planned actions.`,
			cta: "See the proposal",
		},
		active: {
			subject: "Your GEO services start",
			heading: "We are starting",
			text: `Services for ${brand} are starting. You follow and approve every deliverable in Mentazia.`,
			cta: "Follow the services",
		},
		comment: {
			subject: `New message: ${rawTitle}`,
			heading: "The Mentazia team wrote to you",
			text: `About “${title}”:`,
			cta: "Reply",
		},
	};
}

/** To the customer: something needs their eyes, or went live. */
export function serviceClientUpdateEmail(input: {
	update: ClientUpdate;
	title: string;
	brandName: string;
	detail?: string;
	locale: Locale;
	url: string;
}): EmailContent {
	const build = input.locale === "fr" ? frenchCopy : englishCopy;
	const chosen = build(input.title, escapeHtml(input.title), escapeHtml(input.brandName))[input.update];
	const paragraphs = input.detail ? [chosen.text, quote(input.detail)] : [chosen.text];
	return {
		subject: chosen.subject,
		html: layout(chosen.heading, paragraphs, input.url, chosen.cta),
		text: `${chosen.heading}\n${input.title}\n${input.detail ?? ""}\n${input.url}`,
	};
}

export type ClientAction = "approved" | "changes_requested" | "comment";

/** To the team, in French: the customer answered. */
export function serviceTeamUpdateEmail(input: {
	action: ClientAction;
	title: string;
	brandName: string;
	author: string;
	detail?: string;
	url: string;
}): EmailContent {
	const what = {
		approved: "a validé",
		changes_requested: "demande des modifications sur",
		comment: "a commenté",
	}[input.action];
	const heading = `${escapeHtml(input.author)} ${what} « ${escapeHtml(input.title)} »`;
	return {
		subject: `${input.brandName} : ${input.author} ${what} « ${input.title} »`,
		html: layout(
			heading,
			[`Marque : ${escapeHtml(input.brandName)}`, input.detail ? quote(input.detail) : ""].filter(Boolean),
			input.url,
			"Ouvrir la mission",
		),
		text: `${input.author} ${what} « ${input.title} » (${input.brandName}).\n${input.detail ?? ""}\n${input.url}`,
	};
}
