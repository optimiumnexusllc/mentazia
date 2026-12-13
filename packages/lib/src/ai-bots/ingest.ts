/**
 * Stores a batch: the raw events (once each, whatever the number of times the
 * batch is sent), and the daily totals the page reads, in one transaction.
 */

import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db/db";
import { brands } from "../db/schema";
import {
	aiCollectSettings,
	aiConversionDaily,
	aiCrawlerDaily,
	aiReferralDaily,
	aiTrafficEvents,
} from "../db/schema-ai-bots";
import { type CollectEvent, type ConversionEvent, type CrawlEvent, RETENTION_DAYS } from "./batch";
import { ASSISTANT_LABELS } from "./classify";
import { hashCollectKey, looksLikeCollectKey, looksLikeSiteId, visitHash } from "./keys";
import { type DnsResolver, type VerifyResult, verifyRequest } from "./verify";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type EventRow = typeof aiTrafficEvents.$inferInsert;
type StoredRow = typeof aiTrafficEvents.$inferSelect;

const DAY_LENGTH = 10;
const INSERT_CHUNK = 500;
const DAY_MS = 86_400_000;

export async function brandForCollectKey(key: string): Promise<string | null> {
	if (!looksLikeCollectKey(key)) return null;
	const [row] = await db
		.select({ brandId: aiCollectSettings.brandId })
		.from(aiCollectSettings)
		.innerJoin(brands, eq(brands.id, aiCollectSettings.brandId))
		.where(and(eq(aiCollectSettings.keyHash, hashCollectKey(key)), eq(brands.enabled, true)))
		.limit(1);
	return row?.brandId ?? null;
}

export async function brandForSiteId(siteId: string): Promise<{ brandId: string; website: string } | null> {
	if (!looksLikeSiteId(siteId)) return null;
	const [row] = await db
		.select({ brandId: aiCollectSettings.brandId, website: brands.website })
		.from(aiCollectSettings)
		.innerJoin(brands, eq(brands.id, aiCollectSettings.brandId))
		.where(and(eq(aiCollectSettings.siteId, siteId), eq(brands.enabled, true)))
		.limit(1);
	return row ?? null;
}

async function verifications(events: CrawlEvent[], options: IngestOptions): Promise<VerifyResult[]> {
	return Promise.all(
		events.map((event) =>
			verifyRequest(event.crawlerId, event.ip, {
				fetcher: options.fetcher,
				resolver: options.resolver,
				signature: event.signature,
				at: event.occurredAt,
			}),
		),
	);
}

/** The assistant each conversion's visit came from, looked up among stored visits and this batch's. */
async function attribution(brandId: string, events: CollectEvent[]): Promise<Map<string, string>> {
	const found = new Map(
		events.flatMap((event) =>
			event.type === "visit" && event.visitId ? [[visitHash(brandId, event.visitId), event.assistant] as const] : [],
		),
	);
	const wanted = events
		.filter((event): event is ConversionEvent => event.type === "conversion" && event.visitId !== null)
		.map((event) => visitHash(brandId, event.visitId as string))
		.filter((hash) => !found.has(hash));
	if (wanted.length === 0) return found;
	const rows = await db
		.select({ visitHash: aiTrafficEvents.visitHash, assistant: aiTrafficEvents.assistant })
		.from(aiTrafficEvents)
		.where(
			and(
				eq(aiTrafficEvents.brandId, brandId),
				eq(aiTrafficEvents.type, "visit"),
				inArray(aiTrafficEvents.visitHash, [...new Set(wanted)]),
			),
		);
	return rows.reduce(
		(map, row) => (row.visitHash && row.assistant ? map.set(row.visitHash, row.assistant) : map),
		found,
	);
}

function conversionAssistant(brandId: string, event: ConversionEvent, visits: Map<string, string>): string {
	const fromVisit = event.visitId ? visits.get(visitHash(brandId, event.visitId)) : undefined;
	if (fromVisit) return fromVisit;
	return event.sourceHint && event.sourceHint in ASSISTANT_LABELS ? event.sourceHint : "";
}

function toRow(
	brandId: string,
	event: CollectEvent,
	verification: VerifyResult | undefined,
	visits: Map<string, string>,
): EventRow {
	const base = { brandId, type: event.type, dedupeKey: event.dedupeKey, occurredAt: event.occurredAt };
	if (event.type === "crawl") {
		return {
			...base,
			crawlerId: event.crawlerId,
			verification: verification?.verification ?? "unverified",
			verifiedBy: verification?.verification === "verified" ? verification.by : null,
			path: event.path,
			status: event.status,
			bytes: event.bytes,
			durationMs: event.durationMs,
			challenged: event.challenged,
		};
	}
	if (event.type === "visit") {
		return {
			...base,
			assistant: event.assistant,
			path: event.path,
			visitHash: event.visitId ? visitHash(brandId, event.visitId) : null,
		};
	}
	return {
		...base,
		assistant: conversionAssistant(brandId, event, visits),
		visitHash: event.visitId ? visitHash(brandId, event.visitId) : null,
		name: event.name,
		value: event.value,
		currency: event.currency,
	};
}

const dayOf = (date: Date) => date.toISOString().slice(0, DAY_LENGTH);

/** Sums the stored rows of one type by day and key, so each total row is written once. */
function totalsBy<T>(
	rows: StoredRow[],
	type: string,
	key: (row: StoredRow) => unknown[],
	init: (row: StoredRow, day: string) => T,
	add: (total: T, row: StoredRow) => void,
): T[] {
	const totals = rows
		.filter((row) => row.type === type)
		.reduce((map, row) => {
			const day = dayOf(row.occurredAt);
			const k = [day, ...key(row)].join("\u0000");
			const total = map.get(k) ?? init(row, day);
			add(total, row);
			return map.set(k, total);
		}, new Map<string, T>());
	return [...totals.values()];
}

async function addCrawlTotals(tx: Tx, brandId: string, rows: StoredRow[]): Promise<void> {
	const totals = totalsBy(
		rows,
		"crawl",
		(row) => [row.crawlerId, row.verification, row.path, row.status],
		(row, day) => ({
			brandId,
			day,
			crawlerId: row.crawlerId ?? "",
			verification: row.verification ?? "unverified",
			path: row.path ?? "/",
			status: row.status ?? 0,
			hits: 0,
			bytes: 0,
			signedHits: 0,
			challengedHits: 0,
			durationMs: 0,
			timedHits: 0,
		}),
		(total, row) => {
			total.hits += 1;
			total.bytes += row.bytes ?? 0;
			if (row.verifiedBy === "signature") total.signedHits += 1;
			if (row.challenged) total.challengedHits += 1;
			if (row.durationMs !== null) {
				total.durationMs += row.durationMs;
				total.timedHits += 1;
			}
		},
	);
	if (totals.length === 0) return;
	await tx
		.insert(aiCrawlerDaily)
		.values(totals)
		.onConflictDoUpdate({
			target: [
				aiCrawlerDaily.brandId,
				aiCrawlerDaily.day,
				aiCrawlerDaily.crawlerId,
				aiCrawlerDaily.verification,
				aiCrawlerDaily.path,
				aiCrawlerDaily.status,
			],
			set: {
				hits: sql`${aiCrawlerDaily.hits} + excluded.hits`,
				bytes: sql`${aiCrawlerDaily.bytes} + excluded.bytes`,
				signedHits: sql`${aiCrawlerDaily.signedHits} + excluded.signed_hits`,
				challengedHits: sql`${aiCrawlerDaily.challengedHits} + excluded.challenged_hits`,
				durationMs: sql`${aiCrawlerDaily.durationMs} + excluded.duration_ms`,
				timedHits: sql`${aiCrawlerDaily.timedHits} + excluded.timed_hits`,
			},
		});
}

async function addVisitTotals(tx: Tx, brandId: string, rows: StoredRow[]): Promise<void> {
	const totals = totalsBy(
		rows,
		"visit",
		(row) => [row.assistant, row.path],
		(row, day) => ({ brandId, day, assistant: row.assistant ?? "", path: row.path ?? "/", visits: 0 }),
		(total) => {
			total.visits += 1;
		},
	);
	if (totals.length === 0) return;
	await tx
		.insert(aiReferralDaily)
		.values(totals)
		.onConflictDoUpdate({
			target: [aiReferralDaily.brandId, aiReferralDaily.day, aiReferralDaily.assistant, aiReferralDaily.path],
			set: { visits: sql`${aiReferralDaily.visits} + excluded.visits` },
		});
}

async function addConversionTotals(tx: Tx, brandId: string, rows: StoredRow[]): Promise<void> {
	const totals = totalsBy(
		rows,
		"conversion",
		(row) => [row.assistant, row.name, row.currency],
		(row, day) => ({
			brandId,
			day,
			assistant: row.assistant ?? "",
			name: row.name ?? "",
			currency: row.currency ?? "",
			conversions: 0,
			value: 0,
		}),
		(total, row) => {
			total.conversions += 1;
			total.value += row.value ?? 0;
		},
	);
	if (totals.length === 0) return;
	await tx
		.insert(aiConversionDaily)
		.values(totals)
		.onConflictDoUpdate({
			target: [
				aiConversionDaily.brandId,
				aiConversionDaily.day,
				aiConversionDaily.assistant,
				aiConversionDaily.name,
				aiConversionDaily.currency,
			],
			set: {
				conversions: sql`${aiConversionDaily.conversions} + excluded.conversions`,
				value: sql`${aiConversionDaily.value} + excluded.value`,
			},
		});
}

export interface IngestResult {
	accepted: number;
	duplicates: number;
	verified: number;
	spoofed: number;
	signed: number;
}

export interface IngestOptions {
	fetcher?: typeof fetch;
	resolver?: DnsResolver;
}

export async function ingestEvents(
	brandId: string,
	events: CollectEvent[],
	options: IngestOptions = {},
): Promise<IngestResult> {
	const crawls = events.filter((event): event is CrawlEvent => event.type === "crawl");
	const checks = await verifications(crawls, options);
	const verificationOf = new Map(crawls.map((event, i) => [event, checks[i]]));
	const visits = await attribution(brandId, events);
	const rows = events.map((event) => toRow(brandId, event, verificationOf.get(event as CrawlEvent), visits));

	const chunks = Array.from({ length: Math.ceil(rows.length / INSERT_CHUNK) }, (_, i) =>
		rows.slice(i * INSERT_CHUNK, (i + 1) * INSERT_CHUNK),
	);
	const stored = await db.transaction(async (tx) => {
		const batches = await Promise.all(
			chunks.map((chunk) => tx.insert(aiTrafficEvents).values(chunk).onConflictDoNothing().returning()),
		);
		const inserted = batches.flat();
		await addCrawlTotals(tx, brandId, inserted);
		await addVisitTotals(tx, brandId, inserted);
		await addConversionTotals(tx, brandId, inserted);
		if (inserted.length > 0) {
			await tx.update(aiCollectSettings).set({ lastEventAt: new Date() }).where(eq(aiCollectSettings.brandId, brandId));
		}
		return inserted;
	});

	return {
		accepted: stored.length,
		duplicates: rows.length - stored.length,
		verified: stored.filter((row) => row.verification === "verified").length,
		spoofed: stored.filter((row) => row.verification === "spoofed").length,
		signed: stored.filter((row) => row.verifiedBy === "signature").length,
	};
}

/** Drops raw events past the retention window; the daily totals stay. */
export async function purgeRawEvents(now = new Date(), days = RETENTION_DAYS): Promise<number> {
	const cutoff = new Date(now.getTime() - days * DAY_MS);
	const deleted = await db
		.delete(aiTrafficEvents)
		.where(sql`${aiTrafficEvents.receivedAt} < ${cutoff} or ${aiTrafficEvents.occurredAt} < ${cutoff}`)
		.returning({ id: aiTrafficEvents.id });
	return deleted.length;
}
