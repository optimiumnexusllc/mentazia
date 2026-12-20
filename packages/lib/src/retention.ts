/**
 * Bounded purges of tables that only grow, run by the daily maintenance job. Each delete takes at most
 * PURGE_BATCH rows per statement and PURGE_MAX_BATCHES statements per table and run, so a first pass over a
 * large backlog spreads over several nights instead of holding locks for minutes.
 *
 * Kept out on purpose: prompt_runs.raw_output (the append-only source every derived answer is replayed from),
 * alert_events (dedupe keys without a date would let an old alert fire again), and the business records
 * (geo service requests, Edge page revisions).
 */

import { and, inArray, lt, type SQL, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { db } from "./db/db";
import { rateLimit, session, usageEvents } from "./db/schema";
import { clientReportDeliveries } from "./db/schema-agency";
import { applyEvents } from "./db/schema-apply";
import { connectorEvents } from "./db/schema-cms";
import { demandApiCache } from "./db/schema-demand";
import { type WebhookDeliveryStatus, webhookDeliveries, webhookEvents } from "./db/schema-portfolio";
import { CACHE_MAX_AGE_DAYS } from "./demand/budget";

const DAY_MS = 86_400_000;
export const PURGE_BATCH = 5000;
export const PURGE_MAX_BATCHES = 20;

export interface RetentionPolicy {
	/** Finished organization webhook deliveries, and events with nothing left to deliver. */
	webhookDays: number;
	/** Metered AI calls (usage_events): a full year of month-over-month comparisons, plus a margin. */
	usageDays: number;
	/** Activity logs: connector, apply and client report delivery events. */
	logDays: number;
	/** Expired sessions are useless once past; a week leaves room to read a recent sign-out in the database. */
	sessionDays: number;
	/** better-auth's rate limit windows are a minute long. */
	rateLimitDays: number;
	/** Shared demand answers are paid again after CACHE_MAX_AGE_DAYS and never read past it. */
	demandCacheDays: number;
}

const WEBHOOK_DAYS = 90;
const USAGE_DAYS = 400;
const LOG_DAYS = 365;
const SESSION_DAYS = 7;
const WEBHOOK_FLOOR_DAYS = 30;
const USAGE_FLOOR_DAYS = 100;
const LOG_FLOOR_DAYS = 90;

export const DEFAULT_RETENTION: RetentionPolicy = {
	webhookDays: WEBHOOK_DAYS,
	usageDays: USAGE_DAYS,
	logDays: LOG_DAYS,
	sessionDays: SESSION_DAYS,
	rateLimitDays: 1,
	demandCacheDays: CACHE_MAX_AGE_DAYS,
};

/** Each setting has a floor, so a typo cannot purge what a screen still reads. */
const FLOORS: Pick<RetentionPolicy, "webhookDays" | "usageDays" | "logDays"> = {
	webhookDays: WEBHOOK_FLOOR_DAYS,
	usageDays: USAGE_FLOOR_DAYS,
	logDays: LOG_FLOOR_DAYS,
};

function days(raw: string | undefined, fallback: number, floor: number): number {
	const value = Number(raw);
	if (!raw || !Number.isFinite(value) || value <= 0) return fallback;
	return Math.max(floor, Math.floor(value));
}

export function retentionPolicy(env: Record<string, string | undefined> = process.env): RetentionPolicy {
	return {
		...DEFAULT_RETENTION,
		webhookDays: days(env.RETENTION_WEBHOOK_DAYS, DEFAULT_RETENTION.webhookDays, FLOORS.webhookDays),
		usageDays: days(env.RETENTION_USAGE_EVENTS_DAYS, DEFAULT_RETENTION.usageDays, FLOORS.usageDays),
		logDays: days(env.RETENTION_LOG_DAYS, DEFAULT_RETENTION.logDays, FLOORS.logDays),
	};
}

export type PurgeCounts = Record<
	"webhookDeliveries" | "webhookEvents" | "usageEvents" | "sessions" | "rateLimits" | "logs" | "demandCache",
	number
>;

/** Deletes the rows matching `condition`, batch after batch, up to the per-run bound. */
async function deleteInBatches(table: PgTable, id: PgColumn, condition: SQL): Promise<number> {
	const step = async (batch: number, total: number): Promise<number> => {
		if (batch >= PURGE_MAX_BATCHES) return total;
		const result = await db.execute(
			sql`delete from ${table} where ${id} in (select ${id} from ${table} where ${condition} limit ${PURGE_BATCH})`,
		);
		const deleted = result.rowCount ?? 0;
		return deleted < PURGE_BATCH ? total + deleted : step(batch + 1, total + deleted);
	};
	return step(0, 0);
}

const FINISHED_DELIVERIES: WebhookDeliveryStatus[] = ["succeeded", "failed", "test"];

async function purgeWebhooks(cutoff: Date): Promise<Pick<PurgeCounts, "webhookDeliveries" | "webhookEvents">> {
	const deliveries = await deleteInBatches(
		webhookDeliveries,
		webhookDeliveries.id,
		and(inArray(webhookDeliveries.status, FINISHED_DELIVERIES), lt(webhookDeliveries.createdAt, cutoff)) as SQL,
	);
	// Deleting an event cascades to its deliveries: one still being retried keeps its event.
	const events = await deleteInBatches(
		webhookEvents,
		webhookEvents.id,
		sql`${webhookEvents.createdAt} < ${cutoff} and not exists (select 1 from ${webhookDeliveries} where ${webhookDeliveries.eventId} = ${webhookEvents.id} and ${webhookDeliveries.status} = 'pending')`,
	);
	return { webhookDeliveries: deliveries, webhookEvents: events };
}

async function purgeLogs(cutoff: Date): Promise<number> {
	const logs: [PgTable, PgColumn, PgColumn][] = [
		[connectorEvents, connectorEvents.id, connectorEvents.createdAt],
		[applyEvents, applyEvents.id, applyEvents.createdAt],
		[clientReportDeliveries, clientReportDeliveries.id, clientReportDeliveries.createdAt],
	];
	return logs.reduce<Promise<number>>(
		async (previous, [table, id, createdAt]) =>
			(await previous) + (await deleteInBatches(table, id, lt(createdAt, cutoff) as SQL)),
		Promise.resolve(0),
	);
}

export async function purgeExpiredData(
	now = new Date(),
	policy: RetentionPolicy = retentionPolicy(),
): Promise<PurgeCounts> {
	const before = (count: number) => new Date(now.getTime() - count * DAY_MS);
	const webhooks = await purgeWebhooks(before(policy.webhookDays));
	const usage = await deleteInBatches(usageEvents, usageEvents.id, lt(usageEvents.createdAt, before(policy.usageDays)));
	const sessions = await deleteInBatches(session, session.id, lt(session.expiresAt, before(policy.sessionDays)));
	const rateLimits = await deleteInBatches(
		rateLimit,
		rateLimit.id,
		lt(rateLimit.lastRequest, now.getTime() - policy.rateLimitDays * DAY_MS),
	);
	const logs = await purgeLogs(before(policy.logDays));
	const demandCache = await deleteInBatches(
		demandApiCache,
		demandApiCache.key,
		lt(demandApiCache.fetchedAt, before(policy.demandCacheDays)),
	);
	return { ...webhooks, usageEvents: usage, sessions, rateLimits, logs, demandCache };
}
