import { randomUUID } from "node:crypto";
import { stripePlanLookupKey } from "@workspace/config/plans";
import type { ReconcileDeps } from "@workspace/deployment/billing/reconcile";
import { db } from "@workspace/lib/db/db";
import { brandKeywords, organizationSettings, subscription } from "@workspace/lib/db/schema";
import { clientReportDeliveries, clientReportSchedules } from "@workspace/lib/db/schema-agency";
import { demandBudget } from "@workspace/lib/db/schema-demand";
import { eq, inArray } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../../../../packages/lib/src/search-engines/ranks-sync", async (importOriginal) => ({
	...(await importOriginal<object>()),
	checkRanks: vi.fn(async () => ({ ok: true, checked: 2, failed: 0, engines: {} })),
}));
vi.mock("../../../../../packages/lib/src/search-engines/backlinks-sync", () => ({
	syncBacklinks: vi.fn(async () => ({ ok: true })),
}));
vi.mock("../../../../../packages/lib/src/search-engines/cited-sources", async (importOriginal) => ({
	...(await importOriginal<object>()),
	syncCitedSources: vi.fn(async () => undefined),
}));

const { createBrand, deleteBrand } = await import("@/test/integration/stats-fixtures");
const { endUnpaidCard, reconcileStaleSubscriptions } = await import("@workspace/deployment/billing/reconcile");
const { stripeRule } = await import("@workspace/lib/mobile-money");
const { runDueClientReports } = await import("@workspace/deployment/client-reports");
const { syncAllSearchEngines } = await import("@workspace/lib/search-engines/nightly");
const ranks = await import("../../../../../packages/lib/src/search-engines/ranks-sync");
const { EDGE_REFRESH_QUEUE } = await import("@workspace/lib/edge");
const { edgeRefreshSendOptions } = await import("@/server/edge-fn");

const RUN = randomUUID().slice(0, 8);
const DAY = 86_400_000;
const NOW = new Date();
const unix = (date: Date) => Math.floor(date.getTime() / 1000);
const brandIds: string[] = [];
const INTERNAL_ERROR = 'Failed query: select "token" from "secrets" where "id" = $1 params: s3cr3t';

/** The reference a history line points to, which the log line repeats. */
function referenceIn(error: string | null | undefined): string {
	const reference = error?.split("référence ")[1]?.replace(")", "") ?? "";
	expect(reference).not.toBe("");
	return reference;
}

async function brand(): Promise<string> {
	const id = await createBrand({ name: `Brand ${RUN}` });
	brandIds.push(id);
	return id;
}

afterAll(async () => {
	await db.delete(clientReportDeliveries).where(inArray(clientReportDeliveries.brandId, brandIds));
	await db.delete(clientReportSchedules).where(inArray(clientReportSchedules.brandId, brandIds));
	await db.delete(brandKeywords).where(inArray(brandKeywords.brandId, brandIds));
	await db.delete(subscription).where(inArray(subscription.referenceId, brandIds));
	await db.delete(organizationSettings).where(inArray(organizationSettings.organizationId, brandIds));
	await Promise.all(brandIds.map(deleteBrand));
	vi.unstubAllEnvs();
});

function stripeSubscription(id: string, status: string, periodEnd: Date): unknown {
	return {
		id,
		status,
		cancel_at_period_end: false,
		cancel_at: null,
		canceled_at: status === "canceled" ? unix(NOW) : null,
		ended_at: status === "canceled" ? unix(NOW) : null,
		items: {
			data: [
				{
					id: `si_${id}`,
					quantity: 1,
					current_period_start: unix(new Date(periodEnd.getTime() - 30 * DAY)),
					current_period_end: unix(periodEnd),
					price: {
						id: `price_${RUN}`,
						lookup_key: stripePlanLookupKey("pro", "monthly"),
						recurring: { interval: "month" },
					},
				},
			],
		},
	};
}

describe("stale subscriptions (PA-02)", () => {
	it("re-reads from Stripe an active row past its period, once", async () => {
		const ended = await brand();
		const renewed = await brand();
		const pastEnd = new Date(NOW.getTime() - 2 * DAY);
		await db.insert(subscription).values([
			// A late "updated" delivery rewrote an ended subscription as active.
			{
				id: `s_${ended}`,
				plan: "pro",
				referenceId: ended,
				stripeSubscriptionId: `sub_end_${RUN}`,
				status: "active",
				periodEnd: pastEnd,
			},
			// The renewal webhook was lost.
			{
				id: `s_${renewed}`,
				plan: "pro",
				referenceId: renewed,
				stripeSubscriptionId: `sub_ren_${RUN}`,
				status: "active",
				periodEnd: pastEnd,
			},
		]);
		await db.insert(organizationSettings).values({ organizationId: ended, premiumAddonQuantity: 5 });
		const nextEnd = new Date(NOW.getTime() + 28 * DAY);
		const live: Record<string, unknown> = {
			[`sub_end_${RUN}`]: stripeSubscription(`sub_end_${RUN}`, "canceled", pastEnd),
			[`sub_ren_${RUN}`]: stripeSubscription(`sub_ren_${RUN}`, "active", nextEnd),
		};
		const retrieve = vi.fn(async (id: string) => {
			const found = live[id];
			if (!found) throw new Error("No such subscription");
			return found;
		});
		const stripe = { subscriptions: { retrieve } } as unknown as NonNullable<ReconcileDeps["stripe"]>;
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		vi.spyOn(console, "warn").mockImplementation(() => undefined);

		await reconcileStaleSubscriptions({ stripe, now: NOW });
		const rows = await db
			.select()
			.from(subscription)
			.where(inArray(subscription.referenceId, [ended, renewed]));
		const byOrg = new Map(rows.map((row) => [row.referenceId, row]));
		expect(byOrg.get(ended)?.status).toBe("canceled");
		expect(byOrg.get(renewed)?.status).toBe("active");
		expect(byOrg.get(renewed)?.periodEnd?.getTime()).toBe(unix(nextEnd) * 1000);
		const [settings] = await db
			.select()
			.from(organizationSettings)
			.where(eq(organizationSettings.organizationId, ended));
		expect(settings?.premiumAddonQuantity).toBe(0);

		const callsBefore = retrieve.mock.calls.filter(([id]) => String(id).endsWith(RUN)).length;
		await reconcileStaleSubscriptions({ stripe, now: NOW });
		const callsAfter = retrieve.mock.calls.filter(([id]) => String(id).endsWith(RUN)).length;
		expect(callsAfter).toBe(callsBefore);
	});
});

describe("the reconciliation's batch (PA-05)", () => {
	const LIMIT = 3;
	const HOUR = 3_600_000;

	/** Runs the hourly pass at most as many times as it takes to read every live row once. */
	async function passes(stripe: NonNullable<ReconcileDeps["stripe"]>, now: Date): Promise<void> {
		const live = await db.select({ id: subscription.id }).from(subscription);
		for (let pass = 0; pass <= Math.ceil(live.length / LIMIT); pass++) {
			const result = await reconcileStaleSubscriptions({ stripe, now, limit: LIMIT });
			if (result.checked === 0) return;
		}
	}

	it("reaches a stale row behind rows the key cannot read, and leaves those aside for a day", async () => {
		const unreadable = await Promise.all(Array.from({ length: LIMIT }, () => brand()));
		const real = await brand();
		await db.insert(subscription).values([
			...unreadable.map((id, i) => ({
				id: `s_${id}`,
				plan: "pro",
				referenceId: id,
				stripeSubscriptionId: `sub_test_${i}_${RUN}`,
				status: "active",
				periodEnd: new Date(NOW.getTime() - (400 + i) * DAY),
			})),
			{
				id: `s_${real}`,
				plan: "pro",
				referenceId: real,
				stripeSubscriptionId: `sub_real_${RUN}`,
				status: "active",
				periodEnd: new Date(NOW.getTime() - 10 * DAY),
			},
		]);
		const ended = stripeSubscription(`sub_real_${RUN}`, "canceled", new Date(NOW.getTime() - 10 * DAY));
		const retrieve = vi.fn(async (id: string) => {
			if (id === `sub_real_${RUN}`) return ended;
			throw new Error("No such subscription");
		});
		const stripe = { subscriptions: { retrieve } } as unknown as NonNullable<ReconcileDeps["stripe"]>;
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		vi.spyOn(console, "warn").mockImplementation(() => undefined);

		await passes(stripe, NOW);
		const [row] = await db.select().from(subscription).where(eq(subscription.referenceId, real));
		expect(row?.status).toBe("canceled");

		retrieve.mockClear();
		await reconcileStaleSubscriptions({ stripe, now: new Date(NOW.getTime() + 2 * HOUR), limit: 100 });
		expect(retrieve.mock.calls.filter(([id]) => String(id).startsWith("sub_test_"))).toHaveLength(0);
	});

	it("re-reads within a week a live row whose immediate cancellation never arrived", async () => {
		const id = await brand();
		const periodEnd = new Date(NOW.getTime() + 200 * DAY);
		await db.insert(subscription).values({
			id: `s_${id}`,
			plan: "pro",
			referenceId: id,
			stripeSubscriptionId: `sub_cut_${RUN}`,
			status: "active",
			periodEnd,
		});
		let stripeSays = "active";
		const retrieve = vi.fn(async (subId: string) => {
			if (subId === `sub_cut_${RUN}`) return stripeSubscription(subId, stripeSays, periodEnd);
			throw new Error("No such subscription");
		});
		const stripe = { subscriptions: { retrieve } } as unknown as NonNullable<ReconcileDeps["stripe"]>;
		await passes(stripe, NOW);
		stripeSays = "canceled";
		retrieve.mockClear();
		await passes(stripe, new Date(NOW.getTime() + DAY));
		expect(retrieve.mock.calls.filter(([subId]) => subId === `sub_cut_${RUN}`)).toHaveLength(0);
		await passes(stripe, new Date(NOW.getTime() + 8 * DAY));
		const [row] = await db.select().from(subscription).where(eq(subscription.referenceId, id));
		expect(row?.status).toBe("canceled");
	});
});

describe("a card refused at renewal (PA-03)", () => {
	it("is ended at once with its unpaid invoice voided, so mobile money can take over", async () => {
		const id = await brand();
		const periodEnd = new Date(NOW.getTime() + 300 * DAY);
		await db.insert(subscription).values({
			id: `s_${id}`,
			plan: "pro",
			referenceId: id,
			stripeSubscriptionId: `sub_unpaid_${RUN}`,
			status: "past_due",
			periodStart: new Date(NOW.getTime() - 5 * DAY),
			periodEnd,
			cancelAtPeriodEnd: true,
		});
		// Kept on purpose: an unpaid card set to end must not push a prepaid period back to the end of a period never paid.
		const [before] = await db.select().from(subscription).where(eq(subscription.referenceId, id));
		expect(stripeRule(before ?? null).blocked).toBe(true);

		const cancel = vi.fn(async (subId: string) => ({
			...(stripeSubscription(subId, "canceled", periodEnd) as object),
			latest_invoice: `in_${RUN}`,
		}));
		const voidInvoice = vi.fn(async () => ({}));
		const stripe = { subscriptions: { cancel }, invoices: { voidInvoice } } as unknown as NonNullable<
			Parameters<typeof endUnpaidCard>[1]
		>["stripe"];
		vi.spyOn(console, "warn").mockImplementation(() => undefined);
		expect(await endUnpaidCard(id, { stripe })).toBe(true);
		expect(cancel).toHaveBeenCalledWith(`sub_unpaid_${RUN}`);
		expect(voidInvoice).toHaveBeenCalledWith(`in_${RUN}`);
		const [after] = await db.select().from(subscription).where(eq(subscription.referenceId, id));
		expect(after?.status).toBe("canceled");
		expect(stripeRule(after ?? null).blocked).toBe(false);

		cancel.mockClear();
		expect(await endUnpaidCard(id, { stripe })).toBe(false);
		expect(cancel).not.toHaveBeenCalled();
	});

	it("leaves a card that pays alone", async () => {
		const id = await brand();
		await db.insert(subscription).values({
			id: `s_${id}`,
			plan: "pro",
			referenceId: id,
			stripeSubscriptionId: `sub_paying_${RUN}`,
			status: "active",
			periodEnd: new Date(NOW.getTime() + 20 * DAY),
		});
		const cancel = vi.fn();
		const stripe = { subscriptions: { cancel }, invoices: { voidInvoice: vi.fn() } } as unknown as NonNullable<
			Parameters<typeof endUnpaidCard>[1]
		>["stripe"];
		expect(await endUnpaidCard(id, { stripe })).toBe(false);
		expect(cancel).not.toHaveBeenCalled();
	});
});

describe("nightly paid search data (WK-04)", () => {
	it("reads positions only for brands whose plan carries a budget", async () => {
		vi.stubEnv("DEPLOYMENT_MODE", "cloud");
		vi.stubEnv("DATAFORSEO_LOGIN", "login");
		vi.stubEnv("DATAFORSEO_PASSWORD", "password");
		const unpaid = await brand();
		const paid = await brand();
		await db.insert(subscription).values({
			id: `s_${paid}`,
			plan: "pro",
			referenceId: paid,
			stripeSubscriptionId: `sub_paid_${RUN}`,
			status: "active",
			periodStart: new Date(NOW.getTime() - DAY),
			periodEnd: new Date(NOW.getTime() + 20 * DAY),
		});
		await db.insert(brandKeywords).values([
			{ brandId: unpaid, keyword: `kw ${RUN}` },
			{ brandId: paid, keyword: `kw ${RUN}` },
		]);
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		await syncAllSearchEngines(NOW);
		const checked = vi.mocked(ranks.checkRanks).mock.calls.map(([id]) => id);
		expect(checked).toContain(paid);
		expect(checked).not.toContain(unpaid);
		const [booked] = await db.select().from(demandBudget).where(eq(demandBudget.brandId, paid));
		expect(booked?.reservedUsd).toBeCloseTo(2 * 0.004);
		vi.unstubAllEnvs();
	});

	it("leaves positions for next month once the brand's budget is spent", async () => {
		vi.stubEnv("DEPLOYMENT_MODE", "cloud");
		vi.stubEnv("DATAFORSEO_LOGIN", "login");
		vi.stubEnv("DATAFORSEO_PASSWORD", "password");
		const spent = await brand();
		await db.insert(subscription).values({
			id: `s_${spent}`,
			plan: "pro",
			referenceId: spent,
			stripeSubscriptionId: `sub_spent_${RUN}`,
			status: "active",
			periodStart: new Date(NOW.getTime() - DAY),
			periodEnd: new Date(NOW.getTime() + 20 * DAY),
		});
		await db.insert(brandKeywords).values({ brandId: spent, keyword: `kw ${RUN}` });
		await db.insert(demandBudget).values({ brandId: spent, month: NOW.toISOString().slice(0, 7), reservedUsd: 3 });
		vi.mocked(ranks.checkRanks).mockClear();
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		await syncAllSearchEngines(NOW);
		expect(vi.mocked(ranks.checkRanks).mock.calls.map(([id]) => id)).not.toContain(spent);
		vi.unstubAllEnvs();
	});
});

describe("scheduled client reports (WK-06)", () => {
	it("records a report that failed to build, tells Sentry, and keeps lastSentAt", async () => {
		const id = await brand();
		await db.insert(clientReportSchedules).values({
			brandId: id,
			recipients: ["client@example.com", "boss@example.com"],
			nextSendAt: new Date(NOW.getTime() - 60_000),
		});
		const onError = vi.fn();
		const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const result = await runDueClientReports({
			now: NOW,
			send: async () => undefined,
			build: async () => {
				throw new Error(INTERNAL_ERROR);
			},
			onError,
		});
		expect(result.failed).toBeGreaterThanOrEqual(2);
		expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: INTERNAL_ERROR }));
		const history = await db.select().from(clientReportDeliveries).where(eq(clientReportDeliveries.brandId, id));
		expect(history.map((row) => [row.recipient, row.status]).sort()).toEqual([
			["boss@example.com", "failed"],
			["client@example.com", "failed"],
		]);
		const reference = referenceIn(history[0]?.error);
		expect(history.every((row) => row.error === history[0]?.error && !row.error?.includes("Failed query"))).toBe(true);
		expect(logged).toHaveBeenCalledWith(
			expect.stringContaining(reference),
			expect.objectContaining({ message: INTERNAL_ERROR }),
		);
		const [schedule] = await db.select().from(clientReportSchedules).where(eq(clientReportSchedules.brandId, id));
		expect(schedule?.lastSentAt).toBeNull();
		expect(schedule?.nextSendAt.getTime()).toBeGreaterThan(NOW.getTime());
	});

	it("keeps a failed e-mail's error out of the agency's history, and tells Sentry", async () => {
		const id = await brand();
		await db.insert(clientReportSchedules).values({
			brandId: id,
			recipients: ["client@example.com"],
			nextSendAt: new Date(NOW.getTime() - 60_000),
		});
		const onError = vi.fn();
		const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
		await runDueClientReports({
			now: NOW,
			send: async () => {
				throw new Error(INTERNAL_ERROR);
			},
			build: async () => ({ bytes: new Uint8Array(), filename: "rapport.pdf" }),
			onError,
		});
		const [row] = await db.select().from(clientReportDeliveries).where(eq(clientReportDeliveries.brandId, id));
		expect(row?.status).toBe("failed");
		expect(row?.error).not.toContain("Failed query");
		expect(logged).toHaveBeenCalledWith(expect.stringContaining(referenceIn(row?.error)), expect.anything());
		expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: INTERNAL_ERROR }));
	});
});

describe("manual refresh dedupe (WK-10)", () => {
	const boss = new PgBoss({
		connectionString: process.env.DATABASE_URL,
		schema: "pgboss_dedupe_test",
		supervise: false,
	});

	beforeAll(async () => {
		await boss.start();
		await boss.createQueue(EDGE_REFRESH_QUEUE, { retryLimit: 0 });
	});

	afterAll(async () => {
		await boss.stop({ graceful: false });
	});

	it("queues one Edge refresh per brand within the window, even from another instance", async () => {
		const brandId = `brand-${RUN}`;
		const first = await boss.send(EDGE_REFRESH_QUEUE, { brandId }, edgeRefreshSendOptions(brandId));
		const second = await boss.send(EDGE_REFRESH_QUEUE, { brandId }, edgeRefreshSendOptions(brandId));
		expect(first).not.toBeNull();
		expect(second).toBeNull();
	});
});
