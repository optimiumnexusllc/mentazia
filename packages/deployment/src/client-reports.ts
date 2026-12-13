/**
 * Scheduled client reports: each due schedule gets its PDF built once, then one
 * e-mail per recipient (each with its own unsubscribe link), and every attempt
 * is written to the brand's sending history.
 */

import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import type { Locale } from "@workspace/i18n";
import { runWithLocale } from "@workspace/i18n/server";
import {
	claimDueSchedules,
	type ReportFrequency,
	recordDelivery,
	reportPeriodDays,
	reportShareToken,
	signReportUnsubscribe,
	unsubscribedRecipients,
} from "@workspace/lib/agency";
import { reportBranding, whiteLabelAllowed } from "@workspace/lib/client-report/branding";
import {
	brandComparison,
	buildClientReport,
	loadReportBrand,
	type ReportPeriod,
} from "@workspace/lib/client-report/build";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import { eq } from "drizzle-orm";
import { clientReportEmail } from "./client-report-email";
import { sendEmail } from "./email";
import type { EmailContent } from "./email-templates";

export const CLIENT_REPORTS_QUEUE = "client-reports";
/** Hourly, a few minutes after the 07:10 UTC send time, so a report goes out within the hour it is due. */
export const CLIENT_REPORTS_CRON = "17 * * * *";

export type ReportBuilder = (
	brandId: string,
	options: { days: ReportPeriod; locale: Locale; now: Date },
) => Promise<{ bytes: Uint8Array; filename: string }>;

export interface ClientReportDeps {
	now?: Date;
	send?: (to: string, content: EmailContent) => Promise<void>;
	build?: ReportBuilder;
	appUrl?: string;
}

export interface ClientReportSendResult {
	sent: number;
	failed: number;
	skipped: number;
}

export class ClientReportNotAllowedError extends Error {}

export interface SendClientReportInput extends ClientReportDeps {
	kind: "scheduled" | "test";
	recipients: string[];
	frequency: ReportFrequency;
	locale: Locale;
}

function appBase(appUrl?: string): string {
	return (appUrl ?? getEnv("APP_URL", DEFAULT_APP_URL)).replace(/\/+$/, "");
}

async function dashboardUrl(brandId: string, base: string, now: Date): Promise<string | null> {
	try {
		return `${base}/partage/${encodeURIComponent(await reportShareToken(brandId, now))}`;
	} catch (error) {
		console.error(`[client-reports] no dashboard link for brand ${brandId}:`, error);
		return null;
	}
}

export async function sendClientReport(brandId: string, input: SendClientReportInput): Promise<ClientReportSendResult> {
	const now = input.now ?? new Date();
	const send = input.send ?? sendEmail;
	const build = input.build ?? buildClientReport;
	const base = appBase(input.appUrl);
	const result: ClientReportSendResult = { sent: 0, failed: 0, skipped: 0 };

	const brand = await loadReportBrand(brandId);
	if (!(await whiteLabelAllowed(brand.organizationId)))
		throw new ClientReportNotAllowedError("Plan does not include reports");

	const days = reportPeriodDays(input.frequency);
	const [{ comparison }, pdf, branding, shareUrl, optedOut] = await Promise.all([
		brandComparison(brand, days, now),
		build(brandId, { days, locale: input.locale, now }),
		reportBranding(brand.organizationId),
		dashboardUrl(brandId, base, now),
		unsubscribedRecipients(brandId),
	]);

	for (const recipient of input.recipients) {
		const email = recipient.trim().toLowerCase();
		if (input.kind === "scheduled" && optedOut.has(email)) {
			result.skipped += 1;
			await recordDelivery({
				brandId,
				kind: input.kind,
				recipient: email,
				status: "skipped",
				periodDays: days,
				at: now,
			});
			continue;
		}
		const token = encodeURIComponent(signReportUnsubscribe(brandId, email));
		const content = runWithLocale(input.locale, () =>
			clientReportEmail({
				brandName: brand.name,
				days,
				comparison,
				agencyName: branding.agencyName,
				color: branding.color,
				contactEmail: branding.contactEmail,
				poweredBy: branding.poweredBy,
				dashboardUrl: shareUrl,
				unsubscribeUrl: `${base}/unsubscribe?token=${token}`,
				oneClickUnsubscribeUrl: `${base}/api/unsubscribe?token=${token}`,
				attachment: pdf,
				test: input.kind === "test",
			}),
		);
		try {
			await send(email, content);
			result.sent += 1;
			await recordDelivery({ brandId, kind: input.kind, recipient: email, status: "sent", periodDays: days, at: now });
		} catch (error) {
			result.failed += 1;
			const message = error instanceof Error ? error.message : String(error);
			await recordDelivery({
				brandId,
				kind: input.kind,
				recipient: email,
				status: "failed",
				error: message,
				periodDays: days,
				at: now,
			});
		}
	}
	return result;
}

export interface ClientReportsRunResult extends ClientReportSendResult {
	schedules: number;
}

async function brandEnabled(brandId: string): Promise<boolean> {
	const [row] = await db.select({ enabled: brands.enabled }).from(brands).where(eq(brands.id, brandId)).limit(1);
	return row?.enabled === true;
}

export async function runDueClientReports(deps: ClientReportDeps = {}): Promise<ClientReportsRunResult> {
	const now = deps.now ?? new Date();
	const result: ClientReportsRunResult = { schedules: 0, sent: 0, failed: 0, skipped: 0 };
	for (const schedule of await claimDueSchedules(now)) {
		result.schedules += 1;
		if (schedule.recipients.length === 0 || !(await brandEnabled(schedule.brandId))) continue;
		try {
			const sent = await sendClientReport(schedule.brandId, {
				...deps,
				now,
				kind: "scheduled",
				recipients: schedule.recipients,
				frequency: schedule.frequency as ReportFrequency,
				locale: schedule.locale === "en" ? "en" : "fr",
			});
			result.sent += sent.sent;
			result.failed += sent.failed;
			result.skipped += sent.skipped;
		} catch (error) {
			// A plan that lost the feature, or a report that failed to build: the schedule waits for its next date.
			result.failed += schedule.recipients.length;
			console.error(`[client-reports] brand ${schedule.brandId} failed:`, error);
		}
	}
	return result;
}
