/**
 * "Catch up from Stripe": reads the last 30 days of events through the API (Stripe keeps no more) and writes those
 * the webhook missed. Re-running it adds nothing new, since each Stripe event id is stored once.
 */

import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { db } from "../db/db";
import { subscription } from "../db/schema";
import { billingBackfillRuns, billingSubscriptionPrices } from "../db/schema-billing";
import { organizationForCustomer, safeError, saveSubscriptionFacts, type TrackDeps, trackStripeEvent } from "./events";
import { type StripeEventLike, subscriptionFacts, TRACKED_EVENT_TYPES } from "./extract";
import { REVENUE_STATUSES } from "./metrics";

const DAY_MS = 86_400_000;
const MS_PER_SECOND = 1000;
export const BACKFILL_DAYS = 30;
/** A guard against an account so busy that one click would read for minutes. */
const MAX_EVENTS = 5000;
const MAX_SUBSCRIPTION_READS = 200;
const MS_PER_MINUTE = 60_000;
const RUN_LOCK_MINUTES = 10;
const RUN_LOCK_MS = RUN_LOCK_MINUTES * MS_PER_MINUTE;

export interface EventPage {
	data: StripeEventLike[];
	has_more: boolean;
}

export interface BackfillClient extends TrackDeps {
	listEvents: (params: {
		created: { gte: number };
		types: string[];
		limit: number;
		starting_after?: string;
	}) => Promise<EventPage>;
}

export interface BackfillResult {
	runId: string;
	read: number;
	inserted: number;
	failed: number;
	subscriptionsSynced: number;
	truncated: boolean;
}

export class BackfillAlreadyRunningError extends Error {
	constructor() {
		super("A catch-up from Stripe is already running");
	}
}

const PAGE_SIZE = 100;

async function readPages(
	client: BackfillClient,
	createdGte: number,
	collected: readonly StripeEventLike[],
	startingAfter?: string,
): Promise<{ events: StripeEventLike[]; truncated: boolean }> {
	const page = await client.listEvents({
		created: { gte: createdGte },
		types: [...TRACKED_EVENT_TYPES],
		limit: PAGE_SIZE,
		...(startingAfter ? { starting_after: startingAfter } : {}),
	});
	const events = [...collected, ...page.data];
	const last = page.data.at(-1);
	if (!page.has_more || !last) return { events, truncated: false };
	if (events.length >= MAX_EVENTS) return { events, truncated: true };
	return readPages(client, createdGte, events, last.id);
}

function readEvents(client: BackfillClient, since: Date) {
	return readPages(client, Math.floor(since.getTime() / MS_PER_SECOND), []);
}

/** Subscriptions the app counts on whose price the journal does not know, read once from Stripe. */
async function syncMissingPrices(client: BackfillClient): Promise<number> {
	if (!client.retrieveSubscription) return 0;
	const missing = await db
		.select({ id: subscription.stripeSubscriptionId, customer: subscription.stripeCustomerId })
		.from(subscription)
		.leftJoin(
			billingSubscriptionPrices,
			eq(billingSubscriptionPrices.stripeSubscriptionId, subscription.stripeSubscriptionId),
		)
		.where(
			and(
				inArray(subscription.status, [...REVENUE_STATUSES, "trialing"]),
				isNull(billingSubscriptionPrices.stripeSubscriptionId),
			),
		)
		.limit(MAX_SUBSCRIPTION_READS);
	const retrieve = client.retrieveSubscription;
	const synced = await missing.reduce(async (countPromise, row) => {
		const count = await countPromise;
		if (!row.id) return count;
		const facts = subscriptionFacts(await retrieve(row.id));
		if (!facts) return count;
		await saveSubscriptionFacts(facts, new Date(), await organizationForCustomer(row.customer, row.id));
		return count + 1;
	}, Promise.resolve(0));
	return synced;
}

async function startRun(requestedBy: string, now: Date): Promise<string> {
	const [running] = await db
		.select({ id: billingBackfillRuns.id })
		.from(billingBackfillRuns)
		.where(
			and(
				isNull(billingBackfillRuns.finishedAt),
				gt(billingBackfillRuns.startedAt, new Date(now.getTime() - RUN_LOCK_MS)),
			),
		)
		.orderBy(desc(billingBackfillRuns.startedAt))
		.limit(1);
	if (running) throw new BackfillAlreadyRunningError();
	const [run] = await db.insert(billingBackfillRuns).values({ requestedBy, startedAt: now }).returning();
	if (!run) throw new Error("could not record the catch-up run");
	return run.id;
}

export async function backfillFromStripe(
	client: BackfillClient,
	requestedBy: string,
	now = new Date(),
): Promise<BackfillResult> {
	const runId = await startRun(requestedBy, now);
	try {
		const { events, truncated } = await readEvents(client, new Date(now.getTime() - BACKFILL_DAYS * DAY_MS));
		const chronological = [...events].sort((a, b) => a.created - b.created);
		const results = await chronological.reduce(
			async (previous, event) => [...(await previous), await trackStripeEvent(event, "backfill", client)],
			Promise.resolve([] as Awaited<ReturnType<typeof trackStripeEvent>>[]),
		);
		const subscriptionsSynced = await syncMissingPrices(client);
		const result = {
			runId,
			read: events.length,
			inserted: results.filter((entry) => entry.inserted).length,
			failed: results.filter((entry) => entry.status === "failed").length,
			subscriptionsSynced,
			truncated,
		};
		await db
			.update(billingBackfillRuns)
			.set({ finishedAt: new Date(), read: result.read, inserted: result.inserted, subscriptionsSynced })
			.where(eq(billingBackfillRuns.id, runId));
		return result;
	} catch (error) {
		await db
			.update(billingBackfillRuns)
			.set({ finishedAt: new Date(), error: safeError(error) })
			.where(eq(billingBackfillRuns.id, runId));
		throw error;
	}
}
