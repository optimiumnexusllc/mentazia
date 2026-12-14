/**
 * /admin/billing/suivi for the instance's administrators: recurring revenue, dunning, disputes and the Stripe
 * event journal. Every function takes the caller's session and refuses anyone but an instance administrator.
 */

import { billingEmailConfigured, currentLivemode, stripeMode } from "@workspace/deployment/billing/tracking";
import { BackfillAlreadyRunningError } from "@workspace/lib/billing/backfill";
import {
	type BillingDashboard,
	billingDashboard,
	hasKnownPrice,
	loadSubscriptions,
} from "@workspace/lib/billing/dashboard";
import { type BillingEventView, eventsInMode, organizationEvents, toEventView } from "@workspace/lib/billing/events";
import { eventsCsv, subscriptionsCsv } from "@workspace/lib/billing/exports";
import { REVENUE_STATUSES, stripeCustomerUrl, subscriptionMonthly } from "@workspace/lib/billing/metrics";
import { db } from "@workspace/lib/db/db";
import { organization } from "@workspace/lib/db/schema";
import { billingEvents } from "@workspace/lib/db/schema-billing";
import { and, desc, eq, like, lt, type SQL } from "drizzle-orm";
import { isAdmin } from "@/lib/auth/helpers";

type Session = { user: { id: string; email?: unknown; [key: string]: unknown } };

export function assertBillingAdmin(session: Session): void {
	if (!isAdmin(session)) throw new Error("Unauthorized: Admin access required");
}

export interface SuiviView {
	dashboard: BillingDashboard;
	/** The mode of the server's key; every figure covers that mode only. */
	mode: "test" | "live" | null;
	/** Without Resend, neither operator alerts nor customer dunning e-mails go out. */
	emailConfigured: boolean;
}

export async function suiviView(session: Session, now = new Date()): Promise<SuiviView> {
	assertBillingAdmin(session);
	const emailConfigured = billingEmailConfigured();
	if (!emailConfigured) {
		console.warn(
			"[billing] RESEND_API_KEY or RESEND_FROM_EMAIL missing: billing alerts and dunning e-mails are not sent",
		);
	}
	return { dashboard: await billingDashboard(now, currentLivemode()), mode: stripeMode(), emailConfigured };
}

export interface JournalFilter {
	/** A Stripe event type or its family: "invoice." matches every invoice event. */
	type?: string;
	status?: "processed" | "failed" | "ignored";
	/** Receipt time of the last row already shown, for the next page. */
	before?: string;
	limit?: number;
}

const JOURNAL_PAGE = 100;

export async function journal(session: Session, filter: JournalFilter): Promise<BillingEventView[]> {
	assertBillingAdmin(session);
	const conditions: SQL[] = [];
	if (filter.type)
		conditions.push(like(billingEvents.type, `${filter.type.replaceAll("%", "").replaceAll("_", "\\_")}%`));
	if (filter.status) conditions.push(eq(billingEvents.status, filter.status));
	const mode = eventsInMode(currentLivemode());
	if (mode) conditions.push(mode);
	if (filter.before) conditions.push(lt(billingEvents.receivedAt, new Date(filter.before)));
	const rows = await db
		.select()
		.from(billingEvents)
		.where(conditions.length ? and(...conditions) : undefined)
		.orderBy(desc(billingEvents.receivedAt))
		.limit(Math.min(filter.limit ?? JOURNAL_PAGE, JOURNAL_PAGE));
	return rows.map(toEventView);
}

export interface CustomerSubscription {
	plan: string;
	status: string;
	interval: string | null;
	currency: string | null;
	monthly: number | null;
	periodEnd: string | null;
	trialEnd: string | null;
	cancelAtPeriodEnd: boolean;
	endedAt: string | null;
	stripeSubscriptionId: string | null;
}

export interface CustomerView {
	organizationId: string;
	name: string;
	slug: string;
	stripeCustomerId: string | null;
	stripeUrl: string | null;
	livemode: boolean;
	subscriptions: CustomerSubscription[];
	events: BillingEventView[];
}

const iso = (date: Date | null | undefined) => date?.toISOString() ?? null;

export async function customerView(session: Session, organizationId: string, now = new Date()): Promise<CustomerView> {
	assertBillingAdmin(session);
	const [org] = await db.select().from(organization).where(eq(organization.id, organizationId)).limit(1);
	if (!org) throw new Error("Organization not found");
	const livemode = currentLivemode();
	const [rows, events] = await Promise.all([
		loadSubscriptions(organizationId, livemode),
		organizationEvents(organizationId, livemode),
	]);
	const customerId =
		org.stripeCustomerId ?? rows.find((row) => row.stripeCustomerId)?.stripeCustomerId ?? events[0]?.stripeCustomerId;
	const shownLivemode = livemode ?? rows.find((row) => row.price)?.price?.livemode ?? events[0]?.livemode ?? false;
	return {
		organizationId: org.id,
		name: org.name,
		slug: org.slug,
		stripeCustomerId: customerId ?? null,
		stripeUrl: customerId ? stripeCustomerUrl(customerId, shownLivemode) : null,
		livemode: shownLivemode,
		subscriptions: rows.map((row) => ({
			plan: row.plan,
			status: row.status,
			interval: row.billingInterval,
			currency: row.price?.currency ?? null,
			monthly:
				row.price && hasKnownPrice(row) && REVENUE_STATUSES.has(row.status)
					? Math.round(subscriptionMonthly({ ...row.price, status: row.status }, now))
					: null,
			periodEnd: iso(row.periodEnd),
			trialEnd: iso(row.trialEnd),
			cancelAtPeriodEnd: row.cancelAtPeriodEnd,
			endedAt: iso(row.endedAt),
			stripeSubscriptionId: row.stripeSubscriptionId,
		})),
		events,
	};
}

export type BackfillOutcome = { ok: true; runId: string } | { ok: false; reason: "running" | "no-key" };

/** Starts a catch-up run (atomically: one at a time) and hands it to the worker; `start` returns the run id. */
export async function backfill(
	session: Session,
	start: (requestedBy: string) => Promise<string>,
): Promise<BackfillOutcome> {
	assertBillingAdmin(session);
	if (!stripeMode()) return { ok: false, reason: "no-key" };
	const requestedBy = typeof session.user.email === "string" ? session.user.email : session.user.id;
	try {
		return { ok: true, runId: await start(requestedBy) };
	} catch (error) {
		if (error instanceof BackfillAlreadyRunningError) return { ok: false, reason: "running" };
		throw error;
	}
}

export type ExportKind = "events" | "subscriptions";

export async function exportCsv(
	session: Session,
	kind: ExportKind,
	range: { from: Date; to: Date },
): Promise<{ filename: string; csv: string }> {
	assertBillingAdmin(session);
	const day = (date: Date) => date.toISOString().slice(0, "yyyy-mm-dd".length);
	const livemode = currentLivemode();
	if (kind === "subscriptions") {
		return {
			filename: `mentazia-abonnements-${day(new Date())}.csv`,
			csv: await subscriptionsCsv(new Date(), livemode),
		};
	}
	return {
		filename: `mentazia-evenements-stripe-${day(range.from)}-${day(range.to)}.csv`,
		csv: await eventsCsv(range.from, range.to, livemode),
	};
}
