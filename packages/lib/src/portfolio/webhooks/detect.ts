/**
 * Finds what happened since the last scan, for organizations with a webhook:
 * new alerts, sent reports and applied kit assets are read past a cursor;
 * visibility drops and prompts won or lost are measured once a day. Each event
 * has a dedupe key, so a rescan or a retried job never announces it twice.
 */

import { and, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { db } from "../../db/db";
import { brands, prompts, rollupPromptRuns } from "../../db/schema";
import { clientReportDeliveries } from "../../db/schema-agency";
import { aiBotAlerts } from "../../db/schema-ai-bots";
import { applyEvents } from "../../db/schema-apply";
import { accuracyErrors } from "../../db/schema-facts";
import { alertEvents } from "../../db/schema-lab";
import {
	webhookCursors,
	webhookDeliveries,
	webhookEndpoints,
	webhookEvents,
	webhookPromptStates,
} from "../../db/schema-portfolio";
import { loadDailyBrandRuns, trendDays, visibilityFigures, WINDOW_DAYS } from "../portfolio";
import { shouldReceive, type WebhookEventType } from "./events";

const DAY_MS = 86_400_000;
/** Points of weekly visibility lost before it is announced. */
export const VISIBILITY_DROP_POINTS = 10;
/** A cursor older than this restarts here: a long outage should not replay weeks of events. */
const MAX_LOOKBACK_MS = 172_800_000;
/**
 * Each scan reads this far behind the last one: a row stamped before the last
 * scan but committed after it is still found, and its dedupe key drops a repeat.
 */
const OVERLAP_MS = 600_000;
const DAYS_PER_WEEK = 7;
/** ISO weeks belong to the year of their Thursday. */
const THURSDAY = 4;
const ISO_DAY_LENGTH = 10;
const WEEK_DIGITS = 2;

export interface DetectedEvent {
	type: WebhookEventType;
	brandId: string | null;
	dedupeKey: string;
	data: Record<string, unknown>;
}

const isoDay = (date: Date) => date.toISOString().slice(0, ISO_DAY_LENGTH);

/** ISO week, "2026-W50", so a drop that lasts is announced once a week rather than daily. */
export function isoWeek(date: Date): string {
	const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
	const weekday = day.getUTCDay() || DAYS_PER_WEEK;
	day.setUTCDate(day.getUTCDate() + THURSDAY - weekday);
	const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
	const week = Math.ceil(((day.getTime() - yearStart) / DAY_MS + 1) / DAYS_PER_WEEK);
	return `${day.getUTCFullYear()}-W${String(week).padStart(WEEK_DIGITS, "0")}`;
}

/** A drop worth telling: enough answers on both weeks and at least VISIBILITY_DROP_POINTS lost. */
export function visibilityDropEvent(
	brandId: string,
	figures: { visibility: number | null; previousVisibility: number | null; visibilityDelta: number | null },
	now: Date,
): DetectedEvent | null {
	const { visibility, previousVisibility, visibilityDelta } = figures;
	if (visibilityDelta === null || visibilityDelta > -VISIBILITY_DROP_POINTS) return null;
	return {
		type: "visibility.dropped",
		brandId,
		dedupeKey: `visibility:${brandId}:${isoWeek(now)}`,
		data: { visibility, previousVisibility, deltaPoints: visibilityDelta, windowDays: WINDOW_DAYS },
	};
}

export interface PromptPresence {
	brandId: string;
	promptId: string;
	prompt: string;
	mentioned: boolean;
}

/** Only a change from a known state counts: the first reading of a prompt is a baseline, not news. */
export function promptChangeEvents(
	current: readonly PromptPresence[],
	previous: ReadonlyMap<string, boolean>,
	now: Date,
): DetectedEvent[] {
	return current.flatMap((row) => {
		const before = previous.get(row.promptId);
		if (before === undefined || before === row.mentioned) return [];
		const type: WebhookEventType = row.mentioned ? "prompt.won" : "prompt.lost";
		return [
			{
				type,
				brandId: row.brandId,
				dedupeKey: `${type}:${row.promptId}:${isoDay(now)}`,
				data: { promptId: row.promptId, prompt: row.prompt, windowDays: WINDOW_DAYS },
			},
		];
	});
}

interface Window {
	ids: string[];
	from: Date;
	to: Date;
}

async function robotAlerts({ ids, from, to }: Window): Promise<DetectedEvent[]> {
	const rows = await db
		.select()
		.from(aiBotAlerts)
		.where(and(inArray(aiBotAlerts.brandId, ids), gt(aiBotAlerts.firstSeenAt, from), lte(aiBotAlerts.firstSeenAt, to)));
	return rows.map((row) => ({
		type: "alert.created",
		brandId: row.brandId,
		dedupeKey: `robots:${row.id}`,
		data: { source: "robots", kind: row.kind, subject: row.subject, severity: row.severity, details: row.details },
	}));
}

async function accuracyAlerts({ ids, from, to }: Window): Promise<DetectedEvent[]> {
	const rows = await db
		.select()
		.from(accuracyErrors)
		.where(
			and(
				inArray(accuracyErrors.brandId, ids),
				gt(accuracyErrors.firstSeenAt, from),
				lte(accuracyErrors.firstSeenAt, to),
			),
		);
	return rows.map((row) => ({
		type: "alert.created",
		brandId: row.brandId,
		dedupeKey: `accuracy:${row.id}`,
		data: {
			source: "accuracy",
			title: row.factLabel,
			severity: row.importance,
			details: { expected: row.expected, stated: row.stated, models: row.models },
		},
	}));
}

async function labAlerts({ ids, from, to }: Window): Promise<DetectedEvent[]> {
	const rows = await db
		.select()
		.from(alertEvents)
		.where(
			and(
				inArray(alertEvents.brandId, ids),
				eq(alertEvents.status, "sent"),
				gt(alertEvents.createdAt, from),
				lte(alertEvents.createdAt, to),
			),
		);
	return rows.map((row) => ({
		type: "alert.created",
		brandId: row.brandId,
		// One alert goes out on several channels; it is still one alert.
		dedupeKey: `lab:${row.ruleId ?? "none"}:${row.dedupeKey}`,
		data: { source: "lab", title: row.title, message: row.message },
	}));
}

async function reportsSent({ ids, from, to }: Window): Promise<DetectedEvent[]> {
	const day = sql<string>`to_char(${clientReportDeliveries.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
	const rows = await db
		.select({
			brandId: clientReportDeliveries.brandId,
			day,
			recipients: sql<number>`count(*)::int`,
			periodDays: sql<number>`max(${clientReportDeliveries.periodDays})::int`,
			sentAt: sql<string>`max(${clientReportDeliveries.createdAt})`,
		})
		.from(clientReportDeliveries)
		.where(
			and(
				inArray(clientReportDeliveries.brandId, ids),
				eq(clientReportDeliveries.kind, "scheduled"),
				eq(clientReportDeliveries.status, "sent"),
				gt(clientReportDeliveries.createdAt, from),
				lte(clientReportDeliveries.createdAt, to),
			),
		)
		.groupBy(clientReportDeliveries.brandId, day);
	return rows.map((row) => ({
		type: "report.ready",
		brandId: row.brandId,
		dedupeKey: `report:${row.brandId}:${row.day}`,
		data: { periodDays: row.periodDays, recipients: row.recipients, sentAt: new Date(row.sentAt).toISOString() },
	}));
}

async function kitApplied({ ids, from, to }: Window): Promise<DetectedEvent[]> {
	const rows = await db
		.select()
		.from(applyEvents)
		.where(
			and(
				inArray(applyEvents.brandId, ids),
				eq(applyEvents.action, "apply"),
				eq(applyEvents.outcome, "ok"),
				gt(applyEvents.createdAt, from),
				lte(applyEvents.createdAt, to),
			),
		);
	return rows.map((row) => ({
		type: "kit.applied",
		brandId: row.brandId,
		dedupeKey: `kit:${row.id}`,
		data: {
			assetKind: row.assetKind,
			assetTitle: row.assetTitle,
			channel: row.channel,
			mode: row.mode,
			target: row.target,
		},
	}));
}

async function promptPresence(ids: string[], now: Date): Promise<PromptPresence[]> {
	const since = new Date(Date.parse(trendDays(now, WINDOW_DAYS)[0]));
	const rows = await db
		.select({
			brandId: rollupPromptRuns.brandId,
			promptId: rollupPromptRuns.promptId,
			prompt: prompts.value,
			runs: sql<number>`sum(${rollupPromptRuns.runs})::int`,
			mentioned: sql<number>`sum(${rollupPromptRuns.brandMentionedRuns})::int`,
		})
		.from(rollupPromptRuns)
		.innerJoin(prompts, and(eq(prompts.id, rollupPromptRuns.promptId), eq(prompts.enabled, true)))
		.where(
			and(
				inArray(rollupPromptRuns.brandId, ids),
				sql`${rollupPromptRuns.bucket} >= ${since.toISOString()}::timestamptz`,
			),
		)
		.groupBy(rollupPromptRuns.brandId, rollupPromptRuns.promptId, prompts.value);
	return rows
		.filter((row) => row.runs > 0)
		.map((row) => ({ brandId: row.brandId, promptId: row.promptId, prompt: row.prompt, mentioned: row.mentioned > 0 }));
}

interface DailyFindings {
	events: DetectedEvent[];
	presence: PromptPresence[];
}

async function dailyEvents(ids: string[], now: Date): Promise<DailyFindings> {
	const from = new Date(Date.parse(trendDays(now)[0]));
	const [daily, presence, states] = await Promise.all([
		loadDailyBrandRuns(ids, from),
		promptPresence(ids, now),
		db
			.select({ promptId: webhookPromptStates.promptId, mentioned: webhookPromptStates.mentioned })
			.from(webhookPromptStates)
			.where(inArray(webhookPromptStates.brandId, ids)),
	]);
	const drops = ids.flatMap((brandId) => {
		const event = visibilityDropEvent(
			brandId,
			visibilityFigures(
				daily.filter((row) => row.brandId === brandId),
				now,
			),
			now,
		);
		return event ? [event] : [];
	});
	const changes = promptChangeEvents(presence, new Map(states.map((row) => [row.promptId, row.mentioned])), now);
	return { events: [...drops, ...changes], presence };
}

/** Written only once the events they gave rise to are stored, so a failed scan finds the same changes again. */
async function savePromptStates(presence: readonly PromptPresence[], now: Date): Promise<void> {
	if (presence.length === 0) return;
	await db
		.insert(webhookPromptStates)
		.values(presence.map(({ brandId, promptId, mentioned }) => ({ brandId, promptId, mentioned, updatedAt: now })))
		.onConflictDoUpdate({
			target: [webhookPromptStates.brandId, webhookPromptStates.promptId],
			set: { mentioned: sql`excluded.mentioned`, updatedAt: now },
		});
}

/**
 * Stores new events and queues one delivery per subscribed endpoint; returns how many events were new. One
 * transaction, so an event is never stored without its deliveries: a failure leaves both for the next scan.
 */
async function record(organizationId: string, events: readonly DetectedEvent[], now: Date): Promise<number> {
	if (events.length === 0) return 0;
	return db.transaction(async (tx) => {
		const inserted = await tx
			.insert(webhookEvents)
			.values(events.map((event) => ({ organizationId, ...event, createdAt: now })))
			.onConflictDoNothing({ target: [webhookEvents.organizationId, webhookEvents.dedupeKey] })
			.returning({ id: webhookEvents.id, type: webhookEvents.type, brandId: webhookEvents.brandId });
		if (inserted.length === 0) return 0;
		const endpoints = await tx
			.select()
			.from(webhookEndpoints)
			.where(eq(webhookEndpoints.organizationId, organizationId));
		const deliveries = inserted.flatMap((event) =>
			endpoints
				.filter((endpoint) => shouldReceive(endpoint, event))
				.map((endpoint) => ({ endpointId: endpoint.id, eventId: event.id, eventType: event.type, nextAttemptAt: now })),
		);
		if (deliveries.length > 0) await tx.insert(webhookDeliveries).values(deliveries).onConflictDoNothing();
		return inserted.length;
	});
}

/** The database's clock, which stamped most of the rows read: an app server's may run ahead or behind. */
async function databaseNow(): Promise<Date> {
	const result = await db.execute<{ now: string | Date }>(sql`select now() as now`);
	return new Date(result.rows[0]?.now ?? Date.now());
}

const NO_DAILY: DailyFindings = { events: [], presence: [] };

export async function scanOrganization(organizationId: string, at?: Date): Promise<number> {
	const now = at ?? (await databaseNow());
	const [cursor] = await db
		.select()
		.from(webhookCursors)
		.where(eq(webhookCursors.organizationId, organizationId))
		.limit(1);
	if (!cursor) {
		await db.insert(webhookCursors).values({ organizationId, scannedUntil: now }).onConflictDoNothing();
		return 0;
	}
	const brandRows = await db.select({ id: brands.id }).from(brands).where(eq(brands.organizationId, organizationId));
	const ids = brandRows.map((row) => row.id);
	const from = new Date(Math.max(cursor.scannedUntil.getTime() - OVERLAP_MS, now.getTime() - MAX_LOOKBACK_MS));
	const today = isoDay(now);
	const runDaily = cursor.dailyDoneFor !== today;
	const window = { ids, from, to: now };
	const [found, daily] =
		ids.length === 0
			? [[], NO_DAILY]
			: await Promise.all([
					Promise.all([
						robotAlerts(window),
						accuracyAlerts(window),
						labAlerts(window),
						reportsSent(window),
						kitApplied(window),
					]).then((lists) => lists.flat()),
					runDaily ? dailyEvents(ids, now) : Promise.resolve(NO_DAILY),
				]);
	const added = await record(organizationId, [...found, ...daily.events], now);
	await savePromptStates(daily.presence, now);
	await db
		.update(webhookCursors)
		.set({ scannedUntil: now, ...(runDaily ? { dailyDoneFor: today } : {}) })
		.where(eq(webhookCursors.organizationId, organizationId));
	return added;
}

/** Organizations with at least one live endpoint: the only ones worth scanning. */
export async function organizationsWithWebhooks(): Promise<string[]> {
	const rows = await db
		.selectDistinct({ organizationId: webhookEndpoints.organizationId })
		.from(webhookEndpoints)
		.where(eq(webhookEndpoints.enabled, true));
	return rows.map((row) => row.organizationId);
}
