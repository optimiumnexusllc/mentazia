/** An organization's webhook subscriptions: created, listed, changed and removed by its admins. */

import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { webhookUrl } from "../../ai-bots/alerts-store";
import { db } from "../../db/db";
import { brands } from "../../db/schema";
import {
	type WebhookDeliveryStatus,
	type WebhookEndpoint,
	webhookCursors,
	webhookDeliveries,
	webhookEndpoints,
} from "../../db/schema-portfolio";
import { SEALED } from "../../sealed-contexts";
import { sealSecret } from "../../secret-box";
import { assertPublicUrl, type Resolver } from "../../site-audit/safe-fetch";
import { isWebhookEventType, type WebhookEventType } from "./events";

export const MAX_ENDPOINTS_PER_ORG = 10;
const SECRET_BYTES = 32;
const HINT_CHARS = 10;
const MAX_LABEL = 80;
const DELIVERIES_LISTED = 100;

export type WebhookErrorCode = "url" | "address" | "events" | "brands" | "limit" | "not-found";

export class WebhookSetupError extends Error {
	constructor(public readonly code: WebhookErrorCode) {
		super(code);
	}
}

export interface EndpointSummary {
	id: string;
	label: string;
	url: string;
	secretHint: string;
	events: WebhookEventType[];
	brandIds: string[];
	enabled: boolean;
	consecutiveFailures: number;
	disabledAt: string | null;
	disabledReason: string | null;
	lastSuccessAt: string | null;
	lastFailureAt: string | null;
	createdAt: string;
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

export function summarizeEndpoint(row: WebhookEndpoint): EndpointSummary {
	return {
		id: row.id,
		label: row.label,
		url: row.url,
		secretHint: row.secretHint,
		events: row.events.filter(isWebhookEventType),
		brandIds: row.brandIds,
		enabled: row.enabled,
		consecutiveFailures: row.consecutiveFailures,
		disabledAt: iso(row.disabledAt),
		disabledReason: row.disabledReason,
		lastSuccessAt: iso(row.lastSuccessAt),
		lastFailureAt: iso(row.lastFailureAt),
		createdAt: row.createdAt.toISOString(),
	};
}

export interface EndpointInput {
	label: string;
	url: string;
	events: readonly string[];
	brandIds: readonly string[];
}

export interface EndpointDeps {
	resolve?: Resolver;
}

/** https on the default port, to a host that resolves only to public addresses (checked again at each send). */
async function checkedUrl(raw: string, deps: EndpointDeps): Promise<string> {
	let url: URL;
	try {
		url = webhookUrl(raw);
	} catch {
		throw new WebhookSetupError("url");
	}
	try {
		await assertPublicUrl(url, deps.resolve);
	} catch {
		throw new WebhookSetupError("address");
	}
	return url.toString();
}

function checkedEvents(events: readonly string[]): WebhookEventType[] {
	const valid = [...new Set(events)].filter(isWebhookEventType);
	if (valid.length === 0 || valid.length !== new Set(events).size) throw new WebhookSetupError("events");
	return valid;
}

async function checkedBrands(organizationId: string, brandIds: readonly string[]): Promise<string[]> {
	const unique = [...new Set(brandIds)];
	if (unique.length === 0) return [];
	const owned = await db
		.select({ id: brands.id })
		.from(brands)
		.where(and(eq(brands.organizationId, organizationId), inArray(brands.id, unique)));
	if (owned.length !== unique.length) throw new WebhookSetupError("brands");
	return unique;
}

function newSecret(): { secret: string; sealed: string; hint: string } {
	const secret = `whsec_${randomBytes(SECRET_BYTES).toString("base64url")}`;
	return { secret, sealed: sealSecret(secret, SEALED.portfolioWebhookSecret), hint: `${secret.slice(0, HINT_CHARS)}…` };
}

/** Starts the organization's event scan from now, so a first subscription is not flooded with history. */
async function startCursor(organizationId: string, now: Date): Promise<void> {
	await db.insert(webhookCursors).values({ organizationId, scannedUntil: now }).onConflictDoNothing();
}

/** The signing secret is returned this once; afterwards only its first characters are shown. */
export async function createEndpoint(
	organizationId: string,
	input: EndpointInput,
	userId: string | null,
	deps: EndpointDeps = {},
	now = new Date(),
): Promise<{ endpoint: EndpointSummary; secret: string }> {
	const [{ count }] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(webhookEndpoints)
		.where(eq(webhookEndpoints.organizationId, organizationId));
	if (count >= MAX_ENDPOINTS_PER_ORG) throw new WebhookSetupError("limit");
	const events = checkedEvents(input.events);
	const [url, brandIds] = await Promise.all([
		checkedUrl(input.url, deps),
		checkedBrands(organizationId, input.brandIds),
	]);
	const { secret, sealed, hint } = newSecret();
	const [row] = await db
		.insert(webhookEndpoints)
		.values({
			organizationId,
			label: input.label.trim().slice(0, MAX_LABEL),
			url,
			secretSealed: sealed,
			secretHint: hint,
			events,
			brandIds,
			createdByUserId: userId,
		})
		.returning();
	await startCursor(organizationId, now);
	return { endpoint: summarizeEndpoint(row), secret };
}

export async function listEndpoints(organizationId: string): Promise<EndpointSummary[]> {
	const rows = await db
		.select()
		.from(webhookEndpoints)
		.where(eq(webhookEndpoints.organizationId, organizationId))
		.orderBy(webhookEndpoints.createdAt);
	return rows.map(summarizeEndpoint);
}

/** Scoped to the organization: another organization's id reads as missing. */
export async function getEndpoint(organizationId: string, endpointId: string): Promise<WebhookEndpoint> {
	const [row] = await db
		.select()
		.from(webhookEndpoints)
		.where(and(eq(webhookEndpoints.id, endpointId), eq(webhookEndpoints.organizationId, organizationId)))
		.limit(1);
	if (!row) throw new WebhookSetupError("not-found");
	return row;
}

export interface EndpointChange {
	label?: string;
	url?: string;
	events?: readonly string[];
	brandIds?: readonly string[];
	enabled?: boolean;
}

export async function updateEndpoint(
	organizationId: string,
	endpointId: string,
	change: EndpointChange,
	deps: EndpointDeps = {},
): Promise<EndpointSummary> {
	await getEndpoint(organizationId, endpointId);
	const set: Partial<typeof webhookEndpoints.$inferInsert> = {};
	if (change.label !== undefined) set.label = change.label.trim().slice(0, MAX_LABEL);
	if (change.url !== undefined) set.url = await checkedUrl(change.url, deps);
	if (change.events !== undefined) set.events = checkedEvents(change.events);
	if (change.brandIds !== undefined) set.brandIds = await checkedBrands(organizationId, change.brandIds);
	if (change.enabled !== undefined) {
		set.enabled = change.enabled;
		// Turning it back on is the owner saying the address works again.
		if (change.enabled) Object.assign(set, { consecutiveFailures: 0, disabledAt: null, disabledReason: null });
	}
	const [row] = await db
		.update(webhookEndpoints)
		.set(set)
		.where(and(eq(webhookEndpoints.id, endpointId), eq(webhookEndpoints.organizationId, organizationId)))
		.returning();
	return summarizeEndpoint(row);
}

export async function rotateEndpointSecret(organizationId: string, endpointId: string): Promise<{ secret: string }> {
	await getEndpoint(organizationId, endpointId);
	const { secret, sealed, hint } = newSecret();
	await db
		.update(webhookEndpoints)
		.set({ secretSealed: sealed, secretHint: hint })
		.where(and(eq(webhookEndpoints.id, endpointId), eq(webhookEndpoints.organizationId, organizationId)));
	return { secret };
}

export async function deleteEndpoint(organizationId: string, endpointId: string): Promise<void> {
	const removed = await db
		.delete(webhookEndpoints)
		.where(and(eq(webhookEndpoints.id, endpointId), eq(webhookEndpoints.organizationId, organizationId)))
		.returning({ id: webhookEndpoints.id });
	if (removed.length === 0) throw new WebhookSetupError("not-found");
}

export interface DeliveryLogEntry {
	id: string;
	endpointId: string;
	eventType: string;
	status: WebhookDeliveryStatus;
	attempts: number;
	nextAttemptAt: string | null;
	lastStatusCode: number | null;
	lastError: string | null;
	lastAttemptAt: string | null;
	createdAt: string;
}

export async function listWebhookDeliveries(organizationId: string, endpointId?: string): Promise<DeliveryLogEntry[]> {
	const rows = await db
		.select({ delivery: webhookDeliveries })
		.from(webhookDeliveries)
		.innerJoin(webhookEndpoints, eq(webhookEndpoints.id, webhookDeliveries.endpointId))
		.where(
			and(
				eq(webhookEndpoints.organizationId, organizationId),
				endpointId ? eq(webhookDeliveries.endpointId, endpointId) : undefined,
			),
		)
		.orderBy(desc(webhookDeliveries.createdAt))
		.limit(DELIVERIES_LISTED);
	return rows.map(({ delivery }) => ({
		id: delivery.id,
		endpointId: delivery.endpointId,
		eventType: delivery.eventType,
		status: delivery.status,
		attempts: delivery.attempts,
		nextAttemptAt: iso(delivery.nextAttemptAt),
		lastStatusCode: delivery.lastStatusCode,
		lastError: delivery.lastError,
		lastAttemptAt: iso(delivery.lastAttemptAt),
		createdAt: delivery.createdAt.toISOString(),
	}));
}

/** Puts a failed delivery back in the queue, now. Its endpoint must belong to the organization. */
export async function redeliver(organizationId: string, deliveryId: string, now = new Date()): Promise<void> {
	const [row] = await db
		.select({ id: webhookDeliveries.id })
		.from(webhookDeliveries)
		.innerJoin(webhookEndpoints, eq(webhookEndpoints.id, webhookDeliveries.endpointId))
		.where(
			and(
				eq(webhookDeliveries.id, deliveryId),
				eq(webhookEndpoints.organizationId, organizationId),
				eq(webhookDeliveries.status, "failed"),
				isNotNull(webhookDeliveries.eventId),
			),
		)
		.limit(1);
	if (!row) throw new WebhookSetupError("not-found");
	await db
		.update(webhookDeliveries)
		.set({ status: "pending", attempts: 0, nextAttemptAt: now })
		.where(eq(webhookDeliveries.id, row.id));
}
