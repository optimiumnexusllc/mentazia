/**
 * Sending events: signed like the robots webhook (`X-Mentazia-Signature:
 * t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`), on a connection
 * pinned to a checked public address, retried with growing delays, and the
 * endpoint switched off once it has failed repeatedly and not succeeded for a day.
 */

import { randomUUID } from "node:crypto";
import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { webhookSignature } from "../../ai-bots/alerts-store";
import { db } from "../../db/db";
import { brands } from "../../db/schema";
import { type WebhookEndpoint, webhookDeliveries, webhookEndpoints, webhookEvents } from "../../db/schema-portfolio";
import { SEALED } from "../../sealed-contexts";
import { openSecret } from "../../secret-box";
import { assertPublicUrl, type HopRequest, type HopResponse, pinnedRequest } from "../../site-audit/safe-fetch";
import { PING_EVENT, type WebhookEnvelope } from "./events";

const MINUTE_MS = 60_000;
const RETRY_DELAY_MINUTES = [1, 5, 30, 120, 360, 720];
/** The wait after each failed attempt (1 min to 12 h); one more failure after the last ends the delivery. */
export const RETRY_DELAYS_MS: readonly number[] = RETRY_DELAY_MINUTES.map((minutes) => minutes * MINUTE_MS);
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
/**
 * Failed passes in a row (a pass stops at an endpoint's first failure, so a
 * burst of events counts once) before the endpoint can be switched off.
 */
export const DISABLE_AFTER_FAILURES = 20;
/** And only once it has gone this long without a single success: down for a day, not for a minute. */
export const DISABLE_AFTER_SILENCE_MS = 86_400_000;
const TIMEOUT_MS = 10_000;
/** The address check and the request, at worst. */
const ATTEMPT_WORST_MS = 15_000;
const BATCH = 25;
/**
 * Held while one worker sends, so another doesn't send the same delivery: longer
 * than a whole batch can take, and shorter than the queue's ten-minute expiry.
 */
const LEASE_MS = BATCH * ATTEMPT_WORST_MS + MINUTE_MS;
const MAX_ANSWER_BYTES = 4_096;
const ERROR_CHARS = 300;
const HTTP_OK_MIN = 200;
const HTTP_OK_MAX = 300;
const MS_PER_S = 1_000;

export interface DeliverDeps {
	send?: (url: URL, init: HopRequest) => Promise<HopResponse>;
	checkUrl?: (url: URL) => Promise<void>;
	now?: () => Date;
}

export interface AttemptResult {
	ok: boolean;
	status: number | null;
	error: string | null;
}

/** The delay before the next attempt, or null when this was the last one. */
export function nextRetryDelay(attemptsMade: number): number | null {
	return attemptsMade < MAX_ATTEMPTS ? (RETRY_DELAYS_MS[attemptsMade - 1] ?? null) : null;
}

export function signedRequest(
	envelope: WebhookEnvelope,
	secret: string,
	deliveryId: string,
	now: Date,
): { body: string; headers: Record<string, string> } {
	const body = JSON.stringify(envelope);
	const timestamp = Math.floor(now.getTime() / MS_PER_S);
	return {
		body,
		headers: {
			"content-type": "application/json",
			"user-agent": "Mentazia-Webhooks/1.0",
			"x-mentazia-event": envelope.type,
			"x-mentazia-delivery": deliveryId,
			"x-mentazia-signature": webhookSignature(secret, body, timestamp),
		},
	};
}

async function post(
	url: string,
	request: { body: string; headers: Record<string, string> },
	deps: DeliverDeps,
): Promise<AttemptResult> {
	try {
		const target = new URL(url);
		await (deps.checkUrl ?? assertPublicUrl)(target);
		const response = await (deps.send ?? pinnedRequest)(target, {
			method: "POST",
			headers: { ...request.headers, "content-length": String(Buffer.byteLength(request.body)) },
			body: request.body,
			timeoutMs: TIMEOUT_MS,
			maxBytes: MAX_ANSWER_BYTES,
		});
		const ok = response.status >= HTTP_OK_MIN && response.status < HTTP_OK_MAX;
		const detail = response.body.slice(0, ERROR_CHARS);
		return { ok, status: response.status, error: ok ? null : `HTTP ${response.status}${detail ? `: ${detail}` : ""}` };
	} catch (error) {
		return {
			ok: false,
			status: null,
			error: (error instanceof Error ? error.message : String(error)).slice(0, ERROR_CHARS),
		};
	}
}

function secretOf(endpoint: WebhookEndpoint): string {
	const secret = openSecret(endpoint.secretSealed, SEALED.portfolioWebhookSecret);
	if (!secret) throw new Error("Webhook secret could not be opened");
	return secret;
}

async function recordEndpointOutcome(endpoint: WebhookEndpoint, ok: boolean, now: Date): Promise<void> {
	if (ok) {
		await db
			.update(webhookEndpoints)
			.set({ consecutiveFailures: 0, lastSuccessAt: now })
			.where(eq(webhookEndpoints.id, endpoint.id));
		return;
	}
	const [row] = await db
		.update(webhookEndpoints)
		.set({ consecutiveFailures: sql`${webhookEndpoints.consecutiveFailures} + 1`, lastFailureAt: now })
		.where(eq(webhookEndpoints.id, endpoint.id))
		.returning({
			failures: webhookEndpoints.consecutiveFailures,
			lastSuccessAt: webhookEndpoints.lastSuccessAt,
			createdAt: webhookEndpoints.createdAt,
		});
	if (!row || row.failures < DISABLE_AFTER_FAILURES) return;
	const workedAt = row.lastSuccessAt ?? row.createdAt;
	if (now.getTime() - workedAt.getTime() < DISABLE_AFTER_SILENCE_MS) return;
	await db
		.update(webhookEndpoints)
		.set({ enabled: false, disabledAt: now, disabledReason: "too-many-failures" })
		.where(and(eq(webhookEndpoints.id, endpoint.id), eq(webhookEndpoints.enabled, true)));
	await db
		.update(webhookDeliveries)
		.set({ status: "failed", nextAttemptAt: null, lastError: "Endpoint disabled after repeated failures" })
		.where(and(eq(webhookDeliveries.endpointId, endpoint.id), eq(webhookDeliveries.status, "pending")));
}

/** Sends a "ping" now and logs it; it never counts towards switching the endpoint off. */
export async function sendTestEvent(
	endpoint: WebhookEndpoint,
	deps: DeliverDeps = {},
): Promise<AttemptResult & { deliveryId: string }> {
	const now = deps.now?.() ?? new Date();
	const deliveryId = randomUUID();
	const envelope: WebhookEnvelope = {
		id: randomUUID(),
		type: PING_EVENT,
		createdAt: now.toISOString(),
		organizationId: endpoint.organizationId,
		brand: null,
		data: { message: "Test event from Mentazia" },
	};
	const result = await post(endpoint.url, signedRequest(envelope, secretOf(endpoint), deliveryId, now), deps);
	await db.insert(webhookDeliveries).values({
		id: deliveryId,
		endpointId: endpoint.id,
		eventId: null,
		eventType: PING_EVENT,
		status: "test",
		attempts: 1,
		lastStatusCode: result.status,
		lastError: result.error,
		lastAttemptAt: now,
	});
	return { ...result, deliveryId };
}

interface DueDelivery {
	id: string;
	attempts: number;
	endpointId: string;
	eventId: string;
}

/**
 * Claims due deliveries by pushing their next attempt past the lease. Rows
 * another worker is claiming are skipped, and the conditions are checked again
 * on the rows themselves, so two passes never claim the same delivery.
 */
async function claimDue(now: Date, limit: number): Promise<DueDelivery[]> {
	const due = and(eq(webhookDeliveries.status, "pending"), lte(webhookDeliveries.nextAttemptAt, now));
	const rows = await db
		.update(webhookDeliveries)
		.set({ nextAttemptAt: new Date(now.getTime() + LEASE_MS) })
		.where(
			and(
				due,
				inArray(
					webhookDeliveries.id,
					db
						.select({ id: webhookDeliveries.id })
						.from(webhookDeliveries)
						.where(due)
						.orderBy(webhookDeliveries.nextAttemptAt)
						.limit(limit)
						.for("update", { skipLocked: true }),
				),
			),
		)
		.returning({
			id: webhookDeliveries.id,
			attempts: webhookDeliveries.attempts,
			endpointId: webhookDeliveries.endpointId,
			eventId: webhookDeliveries.eventId,
		});
	return rows.flatMap((row) => (row.eventId ? [{ ...row, eventId: row.eventId }] : []));
}

async function envelopeFor(eventId: string): Promise<WebhookEnvelope | null> {
	const [row] = await db
		.select({ event: webhookEvents, brandName: brands.name })
		.from(webhookEvents)
		.leftJoin(brands, eq(brands.id, webhookEvents.brandId))
		.where(eq(webhookEvents.id, eventId))
		.limit(1);
	if (!row) return null;
	const { event } = row;
	return {
		id: event.id,
		type: event.type as WebhookEnvelope["type"],
		createdAt: event.createdAt.toISOString(),
		organizationId: event.organizationId,
		brand: event.brandId ? { id: event.brandId, name: row.brandName ?? "" } : null,
		data: event.data,
	};
}

function deliveryStatus(ok: boolean, retrying: boolean): "succeeded" | "pending" | "failed" {
	if (ok) return "succeeded";
	return retrying ? "pending" : "failed";
}

async function attempt(delivery: DueDelivery, deps: DeliverDeps): Promise<boolean> {
	const now = deps.now?.() ?? new Date();
	const [endpoint] = await db.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, delivery.endpointId));
	const envelope = await envelopeFor(delivery.eventId);
	if (!endpoint?.enabled || !envelope) {
		await db
			.update(webhookDeliveries)
			.set({ status: "failed", nextAttemptAt: null, lastError: "Endpoint disabled" })
			.where(eq(webhookDeliveries.id, delivery.id));
		return false;
	}
	const result = await post(endpoint.url, signedRequest(envelope, secretOf(endpoint), delivery.id, now), deps);
	const attempts = delivery.attempts + 1;
	const delay = result.ok ? null : nextRetryDelay(attempts);
	const retrying = delay !== null;
	await db
		.update(webhookDeliveries)
		.set({
			status: deliveryStatus(result.ok, retrying),
			attempts,
			nextAttemptAt: delay === null ? null : new Date(now.getTime() + delay),
			lastStatusCode: result.status,
			lastError: result.error,
			lastAttemptAt: now,
		})
		.where(eq(webhookDeliveries.id, delivery.id));
	await recordEndpointOutcome(endpoint, result.ok, now);
	return result.ok;
}

/** Hands a claimed delivery back untried, due again at once, for the next pass. */
async function release(delivery: DueDelivery, now: Date): Promise<void> {
	await db
		.update(webhookDeliveries)
		.set({ nextAttemptAt: now })
		.where(and(eq(webhookDeliveries.id, delivery.id), eq(webhookDeliveries.status, "pending")));
}

/**
 * One pass over what is due; returns how many were sent and how many failed.
 * An endpoint that fails is left alone for the rest of the pass, so a burst of
 * events during a short outage costs one failure, not one per event.
 */
export async function deliverDue(deps: DeliverDeps = {}, limit = BATCH): Promise<{ sent: number; failed: number }> {
	const now = deps.now?.() ?? new Date();
	const due = await claimDue(now, limit);
	const down = new Set<string>();
	const outcomes = await due.reduce(
		async (previous, delivery) => {
			const done = await previous;
			if (down.has(delivery.endpointId)) {
				await release(delivery, now);
				return done;
			}
			const ok = await attempt(delivery, deps);
			if (!ok) down.add(delivery.endpointId);
			return [...done, ok];
		},
		Promise.resolve([] as boolean[]),
	);
	return { sent: outcomes.filter(Boolean).length, failed: outcomes.filter((ok) => !ok).length };
}
