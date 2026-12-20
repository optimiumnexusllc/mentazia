/**
 * Bounded purges of tables that only grow, run by the daily maintenance job. Each delete takes at most
 * PURGE_BATCH rows per statement and PURGE_MAX_BATCHES statements per table and run, so a first pass over a
 * large backlog spreads over several nights instead of holding locks for minutes.
 *
 * Kept out on purpose: prompt_runs.raw_output (the append-only source every derived answer is replayed from),
 * alert_events (dedupe keys without a date would let an old alert fire again), and the business records
 * (geo service requests, Edge page revisions).
 */

import { and, inArray, lt, notExists, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { CACHE_MAX_AGE_DAYS } from "./demand/budget";
import { db } from "./db/db";
import { rateLimit, session, usageEvents } from "./db/schema";
import { clientReportDeliveries } from "./db/schema-agency";
import { applyEvents } from "./db/schema-apply";
import { connectorEvents } from "./db/schema-cms";
import { demandApiCache } from "./db/schema-demand";
import { webhookDeliveries, webhookEvents } from "./db/schema-portfolio";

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

/** Deletes rows whose `idColumn` the subquery returns, batch after batch, up to the per-run bound. */
async function deleteInBatches(
	table: PgTable,
	idColumn: PgColumn,
	pick: (limit: number) => ReturnType<typeof db.select>,
): Promise<number> {
	const step = async (batch: number, total: number): Promise<number> => {
		if (batch >= PURGE_MAX_BATCHES) return total;
		const deleted = await db
			.delete(table)
			.where(inArray(idColumn, pick(PURGE_BATCH)))
			.returning({ id: idColumn });
		const sum = total + deleted.length;
		return deleted.length < PURGE_BATCH ? sum : step(batch + 1, sum);
	};
	return step(0, 0);
}

function olderThan(column: PgColumn, cutoff: Date) {
	return lt(column, cutoff);
}

async function purgeWebhooks(cutoff: Date): Promise<Pick<PurgeCounts, "webhookDeliveries" | "webhookEvents">> {
	const finished = ["succeeded", "failed", "test"];
	const webhookDeliveriesCount = await deleteInBatches(webhookDeliveries, webhookDeliveries.id, (limit) =>
		db
			.select({ id: webhookDeliveries.id })
			.from(webhookDeliveries)
			.where(and(inArray(webhookDeliveries.status, finished), olderThan(webhookDeliveries.createdAt, cutoff)))
			.limit(limit),
	);
	// Deleting an event cascades to its deliveries: one still being retried keeps its event.
	const pending = db
		.select({ one: sql`1` })
		.from(webhookDeliveries)
		.where(and(sql`${webhookDeliveries.eventId} = ${webhookEvents.id}`, sql`${webhookDeliveries.status} = 'pending'`));
	const webhookEventsCount = await deleteInBatches(webhookEvents, webhookEvents.id, (limit) =>
		db
			.select({ id: webhookEvents.id })
			.from(webhookEvents)
			.where(and(olderThan(webhookEvents.createdAt, cutoff), notExists(pending)))
			.limit(limit),
	);
	return { webhookDeliveries: webhookDeliveriesCount, webhookEvents: webhookEventsCount };
}

async function purgeLogs(cutoff: Date): Promise<number> {
	const tables = [
		[connectorEvents, connectorEvents.id, connectorEvents.createdAt],
		[applyEvents, applyEvents.id, applyEvents.createdAt],
		[clientReportDeliveries, clientReportDeliveries.id, clientReportDeliveries.createdAt],
	] as const;
	return tables.reduce<Promise<number>>(async (previous, [table, id, createdAt]) => {
		const total = await previous;
		const deleted = await deleteInBatches(table, id, (limit) =>
			db.select({ id }).from(table).where(olderThan(createdAt, cutoff)).limit(limit),
		);
		return total + deleted;
	}, Promise.resolve(0));
}

export async function purgeExpiredData(
	now = new Date(),
	policy: RetentionPolicy = retentionPolicy(),
): Promise<PurgeCounts> {
	const before = (count: number) => new Date(now.getTime() - count * DAY_MS);
	const webhooks = await purgeWebhooks(before(policy.webhookDays));
	const usage = await deleteInBatches(usageEvents, usageEvents.id, (limit) =>
		db.select({ id: usageEvents.id }).from(usageEvents).where(olderThan(usageEvents.createdAt, before(policy.usageDays))).limit(limit),
	);
	const sessions = await deleteInBatches(session, session.id, (limit) =>
		db.select({ id: session.id }).from(session).where(olderThan(session.expiresAt, before(policy.sessionDays))).limit(limit),
	);
	const rateLimitCutoffMs = now.getTime() - policy.rateLimitDays * DAY_MS;
	const rateLimits = await deleteInBatches(rateLimit, rateLimit.id, (limit) =>
		db.select({ id: rateLimit.id }).from(rateLimit).where(lt(rateLimit.lastRequest, rateLimitCutoffMs)).limit(limit),
	);
	const logs = await purgeLogs(before(policy.logDays));
	const demandCache = await deleteInBatches(demandApiCache, demandApiCache.key, (limit) =>
		db
			.select({ key: demandApiCache.key })
			.from(demandApiCache)
			.where(olderThan(demandApiCache.fetchedAt, before(policy.demandCacheDays)))
			.limit(limit),
	);
	return { ...webhooks, usageEvents: usage, sessions, rateLimits, logs, demandCache };
}
