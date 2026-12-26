import { randomUUID } from "node:crypto";
import { alertsFor } from "@workspace/lib/billing/alerts";
import { BackfillAlreadyRunningError, type BackfillClient, backfillFromStripe } from "@workspace/lib/billing/backfill";
import { billingDashboard } from "@workspace/lib/billing/dashboard";
import { lastBillingEvents, trackStripeEvent } from "@workspace/lib/billing/events";
import type { StripeEventLike } from "@workspace/lib/billing/extract";
import { db } from "@workspace/lib/db/db";
import { organization, subscription } from "@workspace/lib/db/schema";
import {
	billingAlerts,
	billingBackfillRuns,
	billingEvents,
	billingSubscriptionPrices,
} from "@workspace/lib/db/schema-billing";
import { eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start/server", () => ({
	getRequest: () => ({ method: "GET" }),
	getRequestHeaders: () => new Headers(),
}));
vi.mock("@/lib/auth/server", () => ({ auth: {} }));

const { checkBillingAlerts, onStripeEvent } = await import("@workspace/deployment/billing/tracking");
const { webhookHarness } = await import("../../../../../packages/deployment/src/billing/__tests__/webhook-harness");
const suivi = await import("@/server/billing-suivi");

const RUN = randomUUID().slice(0, 8);
const id = (prefix: string) => `${prefix}_${RUN}_${randomUUID().slice(0, 6)}`;
const NOW = new Date();
const unix = (date: Date) => Math.floor(date.getTime() / 1000);
const DAY = 86_400_000;

const ADMIN_ONLY = "Admin access required";
const ADMIN = { user: { id: "admin-1", email: "ops@example.com", role: "admin" } };
const MEMBER = { user: { id: "member-1", email: "member@example.com", role: "user" } };

function stripeEvent(type: string, object: Record<string, unknown>, at = NOW): StripeEventLike {
	return {
		id: id("evt"),
		type,
		created: unix(at),
		livemode: false,
		api_version: "2026-11-18.endive",
		data: { object },
	};
}

const orgId = `org_${RUN}`;
const customerId = `cus_${RUN}`;
const subscriptionId = `sub_${RUN}`;

async function journalRows(stripeEventId: string) {
	return db.select().from(billingEvents).where(eq(billingEvents.stripeEventId, stripeEventId));
}

beforeAll(async () => {
	vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_integration");
	await db.insert(organization).values({
		id: orgId,
		name: "=Acme, Dakar",
		slug: `acme-${RUN}`,
		createdAt: new Date(),
		stripeCustomerId: customerId,
	});
	await db.insert(subscription).values({
		id: `s_${RUN}`,
		plan: "pro",
		referenceId: orgId,
		stripeCustomerId: customerId,
		stripeSubscriptionId: subscriptionId,
		status: "past_due",
		billingInterval: "month",
		periodStart: new Date(NOW.getTime() - 20 * DAY),
		periodEnd: new Date(NOW.getTime() + 10 * DAY),
	});
});

afterAll(async () => {
	await db.delete(billingEvents).where(like(billingEvents.stripeEventId, `%_${RUN}_%`));
	await db.delete(billingSubscriptionPrices).where(like(billingSubscriptionPrices.stripeSubscriptionId, `%${RUN}%`));
	await db.delete(billingAlerts).where(like(billingAlerts.key, `%${RUN}%`));
	await db
		.delete(billingBackfillRuns)
		.where(inArray(billingBackfillRuns.requestedBy, [`test-${RUN}`, ADMIN.user.email]));
	await db.delete(subscription).where(like(subscription.id, `%${RUN}%`));
	await db.delete(organization).where(eq(organization.id, orgId));
	vi.unstubAllEnvs();
});

describe("the Stripe webhook journal", () => {
	it("writes a signed event once, even when Stripe delivers it again", async () => {
		const harness = webhookHarness((event) => onStripeEvent(event));
		const event = stripeEvent("invoice.paid", {
			object: "invoice",
			id: id("in"),
			customer: customerId,
			customer_email: "billing@acme.example",
			amount_paid: 149_000,
			currency: "xof",
			parent: { type: "subscription_details", subscription_details: { subscription: subscriptionId } },
		});
		const first = await harness.send(event);
		const replay = await harness.send(event);
		expect(first.status).toBe(200);
		expect(replay.status).toBe(200);
		const rows = await journalRows(event.id);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			organizationId: orgId,
			amount: 149_000,
			currency: "xof",
			status: "processed",
			source: "webhook",
		});
		expect(JSON.stringify(rows[0])).not.toContain("billing@acme.example");
		expect((await lastBillingEvents(50)).some((row) => row.stripeEventId === event.id)).toBe(true);
	});

	it("rejects an unsigned or tampered event before anything is written", async () => {
		const harness = webhookHarness((event) => onStripeEvent(event));
		const event = stripeEvent("invoice.paid", { object: "invoice", id: id("in"), amount_paid: 1, currency: "usd" });
		const response = await harness.sendWithSignature(JSON.stringify(event), "t=1,v1=deadbeef");
		expect(response.status).toBe(400);
		expect(await journalRows(event.id)).toHaveLength(0);
	});

	it("answers Stripe 200 when the journal cannot be written", async () => {
		const log = vi.fn();
		const harness = webhookHarness((event) =>
			onStripeEvent(event, { track: () => Promise.reject(new Error("database unavailable")), log }),
		);
		const response = await harness.send(stripeEvent("invoice.payment_failed", { object: "invoice", id: id("in") }));
		expect(response.status).toBe(200);
		expect(log).toHaveBeenCalledTimes(1);
	});

	it("marks an event failed when its follow-up work breaks, and retries it on the next delivery", async () => {
		const event = stripeEvent("customer.subscription.updated", {
			object: "subscription",
			id: `sub_retry_${RUN}`,
			customer: customerId,
			status: "active",
			currency: "eur",
			discounts: ["di_1"],
			items: {
				data: [{ quantity: 1, price: { currency: "eur", unit_amount: 9900, recurring: { interval: "month" } } }],
			},
		});
		const failing = await trackStripeEvent(event, "webhook", {
			retrieveSubscription: () => Promise.reject(new Error("Stripe down for sk_test_secretvalue")),
		});
		expect(failing).toMatchObject({ inserted: true, status: "failed" });
		const [failedRow] = await journalRows(event.id);
		expect(failedRow?.error).toContain("Stripe down");
		expect(failedRow?.error).not.toContain("sk_test_secretvalue");

		const retried = await trackStripeEvent(event, "webhook", {
			retrieveSubscription: async () => ({
				...event.data.object,
				discounts: [{ id: "di_1", source: { coupon: { duration: "forever", percent_off: 50 } } }],
			}),
		});
		expect(retried).toMatchObject({ inserted: false, status: "processed" });
		const [price] = await db
			.select()
			.from(billingSubscriptionPrices)
			.where(eq(billingSubscriptionPrices.stripeSubscriptionId, `sub_retry_${RUN}`));
		expect(price?.discounts).toEqual([{ percentOff: 50, amountOff: null, duration: "forever", end: null }]);
	});

	it("never lets an older subscription event overwrite a newer one", async () => {
		const sub = (status: string, amount: number) => ({
			object: "subscription",
			id: `sub_order_${RUN}`,
			status,
			currency: "usd",
			items: {
				data: [{ quantity: 1, price: { currency: "usd", unit_amount: amount, recurring: { interval: "month" } } }],
			},
		});
		await trackStripeEvent(stripeEvent("customer.subscription.updated", sub("active", 2900), NOW), "webhook");
		await trackStripeEvent(
			stripeEvent("customer.subscription.updated", sub("past_due", 1), new Date(NOW.getTime() - DAY)),
			"backfill",
		);
		const [price] = await db
			.select()
			.from(billingSubscriptionPrices)
			.where(eq(billingSubscriptionPrices.stripeSubscriptionId, `sub_order_${RUN}`));
		expect(price).toMatchObject({ status: "active", lines: [expect.objectContaining({ unitAmount: 2900 })] });
	});
});

describe("catch-up from Stripe", () => {
	it("adds only the events the webhook missed, however often it runs", async () => {
		const known = stripeEvent("invoice.paid", { object: "invoice", id: id("in"), amount_paid: 100, currency: "eur" });
		await trackStripeEvent(known, "webhook");
		const missed = [
			stripeEvent("invoice.payment_failed", {
				object: "invoice",
				id: id("in"),
				customer: customerId,
				amount_due: 149_000,
				currency: "xof",
				attempt_count: 1,
				next_payment_attempt: unix(new Date(NOW.getTime() + 3 * DAY)),
				parent: { type: "subscription_details", subscription_details: { subscription: subscriptionId } },
			}),
			stripeEvent("charge.refunded", {
				object: "charge",
				id: id("ch"),
				customer: customerId,
				amount: 9900,
				amount_refunded: 4000,
				currency: "eur",
			}),
		];
		const pages = [
			{ data: [missed[1], known] as StripeEventLike[], has_more: true },
			{ data: [missed[0]] as StripeEventLike[], has_more: false },
		];
		const listEvents = vi.fn(async (params: { starting_after?: string }) =>
			params.starting_after ? pages[1] : pages[0],
		);
		const client: BackfillClient = {
			listEvents: listEvents as BackfillClient["listEvents"],
			retrieveSubscription: async () => ({
				object: "subscription",
				id: subscriptionId,
				customer: customerId,
				status: "past_due",
				currency: "xof",
				start_date: unix(new Date(NOW.getTime() - 60 * DAY)),
				items: {
					data: [{ quantity: 1, price: { currency: "xof", unit_amount: 149_000, recurring: { interval: "month" } } }],
				},
			}),
		};

		const first = await backfillFromStripe(client, `test-${RUN}`);
		expect(first).toMatchObject({ read: 3, inserted: 2, failed: 0, truncated: false });
		expect(first.subscriptionsSynced).toBeGreaterThanOrEqual(1);
		expect(listEvents.mock.calls[0]?.[0]).toMatchObject({
			limit: 100,
			types: expect.arrayContaining(["invoice.paid"]),
		});

		const second = await backfillFromStripe(client, `test-${RUN}`);
		expect(second).toMatchObject({ read: 3, inserted: 0 });
		for (const event of [known, ...missed]) expect(await journalRows(event.id)).toHaveLength(1);
		expect((await journalRows(missed[0]?.id ?? ""))[0]).toMatchObject({ source: "backfill", organizationId: orgId });
	});

	it("refuses a second run while one is in progress", async () => {
		const [run] = await db
			.insert(billingBackfillRuns)
			.values({ requestedBy: `test-${RUN}` })
			.returning();
		const client: BackfillClient = { listEvents: async () => ({ data: [], has_more: false }) };
		await expect(backfillFromStripe(client, `test-${RUN}`)).rejects.toBeInstanceOf(BackfillAlreadyRunningError);
		await db
			.update(billingBackfillRuns)
			.set({ finishedAt: new Date() })
			.where(eq(billingBackfillRuns.id, run?.id ?? ""));
	});
});

describe("the follow-up figures", () => {
	it("reads recurring revenue, dunning, refunds and disputes from the database", async () => {
		const disputeId = `dp_${RUN}`;
		await trackStripeEvent(
			stripeEvent("charge.dispute.created", {
				object: "dispute",
				id: disputeId,
				charge: { id: id("ch"), customer: customerId },
				amount: 149_000,
				currency: "xof",
				status: "needs_response",
				reason: "fraudulent",
				evidence_details: { due_by: unix(new Date(NOW.getTime() + 5 * DAY)) },
			}),
			"webhook",
		);
		const dashboard = await billingDashboard(NOW);
		expect(dashboard.mrr.xof).toBeGreaterThanOrEqual(149_000);
		expect(dashboard.dunning.find((row) => row.organizationId === orgId)).toMatchObject({
			status: "past_due",
			attemptCount: 1,
			amount: 149_000,
			currency: "xof",
		});
		expect(dashboard.refunds.eur).toBeGreaterThanOrEqual(4000);
		expect(dashboard.disputes.find((dispute) => dispute.disputeId === disputeId)).toMatchObject({
			organizationId: orgId,
			organizationName: "=Acme, Dakar",
		});
		expect(dashboard.failed.invoices).toBeGreaterThanOrEqual(1);
		expect(dashboard.lastWebhookAt).not.toBeNull();

		await trackStripeEvent(
			stripeEvent("charge.dispute.closed", { object: "dispute", id: disputeId, status: "won", amount: 149_000 }),
			"webhook",
		);
		const after = await billingDashboard(NOW);
		expect(after.disputes.some((dispute) => dispute.disputeId === disputeId)).toBe(false);
	});

	it("e-mails the operator about an open dispute once", async () => {
		const disputeId = `dp_alert_${RUN}`;
		await trackStripeEvent(
			stripeEvent("charge.dispute.created", {
				object: "dispute",
				id: disputeId,
				charge: { id: id("ch"), customer: customerId },
				amount: 2900,
				currency: "usd",
				status: "needs_response",
				evidence_details: { due_by: unix(new Date(NOW.getTime() + 2 * DAY)) },
			}),
			"webhook",
		);
		const sendEmail = vi.fn(async () => undefined);
		const deps = { sendEmail, recipients: async () => ["ops@example.com"] };
		const first = await checkBillingAlerts(deps);
		expect(first.map((alert) => alert.key)).toContain(`dispute:${disputeId}`);
		expect(sendEmail).toHaveBeenCalledWith("ops@example.com", expect.objectContaining({ subject: expect.any(String) }));
		const again = await checkBillingAlerts(deps);
		expect(again.map((alert) => alert.key)).not.toContain(`dispute:${disputeId}`);
	});

	it("keeps an alert pending when no e-mail could go out", async () => {
		const alerts = alertsFor(
			{
				disputes: [],
				failedInvoices: [],
				lastBurstAlertAt: null,
				lastWebhookAt: null,
				runningSubscriptions: 1,
				overdueRenewals: 1,
				conflicts: [],
			},
			{ burstThreshold: 3, burstHours: 24 },
			NOW,
		);
		expect(alerts[0]?.key).toBe("silence:never");
		const failing = await checkBillingAlerts({
			sendEmail: async () => {
				throw new Error("Resend down");
			},
			recipients: async () => ["ops@example.com"],
		});
		expect(failing).toEqual([]);
	});
});

describe("admin rights", () => {
	it("refuses every follow-up function to anyone but an instance administrator", async () => {
		const range = { from: new Date(NOW.getTime() - 30 * DAY), to: new Date(NOW.getTime() + DAY) };
		await expect(suivi.suiviView(MEMBER)).rejects.toThrow(ADMIN_ONLY);
		await expect(suivi.journal(MEMBER, {})).rejects.toThrow(ADMIN_ONLY);
		await expect(suivi.customerView(MEMBER, orgId)).rejects.toThrow(ADMIN_ONLY);
		await expect(suivi.exportCsv(MEMBER, "events", range)).rejects.toThrow(ADMIN_ONLY);
		const run = vi.fn();
		await expect(suivi.backfill(MEMBER, run)).rejects.toThrow(ADMIN_ONLY);
		expect(run).not.toHaveBeenCalled();
	});

	it("gives an administrator the customer card, the journal and safe CSV exports", async () => {
		const card = await suivi.customerView(ADMIN, orgId, NOW);
		expect(card).toMatchObject({
			stripeCustomerId: customerId,
			livemode: false,
			stripeUrl: `https://dashboard.stripe.com/test/customers/${customerId}`,
		});
		expect(card.subscriptions[0]).toMatchObject({ plan: "pro", status: "past_due", currency: "xof", monthly: 149_000 });
		expect(card.events.length).toBeGreaterThan(0);

		const failures = await suivi.journal(ADMIN, { type: "invoice.", status: "processed" });
		expect(failures.every((event) => event.type.startsWith("invoice."))).toBe(true);

		const { csv } = await suivi.exportCsv(ADMIN, "events", {
			from: new Date(NOW.getTime() - 30 * DAY),
			to: new Date(NOW.getTime() + DAY),
		});
		expect(csv.split("\r\n")[0]).toContain("stripe_event_id");
		expect(csv).toContain(`"'=Acme, Dakar"`);
		expect(csv).toContain(",149000,149000,XOF,");
		const subscriptions = await suivi.exportCsv(ADMIN, "subscriptions", { from: NOW, to: NOW });
		expect(subscriptions.csv).toContain(subscriptionId);
	});
});
