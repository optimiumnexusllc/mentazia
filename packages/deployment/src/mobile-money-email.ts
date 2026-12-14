/**
 * E-mails of prepaid mobile money periods: the receipt, the reminders before the
 * end (with the renewal link), and the notice that the paid period is over.
 * Dates are those of the periods, in UTC, and say so. Organization names are
 * escaped before they reach the markup.
 */

import { formatMoney } from "@workspace/config/currency";
import {
	MOBILE_MONEY_PROVIDER_LABELS,
	type MobileMoneyProviderId,
	PREPAID_GRACE_DAYS,
} from "@workspace/config/mobile-money";
import { type PlanKey, planDisplayName } from "@workspace/config/plans";
import { tl } from "@workspace/i18n";
import { type EmailContent, escapeHtml } from "./email-templates";

function layout(heading: string, paragraphs: string[], url: string, cta: string): string {
	const body = paragraphs.map((paragraph) => `<p style="line-height:1.55;">${paragraph}</p>`).join("");
	return `
		<div style="font-family: sans-serif; max-width: 520px; margin: 0 auto; color: #1f2937;">
			<p style="font-size: 18px; font-weight: 700; color: #4338ca; margin: 0 0 16px;">Mentazia</p>
			<h1 style="font-size: 20px;">${heading}</h1>
			${body}
			<p>
				<a href="${escapeHtml(url)}" style="display: inline-block; padding: 10px 20px; background-color: #4338ca; color: #ffffff; text-decoration: none; border-radius: 6px;">${cta}</a>
			</p>
			<p style="color: #9ca3af; font-size: 12px;">Mentazia · Optimium Nexus, LLC</p>
		</div>
	`.trim();
}

function day(date: Date): string {
	return date.toLocaleDateString(tl("fr-FR", "en-GB"), {
		day: "numeric",
		month: "long",
		year: "numeric",
		timeZone: "UTC",
	});
}

/** The exact end of a period: the date alone can be the day before or after where the reader is. */
export function endsAt(date: Date): string {
	const time = date.toLocaleTimeString(tl("fr-FR", "en-GB"), { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
	return tl(`${day(date)} à ${time} UTC`, `${day(date)} at ${time} UTC`);
}

function money(amount: number, currency: string): string {
	return formatMoney(amount, currency.toLowerCase() === "xaf" ? "xaf" : "xof", tl("fr", "en") as "fr" | "en");
}

export interface ReceiptInput {
	orgName: string;
	plan: string;
	months: number;
	amount: number;
	currency: string;
	provider: string;
	reference: string;
	paymentMethod: string | null;
	payerPhoneMasked: string | null;
	paidAt: Date;
	periodEnd: Date;
	url: string;
}

function planName(plan: string): string {
	return planDisplayName(plan as PlanKey);
}

function providerName(provider: string): string {
	return MOBILE_MONEY_PROVIDER_LABELS[provider as MobileMoneyProviderId] ?? provider;
}

export function prepaidReceiptEmail(input: ReceiptInput): EmailContent {
	const org = escapeHtml(input.orgName);
	const rows: [string, string][] = [
		[tl("Organisation", "Organization"), input.orgName],
		[
			tl("Offre", "Plan"),
			`${planName(input.plan)} · ${input.months} ${tl("mois", input.months === 1 ? "month" : "months")}`,
		],
		[tl("Montant payé", "Amount paid"), money(input.amount, input.currency)],
		[
			tl("Moyen de paiement", "Payment method"),
			[tl("Mobile money", "Mobile money"), providerName(input.provider), input.paymentMethod, input.payerPhoneMasked]
				.filter(Boolean)
				.join(" · "),
		],
		[tl("Date du paiement", "Payment date"), day(input.paidAt)],
		[tl("Offre active jusqu’au", "Plan active until"), endsAt(input.periodEnd)],
		[tl("Référence", "Reference"), input.reference],
	];
	const table = `<table style="border-collapse:collapse;width:100%;">${rows
		.map(
			([label, value]) =>
				`<tr><td style="padding:4px 8px 4px 0;color:#6b7280;">${escapeHtml(label)}</td><td style="padding:4px 0;">${escapeHtml(value)}</td></tr>`,
		)
		.join("")}</table>`;
	return {
		subject: tl(`Reçu de paiement Mentazia pour ${input.orgName}`, `Mentazia payment receipt for ${input.orgName}`),
		html: layout(
			tl("Paiement reçu, merci", "Payment received, thank you"),
			[
				tl(
					`Le paiement de l’organisation ${org} est confirmé par le prestataire et votre offre est active.`,
					`The provider confirmed the payment for ${org} and your plan is active.`,
				),
				table,
				tl(
					"Ce paiement ne se renouvelle pas tout seul : nous vous préviendrons 7 jours puis 1 jour avant la fin.",
					"This payment does not renew by itself: we will remind you 7 days and 1 day before it ends.",
				),
			],
			input.url,
			tl("Voir la facturation", "View billing"),
		),
		text: [
			tl("Paiement reçu, merci.", "Payment received, thank you."),
			...rows.map(([label, value]) => `${label} : ${value}`),
			input.url,
		].join("\n"),
	};
}

export interface ReminderInput {
	orgName: string;
	plan: string;
	periodEnd: Date;
	daysLeft: number;
	url: string;
}

export function prepaidReminderEmail(input: ReminderInput): EmailContent {
	const org = escapeHtml(input.orgName);
	const when = endsAt(input.periodEnd);
	const soon = input.daysLeft <= 1;
	const lead = soon
		? tl(
				`L’offre ${planName(input.plan)} de ${org} se termine demain (${when}).`,
				`The ${planName(input.plan)} plan for ${org} ends tomorrow (${when}).`,
			)
		: tl(
				`L’offre ${planName(input.plan)} de ${org} se termine le ${when}.`,
				`The ${planName(input.plan)} plan for ${org} ends on ${when}.`,
			);
	const after = tl(
		`Sans renouvellement, le suivi continue encore ${PREPAID_GRACE_DAYS} jours, puis il s’arrête. Vos données restent consultables.`,
		`Without a renewal, tracking goes on for ${PREPAID_GRACE_DAYS} more days, then it stops. Your data stays readable.`,
	);
	return {
		subject: soon
			? tl(
					`Votre offre Mentazia se termine demain (${input.orgName})`,
					`Your Mentazia plan ends tomorrow (${input.orgName})`,
				)
			: tl(
					`Votre offre Mentazia se termine le ${when} (${input.orgName})`,
					`Your Mentazia plan ends on ${when} (${input.orgName})`,
				),
		html: layout(
			tl("Pensez à renouveler", "Time to renew"),
			[lead, after],
			input.url,
			tl("Renouveler par mobile money", "Renew with Mobile Money"),
		),
		text: `${lead.replaceAll(org, input.orgName)}\n${after}\n${input.url}`,
	};
}

export function prepaidEndedEmail(input: { orgName: string; url: string }): EmailContent {
	const org = escapeHtml(input.orgName);
	const sentence = tl(
		`La période payée de l’organisation ${org} est terminée et le suivi est arrêté. Vos données restent consultables, et un nouveau paiement rétablit votre offre aussitôt confirmé. Vous pouvez aussi choisir une autre offre depuis l’application.`,
		`The paid period for ${org} has ended and tracking has stopped. Your data stays readable, and a new payment restores your plan as soon as it is confirmed. You can also choose another plan in the app.`,
	);
	return {
		subject: tl(
			`Votre offre Mentazia est terminée (${input.orgName})`,
			`Your Mentazia plan has ended (${input.orgName})`,
		),
		html: layout(
			tl("Votre période payée est terminée", "Your paid period has ended"),
			[sentence],
			input.url,
			tl("Renouveler", "Renew"),
		),
		text: `${sentence.replaceAll(org, input.orgName)}\n${input.url}`,
	};
}
