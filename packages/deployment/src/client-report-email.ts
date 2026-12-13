/**
 * The scheduled client report e-mail: a short summary, the PDF attached and a
 * link to the live dashboard, in the agency's colors when its plan includes
 * white-label. Rendered inside the report's locale, so `tl` picks its language.
 * Every name is user data and is escaped before it reaches markup.
 */

import { getModelMeta } from "@workspace/config/models";
import { getLocale, tl } from "@workspace/i18n";
import type { PeriodComparison } from "@workspace/lib/brand-summary/summary";
import { formatPoints } from "./digest-email";
import { type EmailContent, escapeHtml } from "./email-templates";

export interface ClientReportEmailInput {
	brandName: string;
	days: number;
	comparison: PeriodComparison;
	/** Empty when the report is Mentazia's own. */
	agencyName: string;
	color: string;
	contactEmail?: string;
	poweredBy: boolean;
	/** The live read-only dashboard; null when no link could be made. */
	dashboardUrl: string | null;
	unsubscribeUrl: string;
	oneClickUnsubscribeUrl: string;
	attachment: { filename: string; bytes: Uint8Array };
	test?: boolean;
}

const INK = "#111827";
const MUTED = "#6b7280";
const DEFAULT_COLOR = "#4338ca";

function percent(value: number | null): string {
	if (value === null) return "—";
	const rounded = Math.round(value * 100);
	return getLocale() === "fr" ? `${rounded} %` : `${rounded}%`;
}

function periodLabel(days: number): string {
	return days === 7
		? tl("des 7 derniers jours", "for the last 7 days")
		: tl(`des ${days} derniers jours`, `for the last ${days} days`);
}

function summaryLines(input: ClientReportEmailInput): string[] {
	const c = input.comparison;
	const lines = [
		tl(
			`Visibilité dans les réponses IA : ${percent(c.current.visibility)} (${formatPoints(c.visibilityDelta)})`,
			`Visibility in AI answers: ${percent(c.current.visibility)} (${formatPoints(c.visibilityDelta)})`,
		),
	];
	const voice = c.current.shareOfVoice.find((entry) => entry.isBrand);
	if (voice && c.current.shareOfVoice.length > 1) {
		lines.push(
			tl(
				`Part de voix face aux concurrents : ${percent(voice.share)}`,
				`Share of voice against competitors: ${percent(voice.share)}`,
			),
		);
	}
	const best = c.current.models[0];
	if (best) {
		const label = getModelMeta(best.model).label;
		lines.push(
			tl(
				`Meilleur assistant : ${label} (${percent(best.visibility)})`,
				`Strongest assistant: ${label} (${percent(best.visibility)})`,
			),
		);
	}
	lines.push(
		tl(
			`${c.current.runs} réponses IA analysées sur la période.`,
			`${c.current.runs} AI answers analyzed over the period.`,
		),
	);
	return lines;
}

export function clientReportEmail(input: ClientReportEmailInput): EmailContent {
	const color = /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : DEFAULT_COLOR;
	const author = input.agencyName.trim() || "Mentazia";
	const brand = input.brandName;
	const subject = `${input.test ? "[Test] " : ""}${tl(
		`${brand} : rapport de visibilité IA ${periodLabel(input.days)}`,
		`${brand}: AI visibility report ${periodLabel(input.days)}`,
	)}`;
	const intro = tl(
		`Voici le rapport de visibilité de ${brand} dans les réponses des assistants IA (ChatGPT, Gemini, Perplexity…) ${periodLabel(input.days)}. Le rapport complet est en pièce jointe (PDF).`,
		`Here is ${brand}’s visibility report in AI assistant answers (ChatGPT, Gemini, Perplexity…) ${periodLabel(input.days)}. The full report is attached (PDF).`,
	);
	const lines = summaryLines(input);
	const cta = tl("Ouvrir le tableau de bord en ligne", "Open the Live Dashboard");
	const footer = tl(`Vous recevez ce rapport de la part de ${author}.`, `You receive this report from ${author}.`);
	const contact = input.contactEmail?.trim();

	const html = `
<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:560px;margin:0 auto;color:${INK};">
	<p style="font-size:18px;font-weight:800;color:${color};margin:0 0 20px;">${escapeHtml(author)}</p>
	<p style="margin:0 0 20px;font-size:15px;">${escapeHtml(intro)}</p>
	<ul style="margin:0 0 20px;padding-left:18px;font-size:15px;">${lines.map((line) => `<li style="margin:0 0 6px;">${escapeHtml(line)}</li>`).join("")}</ul>
	${
		input.dashboardUrl
			? `<p style="margin:0 0 24px;"><a href="${escapeHtml(input.dashboardUrl)}" style="display:inline-block;padding:10px 18px;background:${color};color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;font-size:14px;">${escapeHtml(cta)}</a></p>`
			: ""
	}
	${contact ? `<p style="margin:0 0 20px;font-size:14px;color:${INK};">${escapeHtml(tl("Une question ? Écrivez à", "Questions? Write to"))} <a href="mailto:${escapeHtml(contact)}" style="color:${color};">${escapeHtml(contact)}</a>.</p>` : ""}
	<p style="color:${MUTED};font-size:12px;margin:24px 0 0;">${escapeHtml(footer)}
		<a href="${escapeHtml(input.unsubscribeUrl)}" style="color:${MUTED};">${escapeHtml(tl("Ne plus recevoir ce rapport", "Stop receiving this report"))}</a></p>
	${input.poweredBy ? `<p style="color:#9ca3af;font-size:12px;margin:8px 0 0;">${escapeHtml(tl("Mesuré avec Mentazia", "Measured with Mentazia"))}</p>` : ""}
</div>`.trim();

	const text = [
		intro,
		"",
		...lines.map((line) => `• ${line}`),
		"",
		...(input.dashboardUrl ? [`${cta} : ${input.dashboardUrl}`, ""] : []),
		...(contact ? [`${tl("Contact", "Contact")} : ${contact}`, ""] : []),
		footer,
		`${tl("Ne plus recevoir ce rapport", "Stop receiving this report")} : ${input.unsubscribeUrl}`,
	].join("\n");

	return {
		subject,
		html,
		text,
		headers: {
			"List-Unsubscribe": `<${input.oneClickUnsubscribeUrl}>`,
			"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
		},
		attachments: [
			{
				filename: input.attachment.filename,
				content: Buffer.from(input.attachment.bytes),
				contentType: "application/pdf",
			},
		],
		...(contact && { replyTo: contact }),
		...(input.agencyName.trim() && { fromName: input.agencyName.trim() }),
	};
}
