/**
 * Keeps one row per open problem, so a problem that lasts is announced once: the nightly check opens, refreshes or
 * closes them, sends the new ones to the brand's webhook, and the weekly digest and the page read them.
 */

import { createHmac, randomBytes } from "node:crypto";
import { promises as dnsPromises } from "node:dns";
import https from "node:https";
import { isIP } from "node:net";
import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { db } from "../db/db";
import { brands } from "../db/schema";
import { aiBotAlerts, aiCollectSettings, aiReferralDaily } from "../db/schema-ai-bots";
import { SEALED } from "../sealed-contexts";
import { openSecret, sealSecret } from "../secret-box";
import {
	assertPublicUrl,
	guardedLookup,
	isPublicAddress,
	normalizeAuditUrl,
	type Resolver,
	UnsafeUrlError,
} from "../site-audit/safe-fetch";
import { type DetectedAlert, detectAlerts } from "./alerts";
import { fetchRobots, robotsFindings } from "./robots-check";
import { crawlerRows, dayRange } from "./view";

export type StoredAlert = typeof aiBotAlerts.$inferSelect;

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const EARLIER_DAYS = 28;
/** A problem that comes back within this time after being solved is reopened without a second notice. */
const RENOTIFY_AFTER_MS = WEEK_DAYS * DAY_MS;
const ACTIVE_WITHIN_DAYS = 35;
const WEBHOOK_TIMEOUT_MS = 5_000;
const MAX_LISTED = 50;
const HTTP_OK_MIN = 200;
const HTTP_OK_MAX = 300;
const SECRET_BYTES = 32;
const MS_PER_S = 1_000;
const TWO_WEEKS_DAYS = 14;

const keyOf = (alert: { kind: string; subject: string }) => `${alert.kind}\u0000${alert.subject}`;

/** Opens, refreshes and closes the brand's alerts; returns those nobody has been told about yet. */
export async function syncAlerts(brandId: string, detected: DetectedAlert[], now = new Date()): Promise<StoredAlert[]> {
	const existing = await db.select().from(aiBotAlerts).where(eq(aiBotAlerts.brandId, brandId));
	const byKey = new Map(existing.map((row) => [keyOf(row), row]));
	const seen = new Set(detected.map(keyOf));
	await Promise.all(
		detected.map((alert) => {
			const row = byKey.get(keyOf(alert));
			if (!row) {
				return db.insert(aiBotAlerts).values({ brandId, ...alert, firstSeenAt: now, lastSeenAt: now });
			}
			const reopenedLongAfter = row.resolvedAt !== null && now.getTime() - row.resolvedAt.getTime() > RENOTIFY_AFTER_MS;
			return db
				.update(aiBotAlerts)
				.set({
					severity: alert.severity,
					details: alert.details,
					lastSeenAt: now,
					resolvedAt: null,
					...(reopenedLongAfter ? { firstSeenAt: now, notifiedAt: null } : {}),
				})
				.where(eq(aiBotAlerts.id, row.id));
		}),
	);
	const gone = existing.filter((row) => row.resolvedAt === null && !seen.has(keyOf(row)));
	await Promise.all(
		gone.map((row) => db.update(aiBotAlerts).set({ resolvedAt: now }).where(eq(aiBotAlerts.id, row.id))),
	);
	return db
		.select()
		.from(aiBotAlerts)
		.where(and(eq(aiBotAlerts.brandId, brandId), isNull(aiBotAlerts.resolvedAt), isNull(aiBotAlerts.notifiedAt)));
}

/** Open alerts first, then those closed in the last `days`. */
export async function listAlerts(brandId: string, days = EARLIER_DAYS, now = new Date()): Promise<StoredAlert[]> {
	const since = new Date(now.getTime() - days * DAY_MS);
	return db
		.select()
		.from(aiBotAlerts)
		.where(
			and(
				eq(aiBotAlerts.brandId, brandId),
				sql`(${aiBotAlerts.resolvedAt} is null or ${aiBotAlerts.resolvedAt} >= ${since})`,
			),
		)
		.orderBy(sql`${aiBotAlerts.resolvedAt} is not null`, desc(aiBotAlerts.lastSeenAt))
		.limit(MAX_LISTED);
}

/** Alerts that started in the week, for the digest. */
export async function alertsSince(brandId: string, since: Date): Promise<StoredAlert[]> {
	return db
		.select()
		.from(aiBotAlerts)
		.where(and(eq(aiBotAlerts.brandId, brandId), gte(aiBotAlerts.firstSeenAt, since)))
		.orderBy(desc(aiBotAlerts.firstSeenAt))
		.limit(MAX_LISTED);
}

// ── Webhook ────────────────────────────────────────────────────────────────

export interface WebhookPayload {
	event: "ai_bots.alerts";
	brandId: string;
	sentAt: string;
	alerts: Array<Pick<StoredAlert, "kind" | "subject" | "severity" | "details"> & { firstSeenAt: string }>;
}

/** `X-Mentazia-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`, like Stripe's. */
export function webhookSignature(secret: string, body: string, timestamp: number): string {
	const mac = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
	return `t=${timestamp},v1=${mac}`;
}

export class WebhookUrlError extends Error {}

/** Only https on the default port, and a host that resolves to a public address (checked again when sending). */
export function webhookUrl(input: string): URL {
	let url: URL;
	try {
		url = normalizeAuditUrl(input);
	} catch {
		throw new WebhookUrlError("invalid");
	}
	if (url.protocol !== "https:" || (url.port && url.port !== "443")) throw new WebhookUrlError("https");
	return url;
}

export type WebhookPoster = (url: URL, body: string, headers: Record<string, string>) => Promise<number>;

/**
 * POST on a connection pinned to a checked public address; no redirect followed. Node skips `lookup` for an
 * IP literal, so a literal is checked here.
 */
const pinnedPost: WebhookPoster = (url, body, headers) => {
	const host = url.hostname.replace(/^\[|\]$/g, "");
	if (isIP(host) && !isPublicAddress(host)) return Promise.reject(new UnsafeUrlError("address"));
	return new Promise((resolve, reject) => {
		const req = https.request(
			url,
			{
				method: "POST",
				headers: { ...headers, "content-length": Buffer.byteLength(body) },
				lookup: guardedLookup((host) => dnsPromises.lookup(host, { all: true, verbatim: true })),
				signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
				agent: false,
			},
			(res) => {
				res.resume();
				resolve(res.statusCode ?? 0);
			},
		);
		req.on("error", reject);
		req.end(body);
	});
};

export async function sendWebhook(
	url: string,
	secret: string,
	payload: WebhookPayload,
	post: WebhookPoster = pinnedPost,
): Promise<boolean> {
	const body = JSON.stringify(payload);
	const timestamp = Math.floor(Date.now() / MS_PER_S);
	try {
		const status = await post(webhookUrl(url), body, {
			"content-type": "application/json",
			"user-agent": "Mentazia-Webhooks/1.0",
			"x-mentazia-event": payload.event,
			"x-mentazia-signature": webhookSignature(secret, body, timestamp),
		});
		return status >= HTTP_OK_MIN && status < HTTP_OK_MAX;
	} catch (error) {
		console.warn(`[ai-bots] webhook failed for brand ${payload.brandId}:`, error);
		return false;
	}
}

/** A new signing secret, returned this once and stored sealed. */
export async function setAlertWebhook(
	brandId: string,
	url: string | null,
	resolve?: Resolver,
): Promise<{ secret: string | null }> {
	if (url === null) {
		await db
			.update(aiCollectSettings)
			.set({ webhookUrl: null, webhookSecret: null })
			.where(eq(aiCollectSettings.brandId, brandId));
		return { secret: null };
	}
	const parsed = webhookUrl(url);
	try {
		await assertPublicUrl(parsed, resolve);
	} catch (error) {
		if (error instanceof UnsafeUrlError) throw new WebhookUrlError("address");
		throw error;
	}
	const checked = parsed.toString();
	const secret = `whsec_${randomBytes(SECRET_BYTES).toString("base64url")}`;
	await db
		.update(aiCollectSettings)
		.set({ webhookUrl: checked, webhookSecret: sealSecret(secret, SEALED.aiBotsWebhookSecret) })
		.where(eq(aiCollectSettings.brandId, brandId));
	return { secret };
}

// ── Nightly check ──────────────────────────────────────────────────────────

async function visitsByAssistant(brandId: string, from: string, before: string): Promise<Map<string, number>> {
	const rows = await db
		.select({ assistant: aiReferralDaily.assistant, visits: sql<number>`sum(${aiReferralDaily.visits})::int` })
		.from(aiReferralDaily)
		.where(
			and(
				eq(aiReferralDaily.brandId, brandId),
				gte(aiReferralDaily.day, from),
				sql`${aiReferralDaily.day} < ${before}`,
			),
		)
		.groupBy(aiReferralDaily.assistant);
	return new Map(rows.map((row) => [row.assistant, row.visits]));
}

export async function checkBrandAlerts(
	brand: { id: string; website: string },
	now = new Date(),
	deps: { post?: WebhookPoster; robotsFor?: typeof fetchRobots } = {},
): Promise<{ open: number; notified: number }> {
	const today = dayRange(1, now)[0] as string;
	const weekStart = dayRange(WEEK_DAYS, now)[0] as string;
	const previousStart = dayRange(TWO_WEEKS_DAYS, now)[0] as string;
	const earlierStart = dayRange(WEEK_DAYS + EARLIER_DAYS, now)[0] as string;
	const tomorrow = new Date(now.getTime() + DAY_MS).toISOString().slice(0, today.length);
	const [current, previous, visits, earlierVisits, robots] = await Promise.all([
		crawlerRows(brand.id, weekStart),
		crawlerRows(brand.id, previousStart, weekStart),
		visitsByAssistant(brand.id, weekStart, tomorrow),
		visitsByAssistant(brand.id, earlierStart, weekStart),
		(deps.robotsFor ?? fetchRobots)(brand.website),
	]);
	const detected = detectAlerts({ current, previous, robots: robotsFindings(robots), visits, earlierVisits });
	const fresh = await syncAlerts(brand.id, detected, now);
	if (!fresh.length) return { open: detected.length, notified: 0 };
	const [settings] = await db
		.select({ url: aiCollectSettings.webhookUrl, secret: aiCollectSettings.webhookSecret })
		.from(aiCollectSettings)
		.where(eq(aiCollectSettings.brandId, brand.id));
	const secret = settings?.secret ? openSecret(settings.secret, SEALED.aiBotsWebhookSecret) : null;
	const delivered =
		settings?.url && secret
			? await sendWebhook(
					settings.url,
					secret,
					{
						event: "ai_bots.alerts",
						brandId: brand.id,
						sentAt: now.toISOString(),
						alerts: fresh.map((alert) => ({
							kind: alert.kind,
							subject: alert.subject,
							severity: alert.severity,
							details: alert.details,
							firstSeenAt: alert.firstSeenAt.toISOString(),
						})),
					},
					deps.post,
				)
			: true;
	// Without a webhook there is no one to tell now: the digest and the page show them. A failed delivery is retried.
	if (delivered) {
		await Promise.all(
			fresh.map((alert) => db.update(aiBotAlerts).set({ notifiedAt: now }).where(eq(aiBotAlerts.id, alert.id))),
		);
	}
	return { open: detected.length, notified: delivered ? fresh.length : 0 };
}

/** Brands that sent something in the last five weeks. Sequential: each check is a few reads and one robots.txt. */
export async function runAlertChecks(now = new Date()): Promise<{ brands: number; alerts: number; failed: number }> {
	const since = new Date(now.getTime() - ACTIVE_WITHIN_DAYS * DAY_MS);
	const active = await db
		.select({ id: brands.id, website: brands.website })
		.from(aiCollectSettings)
		.innerJoin(brands, eq(brands.id, aiCollectSettings.brandId))
		.where(and(eq(brands.enabled, true), gte(aiCollectSettings.lastEventAt, since)));
	return active.reduce<Promise<{ brands: number; alerts: number; failed: number }>>(
		async (done, brand) => {
			const total = await done;
			try {
				const result = await checkBrandAlerts(brand, now);
				return { ...total, brands: total.brands + 1, alerts: total.alerts + result.open };
			} catch (error) {
				console.error(`[ai-bots] alert check failed for brand ${brand.id}:`, error);
				return { ...total, failed: total.failed + 1 };
			}
		},
		Promise.resolve({ brands: 0, alerts: 0, failed: 0 }),
	);
}
