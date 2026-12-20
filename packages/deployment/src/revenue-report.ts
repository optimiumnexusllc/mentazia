/**
 * The monthly "What AI brings in" e-mail: a few lines and the one-page PDF, to the recipients the brand chose on
 * its AI revenue page. Sent once per month and brand, early in the month, for the month before. Every name is
 * user data and is escaped. Each e-mail carries the same unsubscribe link as the client report.
 */

import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import { type Locale, tl } from "@workspace/i18n";
import { runWithLocale } from "@workspace/i18n/server";
import { signReportUnsubscribe, unsubscribedRecipients } from "@workspace/lib/agency";
import { reportBranding } from "@workspace/lib/client-report/branding";
import { loadReportBrand } from "@workspace/lib/client-report/build";
import { dueRevenueReports } from "@workspace/lib/revenue/nightly";
import { buildRevenueReport } from "@workspace/lib/revenue/report";
import { formatChange, formatMoney, formatMoneyTotal } from "@workspace/lib/revenue/report-section";
import { revenueSettingsFor, updateRevenueSettings } from "@workspace/lib/revenue/store";
import type { RevenueView } from "@workspace/lib/revenue/view";
import { sendEmail } from "./email";
import { type EmailContent, escapeHtml } from "./email-templates";

export const REVENUE_REPORTS_QUEUE = "revenue-reports";
/** Hourly on the first three days of the month: a report that failed is retried within the hour. */
export const REVENUE_REPORTS_CRON = "29 * 1-3 * *";

const INK = "#111827";
const MUTED = "#6b7280";
const DEFAULT_COLOR = "#4338ca";
const HEX_COLOR_LENGTH = 7;

function lines(view: RevenueView, locale: Locale): string[] {
	const { lastClick } = view.current;
	const out = [
		tl(
			`CA venu des assistants IA : ${formatMoneyTotal(locale, lastClick.revenue, view.currency)} (${lastClick.orders} commande(s))`,
			`Revenue from AI assistants: ${formatMoneyTotal(locale, lastClick.revenue, view.currency)} (${lastClick.orders} order(s))`,
		),
	];
	const best = view.funnel[0];
	if (best && best.orders > 0) {
		out.push(tl(`Premier assistant : ${best.assistant}`, `Top assistant: ${best.assistant}`));
	}
	if (view.roi.current) {
		const roi = formatChange(locale, view.roi.current.roi);
		out.push(
			tl(
				`ROI : ${roi} pour ${formatMoney(locale, view.roi.current.cost, view.currency)} investis`,
				`ROI: ${roi} on ${formatMoney(locale, view.roi.current.cost, view.currency)} spent`,
			),
		);
	}
	return out;
}

export interface RevenueEmailInput {
	brandName: string;
	month: string;
	view: RevenueView;
	locale: Locale;
	agencyName: string;
	color: string;
	poweredBy: boolean;
	unsubscribeUrl: string;
	oneClickUnsubscribeUrl: string;
	attachment: { filename: string; bytes: Uint8Array };
}

export function revenueReportEmail(input: RevenueEmailInput): EmailContent {
	const color = input.color.startsWith("#") && input.color.length === HEX_COLOR_LENGTH ? input.color : DEFAULT_COLOR;
	const author = input.agencyName.trim() || "Mentazia";
	const subject = tl(
		`${input.brandName} : ce que l’IA a rapporté en ${input.month}`,
		`${input.brandName}: what AI brought in for ${input.month}`,
	);
	const intro = tl(
		`Voici les ventes venues des assistants IA (ChatGPT, Gemini, Perplexity…) pour ${input.brandName} en ${input.month}. Le détail tient sur une page, en pièce jointe (PDF).`,
		`Here are the sales that came from AI assistants (ChatGPT, Gemini, Perplexity…) for ${input.brandName} in ${input.month}. The details fit on one page, attached (PDF).`,
	);
	const summary = lines(input.view, input.locale);
	const stop = tl("Ne plus recevoir ce rapport", "Stop receiving this report");
	const html = `
<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:560px;margin:0 auto;color:${INK};">
	<p style="font-size:18px;font-weight:800;color:${color};margin:0 0 20px;">${escapeHtml(author)}</p>
	<p style="margin:0 0 20px;font-size:15px;">${escapeHtml(intro)}</p>
	<ul style="margin:0 0 20px;padding-left:18px;font-size:15px;">${summary.map((line) => `<li style="margin:0 0 6px;">${escapeHtml(line)}</li>`).join("")}</ul>
	<p style="color:${MUTED};font-size:12px;margin:24px 0 0;"><a href="${escapeHtml(input.unsubscribeUrl)}" style="color:${MUTED};">${escapeHtml(stop)}</a></p>
	${input.poweredBy ? `<p style="color:#9ca3af;font-size:12px;margin:8px 0 0;">${escapeHtml(tl("Mesuré avec Mentazia", "Measured with Mentazia"))}</p>` : ""}
</div>`.trim();
	return {
		subject,
		html,
		text: [intro, "", ...summary.map((line) => `• ${line}`), "", `${stop} : ${input.unsubscribeUrl}`].join("\n"),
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
		...(input.agencyName.trim() && { fromName: input.agencyName.trim() }),
	};
}

function withoutTrailingSlashes(url: string): string {
	return url.endsWith("/") ? withoutTrailingSlashes(url.slice(0, -1)) : url;
}

export interface RevenueReportDeps {
	now?: Date;
	send?: (to: string, content: EmailContent) => Promise<void>;
	appUrl?: string;
	/** Reports an unexpected failure (the worker sends it to Sentry). */
	onError?: (error: unknown) => void;
}

export interface RevenueReportResult {
	sent: number;
	failed: number;
	skipped: number;
}

/** Sends one brand's report to its recipients; `test` sends to the given addresses whatever their choice. */
export async function sendRevenueReport(
	brandId: string,
	deps: RevenueReportDeps & { test?: string[] } = {},
): Promise<RevenueReportResult & { month: string }> {
	const now = deps.now ?? new Date();
	const send = deps.send ?? sendEmail;
	const base = withoutTrailingSlashes(deps.appUrl ?? getEnv("APP_URL", DEFAULT_APP_URL));
	const settings = await revenueSettingsFor(brandId);
	const locale: Locale = settings.reportLocale === "en" ? "en" : "fr";
	const brand = await loadReportBrand(brandId);
	const [pdf, branding, optedOut] = await Promise.all([
		buildRevenueReport(brandId, { locale, now }),
		reportBranding(brand.organizationId),
		unsubscribedRecipients(brandId),
	]);
	const recipients = deps.test ?? settings.reportRecipients;
	const sendOne = async (recipient: string): Promise<keyof RevenueReportResult> => {
		const email = recipient.trim().toLowerCase();
		if (!deps.test && optedOut.has(email)) return "skipped";
		const token = encodeURIComponent(signReportUnsubscribe(brandId, email));
		const content = runWithLocale(locale, () =>
			revenueReportEmail({
				brandName: brand.name,
				month: pdf.month,
				view: pdf.view,
				locale,
				agencyName: branding.agencyName,
				color: branding.color,
				poweredBy: branding.poweredBy,
				unsubscribeUrl: `${base}/unsubscribe?token=${token}`,
				oneClickUnsubscribeUrl: `${base}/api/unsubscribe?token=${token}`,
				attachment: pdf,
			}),
		);
		try {
			await send(email, content);
			return "sent";
		} catch (error) {
			console.error(`[revenue-reports] brand ${brandId} failed for one recipient:`, error);
			return "failed";
		}
	};
	const outcomes = await recipients.reduce<Promise<(keyof RevenueReportResult)[]>>(
		async (done, recipient) => [...(await done), await sendOne(recipient)],
		Promise.resolve([]),
	);
	const count = (kind: keyof RevenueReportResult) => outcomes.filter((outcome) => outcome === kind).length;
	return { sent: count("sent"), failed: count("failed"), skipped: count("skipped"), month: pdf.month };
}

export async function runDueRevenueReports(
	deps: RevenueReportDeps = {},
): Promise<RevenueReportResult & { brands: number }> {
	const now = deps.now ?? new Date();
	const due = await dueRevenueReports(now);
	const results = await due.reduce<Promise<RevenueReportResult[]>>(async (done, item) => {
		const list = await done;
		try {
			const result = await sendRevenueReport(item.brandId, { ...deps, now });
			// Marked as sent once one recipient got it, or none failed: a bad address is not retried forever.
			if (result.failed === 0 || result.sent > 0) {
				await updateRevenueSettings(item.brandId, { reportLastMonth: item.month });
			}
			return [...list, result];
		} catch (error) {
			// Not marked as sent, so the next run tries this month again.
			console.error(`[revenue-reports] brand ${item.brandId} failed:`, error);
			deps.onError?.(error);
			return [...list, { sent: 0, failed: 1, skipped: 0 }];
		}
	}, Promise.resolve([]));
	const total = (key: keyof RevenueReportResult) => results.reduce((sum, result) => sum + result[key], 0);
	return { sent: total("sent"), failed: total("failed"), skipped: total("skipped"), brands: due.length };
}
