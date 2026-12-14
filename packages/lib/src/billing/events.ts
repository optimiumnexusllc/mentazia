/**
 * The Stripe event journal: one row per Stripe event id, written by the webhook and by the catch-up from the API.
 * Writing it must never fail the webhook, so callers wrap `trackStripeEvent` and only log what it throws.
 */

import { and, asc, desc, eq, gt, isNotNull, type SQL, sql } from "drizzle-orm";
import { db } from "../db/db";
import { organization, subscription } from "../db/schema";
import {
	type BillingEventSource,
	type BillingEventStatus,
	billingEvents,
	billingSubscriptionPrices,
} from "../db/schema-billing";
import {
	extractEvent,
	isTrackedEventType,
	type StripeEventLike,
	type SubscriptionFacts,
	subscriptionFacts,
} from "./extract";

/** The Stripe mode whose data a figure covers (`livemode` of the server's key), or null for both. */
export type LivemodeFilter = boolean | null;

export const eventsInMode = (livemode: LivemodeFilter): SQL | undefined =>
	livemode === null ? undefined : eq(billingEvents.livemode, livemode);

const ERROR_MAX_LENGTH = 500;
const MS_PER_SECOND = 1000;
const DEFAULT_LAST_EVENTS = 20;
const DEFAULT_ORG_EVENTS = 200;
// Stripe keys and signing secrets: matches "sk_live_51Hx" and "whsec_abc", not "sku_basic".
const SECRET_PATTERN = /\b(sk|rk|whsec|pk)_(live|test)?_?[A-Za-z0-9]+/g;

/** Errors are shown in the console; keys never are. */
export function safeError(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return message.replace(SECRET_PATTERN, "[redacted]").slice(0, ERROR_MAX_LENGTH);
}

export interface TrackDeps {
	/**
	 * Reads a subscription again with its prices' currency options and its discounts' coupons expanded, when the
	 * event lacks what its cost in the subscription's currency needs.
	 */
	retrieveSubscription?: (id: string) => Promise<object>;
	/** The customer behind a charge, for a dispute whose charge came as a bare id. */
	chargeCustomer?: (chargeId: string) => Promise<string | null>;
}

export interface TrackResult {
	/** False when this Stripe event id was already in the journal: nothing was done again. */
	inserted: boolean;
	id: string;
	type: string;
	status: BillingEventStatus;
	organizationId: string | null;
}

export async function organizationForCustomer(
	customerId: string | null,
	subscriptionId: string | null,
): Promise<string | null> {
	if (subscriptionId) {
		const [row] = await db
			.select({ id: subscription.referenceId })
			.from(subscription)
			.where(eq(subscription.stripeSubscriptionId, subscriptionId))
			.limit(1);
		if (row) return await existingOrganization(row.id);
	}
	if (!customerId) return null;
	const [org] = await db
		.select({ id: organization.id })
		.from(organization)
		.where(eq(organization.stripeCustomerId, customerId))
		.limit(1);
	if (org) return org.id;
	const [row] = await db
		.select({ id: subscription.referenceId })
		.from(subscription)
		.where(eq(subscription.stripeCustomerId, customerId))
		.limit(1);
	return row ? await existingOrganization(row.id) : null;
}

/** A subscription's reference can be a user (personal plans), which has no organization row. */
async function existingOrganization(id: string): Promise<string | null> {
	const [row] = await db.select({ id: organization.id }).from(organization).where(eq(organization.id, id)).limit(1);
	return row?.id ?? null;
}

/**
 * Stores what a subscription costs; an older event never overwrites what a newer one said. Events are dated to the
 * second, so two in the same second apply in arrival order; a read from the API is dated when it was made.
 */
export async function saveSubscriptionFacts(
	facts: SubscriptionFacts,
	observedAt: Date,
	organizationId: string | null,
): Promise<void> {
	const values = {
		stripeSubscriptionId: facts.stripeSubscriptionId,
		stripeCustomerId: facts.stripeCustomerId,
		organizationId,
		status: facts.status,
		currency: facts.currency,
		lines: facts.lines,
		discounts: facts.discounts,
		startedAt: facts.startedAt,
		trialEnd: facts.trialEnd,
		currentPeriodEnd: facts.currentPeriodEnd,
		cancelAtPeriodEnd: facts.cancelAtPeriodEnd,
		endedAt: facts.endedAt,
		livemode: facts.livemode,
		sourceCreatedAt: observedAt,
		updatedAt: new Date(),
	};
	const { stripeSubscriptionId: _id, ...update } = values;
	await db
		.insert(billingSubscriptionPrices)
		.values(values)
		.onConflictDoUpdate({
			target: billingSubscriptionPrices.stripeSubscriptionId,
			set: update,
			setWhere: sql`${billingSubscriptionPrices.sourceCreatedAt} <= ${observedAt}`,
		});
}

/** The facts and the time they hold for: the event's, or now when the subscription had to be read again. */
async function subscriptionFactsFor(
	event: StripeEventLike,
	deps: TrackDeps,
): Promise<{ facts: SubscriptionFacts; at: Date } | null> {
	const facts = subscriptionFacts(event.data.object);
	if (!facts) return null;
	const eventAt = new Date(event.created * MS_PER_SECOND);
	if (!facts.incomplete || !deps.retrieveSubscription) return { facts, at: eventAt };
	const readAt = new Date();
	const fresh = subscriptionFacts(await deps.retrieveSubscription(facts.stripeSubscriptionId));
	return fresh ? { facts: fresh, at: readAt } : { facts, at: eventAt };
}

/** The work done for an event beyond writing it down; throwing marks the row failed, nothing else. */
async function applyEvent(event: StripeEventLike, organizationId: string | null, deps: TrackDeps): Promise<void> {
	if (!event.type.startsWith("customer.subscription.")) return;
	const found = await subscriptionFactsFor(event, deps);
	if (found) await saveSubscriptionFacts(found.facts, found.at, organizationId);
}

async function resolveCustomer(extracted: ReturnType<typeof extractEvent>, deps: TrackDeps): Promise<string | null> {
	if (extracted.stripeCustomerId || !extracted.details.chargeId || !deps.chargeCustomer) {
		return extracted.stripeCustomerId;
	}
	try {
		return await deps.chargeCustomer(extracted.details.chargeId);
	} catch {
		return null;
	}
}

/**
 * Writes the event once and applies it. A second delivery of the same id (Stripe retries, the catch-up) changes
 * nothing, unless the first attempt failed: then the work is tried again.
 */
export async function trackStripeEvent(
	event: StripeEventLike,
	source: BillingEventSource,
	deps: TrackDeps = {},
): Promise<TrackResult> {
	const extracted = extractEvent(event);
	const stripeCustomerId = await resolveCustomer(extracted, deps);
	const organizationId = await organizationForCustomer(stripeCustomerId, extracted.stripeSubscriptionId);
	const initialStatus: BillingEventStatus = isTrackedEventType(event.type) ? "processed" : "ignored";
	const [inserted] = await db
		.insert(billingEvents)
		.values({ ...extracted, stripeCustomerId, organizationId, status: initialStatus, source })
		.onConflictDoNothing({ target: billingEvents.stripeEventId })
		.returning({ id: billingEvents.id });

	const [row] = inserted
		? [{ id: inserted.id, status: initialStatus }]
		: await db
				.select({ id: billingEvents.id, status: billingEvents.status })
				.from(billingEvents)
				.where(eq(billingEvents.stripeEventId, event.id))
				.limit(1);
	if (!row) throw new Error(`billing event ${event.id} vanished`);
	if (!inserted && row.status !== "failed") {
		return { inserted: false, id: row.id, type: event.type, status: row.status, organizationId };
	}

	const error = await applyEvent(event, organizationId, deps).then(
		() => null,
		(cause: unknown) => safeError(cause),
	);
	const status: BillingEventStatus = error === null ? initialStatus : "failed";
	if (!inserted || status === "failed") {
		await db.update(billingEvents).set({ status, error }).where(eq(billingEvents.id, row.id));
	}
	return { inserted: Boolean(inserted), id: row.id, type: event.type, status, organizationId };
}

export interface BillingEventView {
	id: string;
	stripeEventId: string;
	type: string;
	livemode: boolean;
	objectType: string | null;
	objectId: string | null;
	stripeCustomerId: string | null;
	organizationId: string | null;
	amount: number | null;
	currency: string | null;
	status: BillingEventStatus;
	error: string | null;
	source: BillingEventSource;
	stripeCreatedAt: string;
	receivedAt: string;
}

const VIEW_COLUMNS = {
	id: billingEvents.id,
	stripeEventId: billingEvents.stripeEventId,
	type: billingEvents.type,
	livemode: billingEvents.livemode,
	objectType: billingEvents.objectType,
	objectId: billingEvents.objectId,
	stripeCustomerId: billingEvents.stripeCustomerId,
	organizationId: billingEvents.organizationId,
	amount: billingEvents.amount,
	currency: billingEvents.currency,
	status: billingEvents.status,
	error: billingEvents.error,
	source: billingEvents.source,
	stripeCreatedAt: billingEvents.stripeCreatedAt,
	receivedAt: billingEvents.receivedAt,
};

type ViewRow = Omit<BillingEventView, "stripeCreatedAt" | "receivedAt"> & { stripeCreatedAt: Date; receivedAt: Date };

export const toEventView = (row: ViewRow): BillingEventView => ({
	...row,
	stripeCreatedAt: row.stripeCreatedAt.toISOString(),
	receivedAt: row.receivedAt.toISOString(),
});

const MAX_LIST = 500;

/** The latest events received, newest first: what the configuration page shows to prove the webhook works. */
export async function lastBillingEvents(
	limit = DEFAULT_LAST_EVENTS,
	livemode: LivemodeFilter = null,
): Promise<BillingEventView[]> {
	const rows = await db
		.select(VIEW_COLUMNS)
		.from(billingEvents)
		.where(eventsInMode(livemode))
		.orderBy(desc(billingEvents.receivedAt))
		.limit(Math.min(Math.max(1, Math.floor(limit)), MAX_LIST));
	return rows.map(toEventView);
}

export async function organizationEvents(
	organizationId: string,
	livemode: LivemodeFilter = null,
	limit = DEFAULT_ORG_EVENTS,
): Promise<BillingEventView[]> {
	const rows = await db
		.select(VIEW_COLUMNS)
		.from(billingEvents)
		.where(and(eq(billingEvents.organizationId, organizationId), eventsInMode(livemode)))
		.orderBy(desc(billingEvents.stripeCreatedAt))
		.limit(Math.min(limit, MAX_LIST));
	return rows.map(toEventView);
}

/** When the last event came in through the webhook (the catch-up does not prove the webhook works). */
export async function lastWebhookEventAt(livemode: LivemodeFilter = null): Promise<Date | null> {
	const [row] = await db
		.select({
			at: sql<Date | null>`max(${billingEvents.receivedAt})`.mapWith((value) => (value ? new Date(value) : null)),
		})
		.from(billingEvents)
		.where(and(eq(billingEvents.source, "webhook"), eventsInMode(livemode)));
	return row?.at ?? null;
}

/** Invoices whose payment failed since `since`, each once however many attempts failed, oldest failure first. */
export async function failedInvoicesSince(since: Date, livemode: LivemodeFilter): Promise<string[]> {
	const rows = await db
		.select({ invoiceId: billingEvents.objectId, first: sql<Date>`min(${billingEvents.stripeCreatedAt})` })
		.from(billingEvents)
		.where(
			and(
				eq(billingEvents.type, "invoice.payment_failed"),
				gt(billingEvents.stripeCreatedAt, since),
				isNotNull(billingEvents.objectId),
				eventsInMode(livemode),
			),
		)
		.groupBy(billingEvents.objectId)
		.orderBy(asc(sql`min(${billingEvents.stripeCreatedAt})`), asc(billingEvents.objectId));
	return rows.flatMap((row) => (row.invoiceId ? [row.invoiceId] : []));
}
