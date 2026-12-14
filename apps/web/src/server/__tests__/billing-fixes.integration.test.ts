import { randomUUID } from "node:crypto";
import { BackfillAlreadyRunningError, startBackfillRun } from "@workspace/lib/billing/backfill";
import { knownCatalogPrices } from "@workspace/lib/billing/catalog-prices";
import { billingDashboard } from "@workspace/lib/billing/dashboard";
import { trackStripeEvent } from "@workspace/lib/billing/events";
import { eventsCsv } from "@workspace/lib/billing/exports";
import type { StripeEventLike } from "@workspace/lib/billing/extract";
import { db } from "@workspace/lib/db/db";
import { member, organization, subscription, user } from "@workspace/lib/db/schema";
import {
	billingAlerts,
	billingBackfillRuns,
	billingCatalogPrices,
	billingEvents,
	billingSubscriptionPrices,
} from "@workspace/lib/db/schema-billing";
import { eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { checkBillingAlerts, onStripeEvent } = await import("@workspace/deployment/billing/tracking");
const { sendDunningNotice } = await import("../../../../../packages/deployment/src/billing/dunning");

const RUN_ID_LENGTH = 8;
const SUFFIX_LENGTH = 6;
const RUN = randomUUID().slice(0, RUN_ID_LENGTH);
const id = (prefix: string) => `${prefix}_${RUN}_${randomUUID().slice(0, SUFFIX_LENGTH)}`;
const NOW = new Date();
const MS_PER_SECOND = 1000;
const DAY = 86_400_000;
const unix = (date: Date) => Math.floor(date.getTime() / MS_PER_SECOND);
const LIVE_GBP_MONTHLY = 4200;
const DISPUTE_AMOUNT = 4242;
const DUE_IN_DAYS = 3;
const PERIOD_LEFT_DAYS = 10;

const orgId = `org_fix_${RUN}`;
const liveSubscription = `sub_live_${RUN}`;
const adminUser = `user_fix_${RUN}`;

function stripeEvent(type: string, object: Record<string, unknown>, livemode = false): StripeEventLike {
	return { id: id("evt"), type, created: unix(NOW), livemode, api_version: "2026-11-18.endive", data: { object } };
}

function dispute(livemode: boolean): StripeEventLike {
	return stripeEvent(
		"charge.dispute.created",
		{
			object: "dispute",
			id: id("dp"),
			charge: { id: id("ch"), customer: `cus_${RUN}` },
			amount: DISPUTE_AMOUNT,
			currency: "usd",
			status: "needs_response",
			evidence_details: { due_by: unix(new Date(NOW.getTime() + DUE_IN_DAYS * DAY)) },
		},
		livemode,
	);
}

beforeAll(async () => {
	vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_integration");
	await db.insert(organization).values({ id: orgId, name: "Fixes Org", slug: `fixes-${RUN}`, createdAt: new Date() });
	await db.insert(user).values({ id: adminUser, name: "Owner", email: `owner-${RUN}@example.com` });
	await db
		.insert(member)
		.values({ id: `m_${RUN}`, organizationId: orgId, userId: adminUser, role: "owner", createdAt: new Date() });
	await db.insert(subscription).values({
		id: `s_live_${RUN}`,
		plan: "pro",
		referenceId: orgId,
		stripeCustomerId: `cus_live_${RUN}`,
		stripeSubscriptionId: liveSubscription,
		status: "active",
		billingInterval: "month",
		periodEnd: new Date(NOW.getTime() + PERIOD_LEFT_DAYS * DAY),
	});
	await db.insert(billingSubscriptionPrices).values({
		stripeSubscriptionId: liveSubscription,
		organizationId: orgId,
		status: "active",
		currency: "gbp",
		lines: [{ unitAmount: LIVE_GBP_MONTHLY, quantity: 1, interval: "month", intervalCount: 1, lookupKey: null }],
		livemode: true,
		sourceCreatedAt: NOW,
	});
});

afterAll(async () => {
	await db.delete(billingEvents).where(like(billingEvents.stripeEventId, `%_${RUN}_%`));
	await db.delete(billingAlerts).where(like(billingAlerts.key, `%${RUN}%`));
	await db
		.delete(billingSubscriptionPrices)
		.where(eq(billingSubscriptionPrices.stripeSubscriptionId, liveSubscription));
	await db.delete(billingCatalogPrices).where(like(billingCatalogPrices.stripePriceId, `%${RUN}%`));
	await db.delete(billingBackfillRuns).where(eq(billingBackfillRuns.requestedBy, `fixes-${RUN}`));
	await db.delete(subscription).where(eq(subscription.referenceId, orgId));
	await db.delete(member).where(eq(member.organizationId, orgId));
	await db.delete(user).where(eq(user.id, adminUser));
	await db.delete(organization).where(eq(organization.id, orgId));
	vi.unstubAllEnvs();
});

describe("operator alerts", () => {
	it("send one e-mail when the webhook and the hourly check look at the same dispute at once", async () => {
		const event = dispute(false);
		await trackStripeEvent(event, "webhook");
		const key = `dispute:${(event.data.object as { id: string }).id}`;
		const sendEmail = vi.fn(async () => undefined);
		const deps = { sendEmail, recipients: async () => ["ops@example.com"] };
		const [first, second] = await Promise.all([checkBillingAlerts(deps), checkBillingAlerts(deps)]);
		const sent = [...first, ...second].filter((alert) => alert.key === key);
		expect(sent).toHaveLength(1);
		const [row] = await db.select().from(billingAlerts).where(eq(billingAlerts.key, key));
		expect(row?.sentAt).not.toBeNull();
	});

	it("never alert on the other mode's disputes", async () => {
		const live = dispute(true);
		await trackStripeEvent(live, "webhook");
		const key = `dispute:${(live.data.object as { id: string }).id}`;
		const deps = { sendEmail: vi.fn(async () => undefined), recipients: async () => ["ops@example.com"] };
		expect((await checkBillingAlerts({ ...deps, livemode: false })).map((alert) => alert.key)).not.toContain(key);
		expect((await checkBillingAlerts({ ...deps, livemode: true })).map((alert) => alert.key)).toContain(key);
	});
});

describe("test and live data", () => {
	it("are never mixed in the figures and the exports", async () => {
		const liveFailure = stripeEvent(
			"invoice.payment_failed",
			{ object: "invoice", id: id("in"), amount_due: 1, currency: "gbp", customer: `cus_live_${RUN}` },
			true,
		);
		await trackStripeEvent(liveFailure, "webhook");
		const test = await billingDashboard(NOW, false);
		const live = await billingDashboard(NOW, true);
		expect(test.mrr.gbp).toBeUndefined();
		expect(live.mrr.gbp).toBe(LIVE_GBP_MONTHLY);
		expect(test.failed.byCurrency.gbp).toBeUndefined();
		expect(live.failed.byCurrency.gbp).toBeGreaterThanOrEqual(1);
		const range = [new Date(NOW.getTime() - DAY), new Date(NOW.getTime() + DAY)] as const;
		expect(await eventsCsv(...range, false)).not.toContain(liveFailure.id);
		expect(await eventsCsv(...range, true)).toContain(liveFailure.id);
	});
});

describe("dunning e-mails", () => {
	it("go out once per Stripe event, however many deliveries arrive, even at once", async () => {
		const send = vi.fn(async () => undefined);
		const eventId = id("evt");
		await Promise.all([
			sendDunningNotice(orgId, "payment-failed", eventId, { send }),
			sendDunningNotice(orgId, "payment-failed", eventId, { send }),
		]);
		await sendDunningNotice(orgId, "payment-failed", eventId, { send });
		expect(send).toHaveBeenCalledOnce();
		await sendDunningNotice(orgId, "payment-failed", id("evt"), { send });
		const twoEvents = 2;
		expect(send).toHaveBeenCalledTimes(twoEvents);
	});

	it("are tried again on the next delivery when none could be sent", async () => {
		const eventId = id("evt");
		const failing = vi.fn(async () => {
			throw new Error("Resend down");
		});
		await sendDunningNotice(orgId, "subscription-ended", eventId, { send: failing });
		const send = vi.fn(async () => undefined);
		await sendDunningNotice(orgId, "subscription-ended", eventId, { send });
		expect(send).toHaveBeenCalledOnce();
	});
});

describe("catch-up runs", () => {
	it("start one at a time even when two clicks arrive together", async () => {
		const results = await Promise.allSettled([startBackfillRun(`fixes-${RUN}`), startBackfillRun(`fixes-${RUN}`)]);
		expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
		const rejected = results.find((result) => result.status === "rejected");
		expect((rejected as PromiseRejectedResult | undefined)?.reason).toBeInstanceOf(BackfillAlreadyRunningError);
		await db
			.update(billingBackfillRuns)
			.set({ finishedAt: new Date() })
			.where(eq(billingBackfillRuns.requestedBy, `fixes-${RUN}`));
	});
});

describe("catalog prices seen in subscription events", () => {
	it("are recorded by id when their metadata names a catalog price", async () => {
		const tagged = `price_tagged_${RUN}`;
		const stranger = `price_other_${RUN}`;
		await onStripeEvent(
			stripeEvent("customer.subscription.updated", {
				object: "subscription",
				id: id("sub"),
				status: "active",
				currency: "usd",
				items: {
					data: [
						{ price: { id: tagged, metadata: { elmo_price_key: "elmo_cloud_pro_monthly" } } },
						{ price: { id: stranger, metadata: { elmo_price_key: "something_else" } } },
					],
				},
			}),
		);
		const known = await knownCatalogPrices();
		expect(known.get(tagged)).toBe("elmo_cloud_pro_monthly");
		expect(known.has(stranger)).toBe(false);
		await db.delete(billingCatalogPrices).where(inArray(billingCatalogPrices.stripePriceId, [tagged, stranger]));
	});
});
