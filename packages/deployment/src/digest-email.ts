/**
 * The weekly AI-visibility digest. Rendered once per recipient inside that
 * recipient's locale, so `tl` picks their language. Every brand, model and
 * competitor name is user data and is escaped before it reaches markup.
 */

import { getModelMeta } from "@workspace/config/models";
import { getLocale, tl } from "@workspace/i18n";
import type { DigestAlert, PeriodComparison } from "@workspace/lib/brand-summary/summary";
import { type EmailContent, escapeHtml } from "./email-templates";

export interface DigestAccuracyError {
	factLabel: string;
	stated: string;
	expected: string;
}

export interface DigestBrandSection {
	brandName: string;
	/** The brand's dashboard. */
	url: string;
	opportunitiesUrl: string;
	comparison: PeriodComparison;
	/** Wrong facts AI started giving this week, from the Exactitude page. */
	accuracy?: { newErrors: DigestAccuracyError[]; url: string };
}

const MAX_ERRORS_LISTED = 3;

export interface WeeklyDigestInput {
	userName: string;
	brands: DigestBrandSection[];
	settingsUrl: string;
	/** The confirmation page linked from the footer. */
	unsubscribeUrl: string;
	/** RFC 8058 one-click endpoint, for the List-Unsubscribe header. */
	oneClickUnsubscribeUrl: string;
}

const INK = "#111827";
const MUTED = "#6b7280";
const BRAND = "#4338ca";
const UP = "#047857";
const DOWN = "#b91c1c";

function formatNumber(value: number, digits = 0): string {
	return new Intl.NumberFormat(getLocale() === "fr" ? "fr-FR" : "en-US", {
		maximumFractionDigits: digits,
		minimumFractionDigits: 0,
	}).format(value);
}

function formatPercent(value: number | null): string {
	if (value === null) return "—";
	return getLocale() === "fr" ? `${formatNumber(value * 100)}\u00a0%` : `${formatNumber(value * 100)}%`;
}

export function formatPoints(delta: number | null): string {
	if (delta === null) return tl("nouveau", "new");
	if (delta === 0) return tl("stable", "steady");
	const sign = delta > 0 ? "+" : "−";
	return `${sign}${formatNumber(Math.abs(delta), 1)} pt${Math.abs(delta) >= 2 ? "s" : ""}`;
}

const deltaColor = (delta: number | null) => (delta === null || delta === 0 ? MUTED : delta > 0 ? UP : DOWN);

const modelLabel = (model: string) => getModelMeta(model).label;

/** One line per alert, already in the recipient's language. Exported for the tests and the in-app preview. */
export function describeAlert(alert: DigestAlert, brandName: string): string {
	const points = formatPoints(alert.delta);
	switch (alert.kind) {
		case "visibility-drop":
			return tl(
				`La visibilité de ${brandName} dans les réponses IA a baissé de ${points.slice(1)}.`,
				`${brandName}’s visibility in AI answers fell by ${points.slice(1)}.`,
			);
		case "visibility-rise":
			return tl(
				`La visibilité de ${brandName} dans les réponses IA a progressé de ${points.slice(1)}.`,
				`${brandName}’s visibility in AI answers rose by ${points.slice(1)}.`,
			);
		case "model-drop": {
			const model = modelLabel(alert.subject ?? "");
			return tl(`Recul sur ${model} : ${points}.`, `Losing ground on ${model}: ${points}.`);
		}
		case "overtaken":
			return tl(
				`${alert.subject} est désormais cité plus souvent que ${brandName}.`,
				`${alert.subject} is now mentioned more often than ${brandName}.`,
			);
		case "negative-rise":
			return tl(
				`Les mentions négatives de ${brandName} ont augmenté de ${points.slice(1)}.`,
				`Negative mentions of ${brandName} rose by ${points.slice(1)}.`,
			);
	}
}

const newErrorCount = (section: DigestBrandSection) => section.accuracy?.newErrors.length ?? 0;

export function describeAccuracyError(error: DigestAccuracyError): string {
	return tl(
		`${error.factLabel} : les IA disent « ${error.stated} », la bonne valeur est « ${error.expected} ».`,
		`${error.factLabel}: AI says “${error.stated}”, the right value is “${error.expected}”.`,
	);
}

function accuracySubject(brands: DigestBrandSection[]): string | null {
	const worst = brands.reduce<DigestBrandSection | null>(
		(best, section) => (newErrorCount(section) > (best ? newErrorCount(best) : 0) ? section : best),
		null,
	);
	if (!worst) return null;
	const count = newErrorCount(worst);
	return tl(
		`⚠️ ${worst.brandName} : ${count} information(s) fausse(s) donnée(s) par les IA cette semaine`,
		`⚠️ ${worst.brandName}: AI gave ${count} wrong fact(s) this week`,
	);
}

/** The headline move across every brand, for the subject line. */
function subjectFor(brands: DigestBrandSection[]): string {
	const drops = brands.filter((b) => b.comparison.alerts.some((a) => a.kind === "visibility-drop"));
	if (drops.length > 0) {
		const worst = drops.reduce((a, b) =>
			(a.comparison.visibilityDelta ?? 0) <= (b.comparison.visibilityDelta ?? 0) ? a : b,
		);
		const pts = formatPoints(worst.comparison.visibilityDelta).slice(1);
		return tl(
			`⚠️ ${worst.brandName} : visibilité IA en baisse de ${pts} cette semaine`,
			`⚠️ ${worst.brandName}: AI visibility down ${pts} this week`,
		);
	}
	const accuracy = accuracySubject(brands);
	if (accuracy) return accuracy;
	const rises = brands.filter((b) => b.comparison.alerts.some((a) => a.kind === "visibility-rise"));
	if (rises.length > 0) {
		const best = rises[0];
		const pts = formatPoints(best.comparison.visibilityDelta).slice(1);
		return tl(
			`📈 ${best.brandName} : visibilité IA en hausse de ${pts} cette semaine`,
			`📈 ${best.brandName}: AI visibility up ${pts} this week`,
		);
	}
	if (brands.length === 1) {
		return tl(`Votre bilan IA de la semaine : ${brands[0].brandName}`, `Your weekly AI report: ${brands[0].brandName}`);
	}
	return tl(
		`Votre bilan IA de la semaine : ${brands.length} marques`,
		`Your weekly AI report: ${brands.length} brands`,
	);
}

function button(url: string, label: string, color = BRAND): string {
	return `<a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 18px;background:${color};color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;font-size:14px;">${escapeHtml(label)}</a>`;
}

function accuracyHtml(section: DigestBrandSection): string {
	const errors = section.accuracy?.newErrors ?? [];
	if (!section.accuracy || errors.length === 0) return "";
	const items = errors
		.slice(0, MAX_ERRORS_LISTED)
		.map((error) => `<li style="margin:0 0 6px;">${escapeHtml(describeAccuracyError(error))}</li>`)
		.join("");
	const more =
		errors.length > MAX_ERRORS_LISTED
			? `<p style="margin:4px 0 0;color:${MUTED};font-size:13px;">${escapeHtml(tl(`et ${errors.length - MAX_ERRORS_LISTED} autre(s)`, `and ${errors.length - MAX_ERRORS_LISTED} more`))}</p>`
			: "";
	return `
		<div style="margin:16px 0 0;padding:12px 14px;border-left:3px solid ${DOWN};background:#fef2f2;">
			<p style="margin:0 0 8px;font-size:14px;font-weight:700;color:${INK};">${escapeHtml(
				tl(`Nouvelles informations fausses sur ${section.brandName}`, `New wrong facts about ${section.brandName}`),
			)}</p>
			<ul style="margin:0;padding-left:18px;color:${INK};font-size:14px;">${items}</ul>${more}
			<p style="margin:8px 0 0;"><a href="${escapeHtml(section.accuracy.url)}" style="color:${BRAND};font-size:14px;">${escapeHtml(tl("Voir et corriger les erreurs", "See and fix the errors"))}</a></p>
		</div>`;
}

function brandSectionHtml(section: DigestBrandSection): string {
	const { comparison: c } = section;
	const name = escapeHtml(section.brandName);
	const delta = c.visibilityDelta;
	const alerts = c.alerts
		.map((alert) => `<li style="margin:0 0 6px;">${escapeHtml(describeAlert(alert, section.brandName))}</li>`)
		.join("");
	const models = c.modelDeltas
		.slice(0, 6)
		.map(
			(row) => `<tr>
				<td style="padding:6px 0;width:60%;color:${INK};">${escapeHtml(modelLabel(row.model))}</td>
				<td style="padding:6px 0;text-align:right;font-weight:600;color:${INK};">${formatPercent(row.current)}</td>
				<td style="padding:6px 0 6px 12px;text-align:right;color:${deltaColor(row.delta)};">${formatPoints(row.delta)}</td>
			</tr>`,
		)
		.join("");
	const leader = c.current.shareOfVoice.find((entry) => !entry.isBrand);
	const brandVoice = c.current.shareOfVoice.find((entry) => entry.isBrand);
	const gap = c.current.gaps[0];
	const position =
		c.current.averagePosition === null
			? ""
			: `<p style="margin:4px 0 0;color:${MUTED};font-size:13px;">${tl("Position moyenne", "Average position")} : ${formatNumber(c.current.averagePosition, 1)}</p>`;

	return `
	<div style="border:1px solid #e5e7eb;border-radius:10px;padding:20px;margin:0 0 20px;">
		<p style="margin:0;font-size:13px;color:${MUTED};text-transform:uppercase;letter-spacing:.04em;">${name}</p>
		<p style="margin:6px 0 0;font-size:36px;font-weight:800;color:${INK};line-height:1;">${formatPercent(c.current.visibility)}
			<span style="font-size:16px;font-weight:600;color:${deltaColor(delta)};">${formatPoints(delta)}</span></p>
		<p style="margin:4px 0 0;color:${MUTED};font-size:13px;">${tl(
			`des réponses IA citent ${name} (${formatNumber(c.current.runs)} réponses analysées sur 7 jours)`,
			`of AI answers mention ${name} (${formatNumber(c.current.runs)} answers analyzed over 7 days)`,
		)}</p>
		${position}
		${alerts ? `<ul style="margin:16px 0 0;padding-left:18px;color:${INK};font-size:14px;">${alerts}</ul>` : ""}
		${accuracyHtml(section)}
		${models ? `<table style="width:100%;margin:16px 0 0;border-collapse:collapse;font-size:14px;">${models}</table>` : ""}
		${
			leader && brandVoice
				? `<p style="margin:16px 0 0;font-size:14px;color:${INK};">${tl("Part de voix", "Share of voice")} : <strong>${formatPercent(brandVoice.share)}</strong> · ${tl("concurrent le plus cité", "most-mentioned competitor")} : <strong>${escapeHtml(leader.name)}</strong> (${formatPercent(leader.share)})</p>`
				: ""
		}
		${
			gap
				? `<p style="margin:12px 0 0;font-size:14px;color:${INK};">${tl("Opportunité", "Opportunity")} : ${tl(
						`${name} n’apparaît que dans ${formatPercent(gap.visibility)} des réponses à`,
						`${name} appears in only ${formatPercent(gap.visibility)} of answers to`,
					)} « ${escapeHtml(gap.value)} ».</p>`
				: ""
		}
		<p style="margin:18px 0 0;">${button(section.url, tl("Ouvrir le tableau de bord", "Open dashboard"))}
			&nbsp; <a href="${escapeHtml(section.opportunitiesUrl)}" style="color:${BRAND};font-size:14px;">${tl("Voir les opportunités", "See opportunities")}</a></p>
	</div>`;
}

function brandSectionText(section: DigestBrandSection): string {
	const { comparison: c } = section;
	const lines = [
		`${section.brandName} — ${formatPercent(c.current.visibility)} (${formatPoints(c.visibilityDelta)})`,
		...c.alerts.map((alert) => `• ${describeAlert(alert, section.brandName)}`),
		...(section.accuracy?.newErrors ?? [])
			.slice(0, MAX_ERRORS_LISTED)
			.map((error) => `• ${describeAccuracyError(error)}`),
		...c.modelDeltas
			.slice(0, 6)
			.map((row) => `  ${modelLabel(row.model)} : ${formatPercent(row.current)} (${formatPoints(row.delta)})`),
		section.url,
	];
	return lines.join("\n");
}

export function weeklyDigestEmail(input: WeeklyDigestInput): EmailContent {
	const greeting = input.userName.trim()
		? tl(`Bonjour ${input.userName.trim()},`, `Hi ${input.userName.trim()},`)
		: tl("Bonjour,", "Hi,");
	const intro = tl(
		"Voici comment les assistants IA (ChatGPT, Gemini, Perplexity…) ont parlé de vos marques ces 7 derniers jours, comparé à la semaine précédente.",
		"Here’s how AI assistants (ChatGPT, Gemini, Perplexity…) talked about your brands over the last 7 days, compared with the week before.",
	);
	const footer = tl(
		"Vous recevez ce bilan chaque lundi parce que vous suivez ces marques sur Mentazia.",
		"You get this report every Monday because you track these brands on Mentazia.",
	);
	const html = `
<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:560px;margin:0 auto;color:${INK};">
	<p style="font-size:18px;font-weight:800;color:${BRAND};margin:0 0 20px;">Mentazia</p>
	<p style="margin:0 0 8px;font-size:15px;">${escapeHtml(greeting)}</p>
	<p style="margin:0 0 24px;font-size:15px;color:${INK};">${escapeHtml(intro)}</p>
	${input.brands.map(brandSectionHtml).join("")}
	<p style="color:${MUTED};font-size:12px;margin:24px 0 0;">${escapeHtml(footer)}
		<a href="${escapeHtml(input.settingsUrl)}" style="color:${MUTED};">${tl("Préférences", "Preferences")}</a> ·
		<a href="${escapeHtml(input.unsubscribeUrl)}" style="color:${MUTED};">${tl("Se désabonner", "Unsubscribe")}</a></p>
	<p style="color:#9ca3af;font-size:12px;margin:8px 0 0;">Mentazia · Optimium Nexus, LLC</p>
</div>`.trim();

	const text = [
		greeting,
		"",
		intro,
		"",
		...input.brands.map(brandSectionText).flatMap((block) => [block, ""]),
		footer,
		`${tl("Se désabonner", "Unsubscribe")} : ${input.unsubscribeUrl}`,
	].join("\n");

	return {
		subject: subjectFor(input.brands),
		html,
		text,
		headers: {
			"List-Unsubscribe": `<${input.oneClickUnsubscribeUrl}>`,
			"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
		},
	};
}
