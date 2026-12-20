/** Scheduled client reports: the per-brand schedule, who opted out, and what was sent. */

import { and, desc, eq, lte } from "drizzle-orm";
import { db } from "../db/db";
import { brands } from "../db/schema";
import {
	type ClientReportSchedule,
	clientReportDeliveries,
	clientReportSchedules,
	clientReportUnsubscribes,
} from "../db/schema-agency";
import { createAccessLink, latestSealedLinkId, openSealedLink } from "./links";
import { nextSendAt, type ReportFrequency } from "./schedule";

export const MAX_REPORT_RECIPIENTS = 10;

export type ReportLocale = "fr" | "en";

export interface ReportScheduleInput {
	enabled: boolean;
	frequency: ReportFrequency;
	locale: ReportLocale;
	recipients: string[];
}

export interface ReportScheduleSettings extends ReportScheduleInput {
	nextSendAt: string | null;
	lastSentAt: string | null;
	unsubscribed: string[];
}

export function normalizeRecipients(recipients: readonly string[]): string[] {
	const seen = new Set<string>();
	for (const raw of recipients) {
		const email = raw.trim().toLowerCase();
		if (email) seen.add(email);
	}
	return [...seen].slice(0, MAX_REPORT_RECIPIENTS);
}

async function scheduleRow(brandId: string): Promise<ClientReportSchedule | undefined> {
	const [row] = await db
		.select()
		.from(clientReportSchedules)
		.where(eq(clientReportSchedules.brandId, brandId))
		.limit(1);
	return row;
}

export async function unsubscribedRecipients(brandId: string): Promise<Set<string>> {
	const rows = await db
		.select({ email: clientReportUnsubscribes.email })
		.from(clientReportUnsubscribes)
		.where(eq(clientReportUnsubscribes.brandId, brandId));
	return new Set(rows.map((row) => row.email));
}

export async function readReportSchedule(brandId: string): Promise<ReportScheduleSettings> {
	const [row, unsubscribed] = await Promise.all([scheduleRow(brandId), unsubscribedRecipients(brandId)]);
	return {
		enabled: row?.enabled ?? false,
		frequency: (row?.frequency as ReportFrequency | undefined) ?? "monthly",
		locale: row?.locale === "en" ? "en" : "fr",
		recipients: row?.recipients ?? [],
		nextSendAt: row?.enabled ? row.nextSendAt.toISOString() : null,
		lastSentAt: row?.lastSentAt?.toISOString() ?? null,
		unsubscribed: (row?.recipients ?? []).filter((email) => unsubscribed.has(email)),
	};
}

export async function saveReportSchedule(
	brandId: string,
	input: ReportScheduleInput,
	now = new Date(),
): Promise<ReportScheduleSettings> {
	const existing = await scheduleRow(brandId);
	const recipients = normalizeRecipients(input.recipients);
	// A schedule keeps its date unless its rhythm changed or it was off.
	const keepDate = existing?.enabled && existing.frequency === input.frequency && existing.nextSendAt > now;
	const values = {
		enabled: input.enabled,
		frequency: input.frequency,
		locale: input.locale,
		recipients,
		nextSendAt: keepDate ? existing.nextSendAt : nextSendAt(input.frequency, now),
	};
	await db
		.insert(clientReportSchedules)
		.values({ brandId, ...values })
		.onConflictDoUpdate({ target: clientReportSchedules.brandId, set: values });
	// An opt-out stands even if the sender adds the address back: only the recipient can lift it.
	return readReportSchedule(brandId);
}

export async function unsubscribeRecipient(brandId: string, email: string): Promise<boolean> {
	const [brand] = await db.select({ id: brands.id }).from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!brand) return false;
	await db
		.insert(clientReportUnsubscribes)
		.values({ brandId, email: email.trim().toLowerCase() })
		.onConflictDoNothing();
	return true;
}

/** Only for the recipient, through the signed link in their e-mail. */
export async function resubscribeRecipient(brandId: string, email: string): Promise<void> {
	await db
		.delete(clientReportUnsubscribes)
		.where(
			and(
				eq(clientReportUnsubscribes.brandId, brandId),
				eq(clientReportUnsubscribes.email, email.trim().toLowerCase()),
			),
		);
}

export interface DeliveryEntry {
	id: string;
	kind: "scheduled" | "test";
	recipient: string;
	status: "sent" | "failed" | "skipped";
	error: string | null;
	periodDays: number;
	createdAt: string;
}

export async function recordDelivery(entry: {
	brandId: string;
	kind: "scheduled" | "test";
	recipient: string;
	status: "sent" | "failed" | "skipped";
	error?: string | null;
	periodDays: number;
	at?: Date;
}): Promise<void> {
	await db.insert(clientReportDeliveries).values({
		brandId: entry.brandId,
		kind: entry.kind,
		recipient: entry.recipient,
		status: entry.status,
		error: entry.error ? entry.error.slice(0, 500) : null,
		periodDays: entry.periodDays,
		...(entry.at && { createdAt: entry.at }),
	});
}

export async function listDeliveries(brandId: string, limit = 30): Promise<DeliveryEntry[]> {
	const rows = await db
		.select()
		.from(clientReportDeliveries)
		.where(eq(clientReportDeliveries.brandId, brandId))
		.orderBy(desc(clientReportDeliveries.createdAt))
		.limit(limit);
	return rows.map((row) => ({
		id: row.id,
		kind: row.kind === "test" ? "test" : "scheduled",
		recipient: row.recipient,
		status: row.status as DeliveryEntry["status"],
		error: row.error,
		periodDays: row.periodDays,
		createdAt: row.createdAt.toISOString(),
	}));
}

/**
 * The schedules due at `now`, each moved to its next date first. The move is
 * conditional on the date read, so two workers (or a retried job) never both
 * claim the same send. A report that then fails waits for that next date, with
 * its failure in the delivery history; `lastSentAt` moves only when one goes out.
 */
export async function claimDueSchedules(now = new Date(), limit = 200): Promise<ClientReportSchedule[]> {
	const due = await db
		.select()
		.from(clientReportSchedules)
		.where(and(eq(clientReportSchedules.enabled, true), lte(clientReportSchedules.nextSendAt, now)))
		.limit(limit);
	const claimed: ClientReportSchedule[] = [];
	for (const row of due) {
		const updated = await db
			.update(clientReportSchedules)
			.set({ nextSendAt: nextSendAt(row.frequency as ReportFrequency, now) })
			.where(and(eq(clientReportSchedules.brandId, row.brandId), eq(clientReportSchedules.nextSendAt, row.nextSendAt)))
			.returning({ brandId: clientReportSchedules.brandId });
		if (updated.length > 0) claimed.push(row);
	}
	return claimed;
}

export async function markScheduleSent(brandId: string, at: Date): Promise<void> {
	await db.update(clientReportSchedules).set({ lastSentAt: at }).where(eq(clientReportSchedules.brandId, brandId));
}

const REPORT_LINK_LABEL = "Rapport automatique";

/** The dashboard token report e-mails carry: the schedule's own link, made again if it was revoked or lost. */
export async function reportShareToken(brandId: string, now = new Date()): Promise<string> {
	const row = await scheduleRow(brandId);
	for (const linkId of [row?.shareLinkId ?? null, await latestSealedLinkId(brandId, now)]) {
		const token = linkId ? await openSealedLink(brandId, linkId, now) : null;
		if (!token || !linkId) continue;
		if (row && row.shareLinkId !== linkId) await attachShareLink(brandId, linkId);
		return token;
	}
	const { link, token } = await createAccessLink(
		{ brandId, kind: "dashboard", label: REPORT_LINK_LABEL, expiresAt: null, sealed: true },
		now,
	);
	if (row) await attachShareLink(brandId, link.id);
	return token;
}

async function attachShareLink(brandId: string, linkId: string): Promise<void> {
	await db.update(clientReportSchedules).set({ shareLinkId: linkId }).where(eq(clientReportSchedules.brandId, brandId));
}
