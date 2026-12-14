/** CSV exports for the accountant: the event journal over a period, and the subscriptions as they stand. */

import { and, asc, eq, gte, lt } from "drizzle-orm";
import { db } from "../db/db";
import { organization } from "../db/schema";
import { billingEvents } from "../db/schema-billing";
import { hasKnownPrice, intervalKey, loadSubscriptions, type SubscriptionRow } from "./dashboard";
import { eventsInMode, type LivemodeFilter } from "./events";
import { minorToDecimalString, subscriptionMonthly } from "./metrics";

const MAX_EXPORT_ROWS = 50_000;

/** First characters that make a spreadsheet run a cell as a formula. */
const FORMULA_STARTS = new Set(["=", "+", "-", "@", "\t", "\r"]);
const QUOTED_CHARACTERS = ['"', ",", ";", "\n", "\r"];

export function csvCell(value: string | number | boolean | null | undefined): string {
	if (value === null || value === undefined) return "";
	const text = String(value);
	const formula = typeof value === "string" && FORMULA_STARTS.has(text.charAt(0)) && !Number.isFinite(Number(text));
	const safe = formula ? `'${text}` : text;
	return QUOTED_CHARACTERS.some((character) => safe.includes(character)) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function toCsv(header: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null>>) {
	return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}

const money = (amount: number | null, currency: string | null) =>
	amount === null || !currency ? "" : minorToDecimalString(amount, currency);

export async function eventsCsv(from: Date, to: Date, livemode: LivemodeFilter = null): Promise<string> {
	const rows = await db
		.select({ event: billingEvents, orgName: organization.name })
		.from(billingEvents)
		.leftJoin(organization, eq(organization.id, billingEvents.organizationId))
		.where(and(gte(billingEvents.stripeCreatedAt, from), lt(billingEvents.stripeCreatedAt, to), eventsInMode(livemode)))
		.orderBy(asc(billingEvents.stripeCreatedAt))
		.limit(MAX_EXPORT_ROWS);
	return toCsv(
		[
			"stripe_created_at",
			"received_at",
			"stripe_event_id",
			"type",
			"mode",
			"object_id",
			"invoice_number",
			"stripe_customer_id",
			"stripe_subscription_id",
			"organization_id",
			"organization_name",
			"amount",
			"amount_minor",
			"currency",
			"object_status",
			"processing_status",
			"source",
		],
		rows.map(({ event, orgName }) => [
			event.stripeCreatedAt.toISOString(),
			event.receivedAt.toISOString(),
			event.stripeEventId,
			event.type,
			event.livemode ? "live" : "test",
			event.objectId,
			event.details.invoiceNumber ?? null,
			event.stripeCustomerId,
			event.stripeSubscriptionId,
			event.organizationId,
			orgName,
			money(event.amount, event.currency),
			event.amount,
			event.currency?.toUpperCase() ?? null,
			event.details.status ?? null,
			event.status,
			event.source,
		]),
	);
}

const modeOf = (livemode: boolean | undefined) => {
	if (livemode === undefined) return null;
	return livemode ? "live" : "test";
};

const iso = (date: Date | null) => date?.toISOString() ?? null;

function subscriptionLine(row: SubscriptionRow, now: Date) {
	const monthly =
		row.price && hasKnownPrice(row)
			? Math.round(
					subscriptionMonthly(
						{
							status: row.status,
							currency: row.price.currency,
							lines: row.price.lines,
							discounts: row.price.discounts,
						},
						now,
					),
				)
			: null;
	return [
		row.organizationId,
		row.organizationName,
		row.plan,
		intervalKey(row.billingInterval),
		row.status,
		row.stripeCustomerId,
		row.stripeSubscriptionId,
		row.price?.currency.toUpperCase() ?? null,
		money(monthly, row.price?.currency ?? null),
		iso(row.price?.startedAt ?? null),
		iso(row.periodEnd),
		iso(row.trialEnd),
		row.cancelAtPeriodEnd,
		iso(row.endedAt),
		modeOf(row.price?.livemode),
	];
}

export async function subscriptionsCsv(now = new Date(), livemode: LivemodeFilter = null): Promise<string> {
	const rows = await loadSubscriptions(undefined, livemode);
	return toCsv(
		[
			"organization_id",
			"organization_name",
			"plan",
			"interval",
			"status",
			"stripe_customer_id",
			"stripe_subscription_id",
			"currency",
			"monthly_recurring_amount",
			"started_at",
			"current_period_end",
			"trial_end",
			"cancel_at_period_end",
			"ended_at",
			"mode",
		],
		rows.map((row) => subscriptionLine(row, now)),
	);
}
