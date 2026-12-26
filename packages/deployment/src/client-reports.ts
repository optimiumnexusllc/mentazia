/**
 * Scheduled client reports: each due schedule gets its PDF built once, then one
 * e-mail per recipient (each with its own unsubscribe link), and every attempt
 * is written to the brand's sending history.
 */

import { randomUUID } from "node:crypto";
import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import type { Locale } from "@workspace/i18n";
import { runWithLocale } from "@workspace/i18n/server";
import {
	claimDueSchedules,
	markScheduleSent,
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
import type { ClientReportSchedule } from "@workspace/lib/db/schema-agency";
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
	/** Reports an unexpected failure (the worker sends it to Sentry). */
	onError?: (error: unknown) => void;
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

const REFERENCE_CHARS = 8;

/**
 * The agency reads the sending history, so a failure is written there as a reference only: the error itself (an SQL
 * query, a provider's answer) goes to the logs and to Sentry.
 */
function failureForHistory(brandId: string, error: unknown, onError?: (error: unknown) => void): string {
	const reference = randomUUID().slice(0, REFERENCE_CHARS);
	console.error(`[client-reports] brand ${brandId} failed (reference ${reference}):`, error);
	onError?.(error);
	return `Échec de génération ou d’envoi (référence ${reference})`;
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
			const message = failureForHistory(brandId, error, input.onError);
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

/** One history line per recipient, so the agency sees a scheduled report that did not go out. */
async function recordScheduleOutcome(
	schedule: ClientReportSchedule,
	status: "failed" | "skipped",
	error: string,
	now: Date,
): Promise<void> {
	const periodDays = reportPeriodDays(schedule.frequency as ReportFrequency);
	await Promise.all(
		schedule.recipients.map((recipient) =>
			recordDelivery({
				brandId: schedule.brandId,
				kind: "scheduled",
				recipient: recipient.trim().toLowerCase(),
				status,
				error,
				periodDays,
				at: now,
			}),
		),
	);
}

async function runSchedule(
	schedule: ClientReportSchedule,
	deps: ClientReportDeps,
	now: Date,
): Promise<ClientReportSendResult> {
	const none = { sent: 0, failed: 0, skipped: 0 };
	if (schedule.recipients.length === 0) return none;
	if (!(await brandEnabled(schedule.brandId))) {
		await recordScheduleOutcome(schedule, "skipped", "Marque désactivée", now);
		return { ...none, skipped: schedule.recipients.length };
	}
	try {
		const sent = await sendClientReport(schedule.brandId, {
			...deps,
			now,
			kind: "scheduled",
			recipients: schedule.recipients,
			frequency: schedule.frequency as ReportFrequency,
			locale: schedule.locale === "en" ? "en" : "fr",
		});
		if (sent.sent > 0) await markScheduleSent(schedule.brandId, now);
		return sent;
	} catch (error) {
		// The schedule already moved to its next date: the failure stays in the history and reaches Sentry.
		if (error instanceof ClientReportNotAllowedError) {
			await recordScheduleOutcome(schedule, "skipped", "L’offre n’inclut plus les rapports automatiques", now);
			return { ...none, skipped: schedule.recipients.length };
		}
		const message = failureForHistory(schedule.brandId, error, deps.onError);
		await recordScheduleOutcome(schedule, "failed", message, now).catch((recordError: unknown) => {
			console.error(`[client-reports] brand ${schedule.brandId}: history not written:`, recordError);
		});
		return { ...none, failed: schedule.recipients.length };
	}
}

/** As many schedules as one round sent when it claimed them all at once. */
const MAX_SCHEDULES_PER_ROUND = 200;

/**
 * Claims one schedule at a time, so a worker stopped mid-round loses only the report in flight;
 * the schedules it hadn't reached are still due and go out on the next hourly round.
 */
export async function runDueClientReports(deps: ClientReportDeps = {}): Promise<ClientReportsRunResult> {
	const now = deps.now ?? new Date();
	const result = { schedules: 0, sent: 0, failed: 0, skipped: 0 };
	while (result.schedules < MAX_SCHEDULES_PER_ROUND) {
		const [schedule] = await claimDueSchedules(now, 1);
		if (!schedule) break;
		const outcome = await runSchedule(schedule, deps, now);
		result.schedules += 1;
		result.sent += outcome.sent;
		result.failed += outcome.failed;
		result.skipped += outcome.skipped;
	}
	return result;
}
