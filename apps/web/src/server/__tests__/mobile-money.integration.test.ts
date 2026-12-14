import { randomUUID } from "node:crypto";
import { addMonths, PREPAID_GRACE_DAYS, type PrepaidMonths } from "@workspace/config/mobile-money";
import { PLANS } from "@workspace/config/plans";
import { activateFreePlan } from "@workspace/lib/agency";
import { db } from "@workspace/lib/db/db";
import { organization, subscription } from "@workspace/lib/db/schema";
import {
	mobileMoneyPayments,
	mobileMoneyProviders,
	mobileMoneyWebhookReceipts,
	prepaidPlans,
} from "@workspace/lib/db/schema-mobile-money";
import { getOrgEntitlements } from "@workspace/lib/entitlements";
import {
	activateManually,
	claimDueNotices,
	confirmPayment,
	listProviderConfigs,
	prepaidPeriodRunning,
	providersForCountry,
	receiveWebhook,
	reconcilePending,
	recordOfflineRefund,
	refundPayment,
	saveProviderConfig,
	setProviderEnabled,
	startCheckout,
	startOrphanedPeriods,
	testProviderConfig,
	trackRefunds,
} from "@workspace/lib/mobile-money";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const DAY = 86_400_000;
const PRO_MONTH_XOF = 149_000;
const THREE = 3;
const ACTIVATION_RACE = 4;
const SECRET_HASH = "integration-test-webhook-hash";
const SECRET_KEY = "FLWSECK-integration0000000000-X";
const TEST_SECRET_KEY = "FLWSECK_TEST-integration0000000000-X";
const MINUTE = 60_000;
const RECHECK_LATER = 6 * MINUTE;
const LATE_DAYS = 8;
const YEAR = 12;
const STARTER_MONTH_DAYS_MIN = 27;
const STARTER_MONTH_DAYS_MAX = 33;
const FLW_ID_BASE = 900_000;
const UNDERPAID = 1_000;
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_BAD_GATEWAY = 502;
const CARD_DAYS_LEFT = 10;

type Answer = { status?: number; body: unknown };

/** Flutterwave as its documentation answers, with what each reference "was paid" set by the test. */
const paid = new Map<string, { amount: number; currency: string; status: string; id?: string }>();
let transactionCounter = FLW_ID_BASE;
/** How the refund endpoint behaves: answers, or loses the answer (a gateway error) after recording the refund. */
const refunds = { lose: false, made: [] as { id: number; txId: string; status: string }[], posts: 0 };
const fakeFetch = async (url: string, init?: RequestInit): Promise<Response> => {
	const answer = route(url, init);
	return new Response(JSON.stringify(answer.body), { status: answer.status ?? HTTP_OK });
};

function route(url: string, init?: RequestInit): Answer {
	if (url.endsWith("/balances")) return { body: { status: "success", data: [] } };
	if (url.endsWith("/payments") && init?.method === "POST") {
		const body = JSON.parse(String(init.body)) as { tx_ref: string };
		return {
			body: { status: "success", message: "Hosted Link", data: { link: `https://checkout.example/${body.tx_ref}` } },
		};
	}
	if (url.includes("/verify_by_reference")) {
		const reference = new URL(url).searchParams.get("tx_ref") ?? "";
		const entry = paid.get(reference);
		if (!entry)
			return {
				status: HTTP_BAD_REQUEST,
				body: { status: "error", message: "No transaction was found for this id", data: null },
			};
		transactionCounter += 1;
		return {
			body: {
				status: "success",
				message: "Transaction fetched successfully",
				data: {
					id: entry.id ?? `${reference}-tx`,
					tx_ref: reference,
					amount: entry.amount,
					currency: entry.currency,
					status: entry.status,
					payment_type: "mobilemoneyfranco",
					customer: { phone_number: "+2250712345678" },
				},
			},
		};
	}
	return refundRoute(url, init) ?? { status: HTTP_NOT_FOUND, body: { status: "error", message: `unexpected ${url}` } };
}

function refundRoute(url: string, init?: RequestInit): Answer | null {
	if (url.endsWith("/refund") && init?.method === "POST") {
		refunds.posts += 1;
		transactionCounter += 1;
		const txId = decodeURIComponent(url.split("/transactions/")[1].replace("/refund", ""));
		const made = { id: transactionCounter, txId, status: "completed" };
		refunds.made.push(made);
		if (refunds.lose) return { status: HTTP_BAD_GATEWAY, body: "upstream timeout" };
		return { body: { status: "success", data: { id: made.id, tx_id: txId, status: made.status } } };
	}
	const listed = url.match(/\/refunds\?(.*)$/);
	if (listed) {
		const txId = new URLSearchParams(listed[1]).get("id");
		const data = refunds.made
			.filter((made) => made.txId === txId)
			.map((made) => ({ id: made.id, tx_id: made.txId, status: made.status }));
		return { body: { status: "success", data } };
	}
	const one = url.match(/\/refunds\/(\d+)$/);
	if (one) {
		const made = refunds.made.find((entry) => entry.id === Number(one[1]));
		return made ? { body: { status: "success", data: { id: made.id, status: made.status } } } : null;
	}
	return null;
}

const orgIds: string[] = [];

async function createOrg(): Promise<string> {
	const id = `org-mm-${randomUUID()}`;
	await db.insert(organization).values({ id, name: "Acme Abidjan", slug: id, createdAt: new Date() });
	orgIds.push(id);
	return id;
}

async function checkout(organizationId: string, months: PrepaidMonths = 1, plan = "pro") {
	const result = await startCheckout({
		organizationId,
		userId: "user-1",
		plan,
		months,
		country: "CI",
		customer: { email: "owner@example.com", name: "Owner" },
		appUrl: "https://app.example",
		locale: "fr",
		fetchImpl: fakeFetch,
	});
	if (!result.ok) throw new Error(`checkout refused: ${result.error}`);
	const [payment] = await db.select().from(mobileMoneyPayments).where(eq(mobileMoneyPayments.id, result.paymentId));
	return payment;
}

async function webhookToken(): Promise<string> {
	const [row] = await db.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, "flutterwave"));
	return row.webhookToken;
}

function webhookBody(reference: string): string {
	return JSON.stringify({ event: "charge.completed", data: { id: 1, tx_ref: reference, status: "successful" } });
}

async function pay(payment: { id: string; reference: string; amount: number }, extra: { id?: string } = {}) {
	paid.set(payment.reference, { amount: payment.amount, currency: "XOF", status: "successful", ...extra });
	return confirmPayment(payment.id, { actor: "test", fetchImpl: fakeFetch });
}

async function paymentOf(id: string) {
	const [row] = await db.select().from(mobileMoneyPayments).where(eq(mobileMoneyPayments.id, id));
	return row;
}

/** Saves Flutterwave keys, passes the connection test and, for a live key, switches the provider on. */
async function configureFlutterwave(secretKey: string, testOrganizationIds: string[] = []) {
	const saved = await saveProviderConfig({
		provider: "flutterwave",
		mode: "live",
		countries: ["CI", "SN"],
		credentials: { secretKey, secretHash: SECRET_HASH },
		testOrganizationIds,
		actor: "admin-1",
	});
	expect(saved.ok).toBe(true);
	await testProviderConfig("flutterwave", "admin-1", fakeFetch);
	if (secretKey === SECRET_KEY) expect((await setProviderEnabled("flutterwave", true, "admin-1")).ok).toBe(true);
}

async function prepaidOf(organizationId: string) {
	const [row] = await db.select().from(prepaidPlans).where(eq(prepaidPlans.organizationId, organizationId));
	return row;
}

beforeAll(async () => {
	vi.stubEnv("BETTER_AUTH_SECRET", "integration-secret-for-secret-box-0123456789");
	await db.delete(mobileMoneyProviders);
	await db.delete(mobileMoneyWebhookReceipts);
	const saved = await saveProviderConfig({
		provider: "flutterwave",
		mode: "test",
		countries: ["CI", "SN", "FR"],
		credentials: { secretKey: SECRET_KEY, secretHash: SECRET_HASH },
		actor: "admin-1",
	});
	expect(saved.ok).toBe(true);
});

afterAll(async () => {
	await db.delete(mobileMoneyPayments).where(inArray(mobileMoneyPayments.organizationId, orgIds));
	await db.delete(organization).where(inArray(organization.id, orgIds));
	await db.delete(mobileMoneyProviders);
	vi.unstubAllEnvs();
});

beforeEach(() => {
	paid.clear();
	refunds.lose = false;
	refunds.posts = 0;
});

describe("provider configuration", () => {
	it("stores keys sealed, shows only a hint, and keeps the provider off until a test passes", async () => {
		const [row] = await db.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, "flutterwave"));
		expect(row.sealedCredentials).not.toContain(SECRET_KEY);
		expect(row.sealedCredentials).not.toContain(SECRET_HASH);
		const [view] = (await listProviderConfigs()).filter((config) => config.provider === "flutterwave");
		expect(JSON.stringify(view)).not.toContain(SECRET_KEY);
		expect(view.countries).toEqual(["CI", "SN"]);
		expect(await setProviderEnabled("flutterwave", true, "admin-1")).toEqual({ ok: false, error: "not_tested" });
		expect(await providersForCountry("CI")).toEqual([]);

		expect((await testProviderConfig("flutterwave", "admin-1", fakeFetch)).testOk).toBe(true);
		expect((await setProviderEnabled("flutterwave", true, "admin-1")).ok).toBe(true);
		expect(await providersForCountry("CI")).toEqual(["flutterwave"]);
		expect(await providersForCountry("CM")).toEqual([]);
	});
});

describe("paying a prepaid period", () => {
	it("activates once, from a signed webhook confirmed with the provider, and ignores replays", async () => {
		const orgId = await createOrg();
		const payment = await checkout(orgId);
		expect(payment).toMatchObject({
			status: "pending",
			amount: PRO_MONTH_XOF,
			currency: "XOF",
			plan: "pro",
			months: 1,
		});
		expect((await getOrgEntitlements(orgId, { mode: "cloud" })).standing).toBe("none");

		const token = await webhookToken();
		const forged = await receiveWebhook({
			provider: "flutterwave",
			token,
			headers: new Headers({ "verif-hash": "wrong" }),
			rawBody: webhookBody(payment.reference),
			fetchImpl: fakeFetch,
		});
		expect(forged.httpStatus).toBe(HTTP_UNAUTHORIZED);
		const wrongAddress = await receiveWebhook({
			provider: "flutterwave",
			token: "mzw_guess",
			headers: new Headers({ "verif-hash": SECRET_HASH }),
			rawBody: webhookBody(payment.reference),
			fetchImpl: fakeFetch,
		});
		expect(wrongAddress.httpStatus).toBe(HTTP_NOT_FOUND);

		// Signed, but the provider has no such payment yet: nothing changes.
		const early = await receiveWebhook({
			provider: "flutterwave",
			token,
			headers: new Headers({ "verif-hash": SECRET_HASH }),
			rawBody: webhookBody(payment.reference),
			fetchImpl: fakeFetch,
		});
		expect(early.body).toMatchObject({ state: "pending" });
		expect((await getOrgEntitlements(orgId, { mode: "cloud" })).standing).toBe("none");

		paid.set(payment.reference, { amount: PRO_MONTH_XOF, currency: "XOF", status: "successful" });
		const rawBody = JSON.stringify({
			event: "charge.completed",
			data: { id: FLW_ID_BASE, tx_ref: payment.reference, status: "successful" },
		});
		const delivery = {
			provider: "flutterwave",
			token,
			headers: new Headers({ "verif-hash": SECRET_HASH }),
			rawBody,
			fetchImpl: fakeFetch,
		};
		const first = await receiveWebhook(delivery);
		expect(first.activatedPaymentId).toBe(payment.id);
		const replay = await receiveWebhook(delivery);
		expect(replay.body).toMatchObject({ duplicate: true });

		const entitlements = await getOrgEntitlements(orgId, { mode: "cloud" });
		expect(entitlements).toMatchObject({ planKey: "pro", standing: "active", maxBrands: PLANS.pro.maxBrands });
		const [stored] = await db.select().from(mobileMoneyPayments).where(eq(mobileMoneyPayments.id, payment.id));
		expect(stored.status).toBe("succeeded");
		expect(stored.payerPhoneMasked).toBe("•••• 78");
		expect(JSON.stringify(stored)).not.toContain("0712345678");
		const period = await prepaidOf(orgId);
		expect(period.periodEnd.getTime()).toBe(addMonths(stored.activatedAt as Date, 1).getTime());
	});

	it("activates a payment only once when confirmations race", async () => {
		const orgId = await createOrg();
		const payment = await checkout(orgId);
		paid.set(payment.reference, { amount: PRO_MONTH_XOF, currency: "XOF", status: "successful" });
		const outcomes = await Promise.all(
			Array.from({ length: ACTIVATION_RACE }, () =>
				confirmPayment(payment.id, { actor: "test", fetchImpl: fakeFetch }),
			),
		);
		expect(outcomes.filter((outcome) => outcome?.state === "activated")).toHaveLength(1);
		const period = await prepaidOf(orgId);
		const [stored] = await db.select().from(mobileMoneyPayments).where(eq(mobileMoneyPayments.id, payment.id));
		expect(period.periodEnd.getTime()).toBe(addMonths(stored.activatedAt as Date, 1).getTime());
	});

	it("extends a running period by the months bought", async () => {
		const orgId = await createOrg();
		const first = await checkout(orgId);
		paid.set(first.reference, { amount: PRO_MONTH_XOF, currency: "XOF", status: "successful" });
		await confirmPayment(first.id, { actor: "test", fetchImpl: fakeFetch });
		const before = (await prepaidOf(orgId)).periodEnd;

		const renewal = await checkout(orgId, THREE);
		expect(renewal.amount).toBe(PRO_MONTH_XOF * THREE);
		paid.set(renewal.reference, { amount: renewal.amount, currency: "XOF", status: "successful" });
		await confirmPayment(renewal.id, { actor: "test", fetchImpl: fakeFetch });
		expect((await prepaidOf(orgId)).periodEnd.getTime()).toBe(addMonths(before, THREE).getTime());
	});

	it("puts a smaller amount or another currency aside for review instead of activating", async () => {
		const orgId = await createOrg();
		const short = await checkout(orgId);
		paid.set(short.reference, { amount: PRO_MONTH_XOF - UNDERPAID, currency: "XOF", status: "successful" });
		expect((await confirmPayment(short.id, { actor: "test", fetchImpl: fakeFetch }))?.state).toBe("review");
		const other = await checkout(orgId);
		paid.set(other.reference, { amount: PRO_MONTH_XOF, currency: "XAF", status: "successful" });
		expect((await confirmPayment(other.id, { actor: "test", fetchImpl: fakeFetch }))?.state).toBe("review");
		expect(await prepaidOf(orgId)).toBeUndefined();
		expect((await getOrgEntitlements(orgId, { mode: "cloud" })).standing).toBe("none");
	});

	it("records a failed payment without touching the plan", async () => {
		const orgId = await createOrg();
		const payment = await checkout(orgId);
		paid.set(payment.reference, { amount: PRO_MONTH_XOF, currency: "XOF", status: "failed" });
		expect((await confirmPayment(payment.id, { actor: "test", fetchImpl: fakeFetch }))?.state).toBe("failed");
		expect(await prepaidOf(orgId)).toBeUndefined();
	});
});

describe("end of a prepaid period", () => {
	it("keeps tracking through a short grace, then meets the paywall", async () => {
		const orgId = await createOrg();
		const payment = await checkout(orgId);
		paid.set(payment.reference, { amount: PRO_MONTH_XOF, currency: "XOF", status: "successful" });
		await confirmPayment(payment.id, { actor: "test", fetchImpl: fakeFetch });
		const { periodEnd } = await prepaidOf(orgId);

		const inGrace = await getOrgEntitlements(orgId, { mode: "cloud", now: new Date(periodEnd.getTime() + DAY) });
		expect(inGrace).toMatchObject({ planKey: "pro", standing: "grace", trackingActive: true });
		const after = new Date(periodEnd.getTime() + (PREPAID_GRACE_DAYS + 1) * DAY);
		const ended = await getOrgEntitlements(orgId, { mode: "cloud", now: after });
		expect(ended).toMatchObject({ planKey: null, standing: "none", trackingActive: false });
	});

	it("sends each reminder once per period", async () => {
		const orgId = await createOrg();
		const now = new Date();
		const periodEnd = new Date(now.getTime() + THREE * DAY);
		await db.insert(prepaidPlans).values({ organizationId: orgId, plan: "basic", periodStart: now, periodEnd });
		const first = (await claimDueNotices(now)).filter((notice) => notice.organizationId === orgId);
		expect(first.map((notice) => notice.kind)).toEqual(["reminder-7"]);
		expect((await claimDueNotices(now)).filter((notice) => notice.organizationId === orgId)).toEqual([]);
		const dayBefore = new Date(periodEnd.getTime() - DAY / THREE);
		expect(
			(await claimDueNotices(dayBefore)).filter((notice) => notice.organizationId === orgId).map((n) => n.kind),
		).toEqual(["reminder-1"]);
	});
});

describe("one way to pay at a time", () => {
	it("refuses mobile money while a card subscription renews, and starts after one set to end", async () => {
		const orgId = await createOrg();
		const cardEnds = new Date(Date.now() + CARD_DAYS_LEFT * DAY);
		await db.insert(subscription).values({
			id: `sub-${orgId}`,
			plan: "basic",
			referenceId: orgId,
			status: "active",
			periodEnd: cardEnds,
			cancelAtPeriodEnd: false,
		});
		const blocked = await startCheckout({
			organizationId: orgId,
			userId: "user-1",
			plan: "pro",
			months: 1,
			country: "CI",
			customer: { email: "owner@example.com", name: "Owner" },
			appUrl: "https://app.example",
			locale: "fr",
			fetchImpl: fakeFetch,
		});
		expect(blocked).toEqual({ ok: false, error: "stripe_active" });

		await db.update(subscription).set({ cancelAtPeriodEnd: true }).where(eq(subscription.referenceId, orgId));
		const payment = await checkout(orgId);
		paid.set(payment.reference, { amount: PRO_MONTH_XOF, currency: "XOF", status: "successful" });
		await confirmPayment(payment.id, { actor: "test", fetchImpl: fakeFetch });
		const period = await prepaidOf(orgId);
		expect(period.periodStart.getTime()).toBe(cardEnds.getTime());
		// The card subscription still runs until its end, and wins until then.
		expect((await getOrgEntitlements(orgId, { mode: "cloud" })).planKey).toBe("basic");
		await db.delete(subscription).where(eq(subscription.referenceId, orgId));
	});

	it("tells the card checkout that a prepaid period is running", async () => {
		const orgId = await createOrg();
		expect(await prepaidPeriodRunning(orgId)).toBeNull();
		const payment = await checkout(orgId);
		paid.set(payment.reference, { amount: PRO_MONTH_XOF, currency: "XOF", status: "successful" });
		await confirmPayment(payment.id, { actor: "test", fetchImpl: fakeFetch });
		expect(await prepaidPeriodRunning(orgId)).not.toBeNull();
	});
});

describe("reconciliation and refunds", () => {
	it("activates late confirmations and expires payments that never went through", async () => {
		const orgId = await createOrg();
		const late = await checkout(orgId);
		const abandoned = await checkout(orgId);
		await db
			.update(mobileMoneyPayments)
			.set({ createdAt: new Date(Date.now() - THREE * DAY) })
			.where(eq(mobileMoneyPayments.id, abandoned.id));
		paid.set(late.reference, { amount: PRO_MONTH_XOF, currency: "XOF", status: "successful" });
		paid.set(abandoned.reference, { amount: PRO_MONTH_XOF, currency: "XOF", status: "pending" });

		await reconcilePending({ fetchImpl: fakeFetch });
		const rows = await db.select().from(mobileMoneyPayments).where(eq(mobileMoneyPayments.organizationId, orgId));
		expect(rows.find((row) => row.id === late.id)?.status).toBe("succeeded");
		expect(rows.find((row) => row.id === abandoned.id)?.status).toBe("expired");
		expect((await getOrgEntitlements(orgId, { mode: "cloud" })).planKey).toBe("pro");
	});

	it("refunds once through the API and takes the months back", async () => {
		const orgId = await createOrg();
		const payment = await checkout(orgId);
		paid.set(payment.reference, { amount: PRO_MONTH_XOF, currency: "XOF", status: "successful" });
		await confirmPayment(payment.id, { actor: "test", fetchImpl: fakeFetch });
		const first = await refundPayment({ paymentId: payment.id, actor: "admin-1", revoke: true, fetchImpl: fakeFetch });
		// "completed" is Flutterwave's "initiated": paid out later, as the worker will see.
		expect(first).toEqual({ ok: true, status: "refund_pending" });
		const again = await refundPayment({ paymentId: payment.id, actor: "admin-1", revoke: true, fetchImpl: fakeFetch });
		expect(again).toEqual({ ok: false, error: "not_refundable" });
		const period = await prepaidOf(orgId);
		expect(period.periodEnd.getTime()).toBeLessThanOrEqual(Date.now() + DAY);
	});
});

describe("public endpoints", () => {
	it("refuses an oversized body before reading it, answers CinetPay's ping, and redirects returns to the page", async () => {
		const { handleMobileMoneyReturn, handleMobileMoneyWebhook, handleWebhookPing, MAX_WEBHOOK_BYTES } = await import(
			"../mobile-money-webhook"
		);
		const token = await webhookToken();
		const big = new Request(`https://app.example/api/mobile-money/webhook/flutterwave/${token}`, {
			method: "POST",
			headers: { "content-length": String(MAX_WEBHOOK_BYTES + 1), "verif-hash": SECRET_HASH },
			body: "x".repeat(MAX_WEBHOOK_BYTES + 1),
		});
		const HTTP_TOO_LARGE = 413;
		expect((await handleMobileMoneyWebhook(big, "flutterwave", token)).status).toBe(HTTP_TOO_LARGE);
		expect(handleWebhookPing().status).toBe(HTTP_OK);
		const back = handleMobileMoneyReturn("1f0c6e7e-0000-4000-8000-000000000000");
		const HTTP_SEE_OTHER = 303;
		expect(back.status).toBe(HTTP_SEE_OTHER);
		expect(back.headers.get("location")).toBe("/mobile-money/1f0c6e7e-0000-4000-8000-000000000000");
	});
});

describe("review fixes", () => {
	it("grants every first purchase when two are confirmed together", async () => {
		const runs = await Promise.all(
			[1, 2, THREE].map(async () => {
				const orgId = await createOrg();
				const [a, b] = [await checkout(orgId), await checkout(orgId)];
				paid.set(a.reference, { amount: a.amount, currency: "XOF", status: "successful" });
				paid.set(b.reference, { amount: b.amount, currency: "XOF", status: "successful" });
				await Promise.all([a, b].map((p) => confirmPayment(p.id, { actor: "test", fetchImpl: fakeFetch })));
				const rows = (await Promise.all([a, b].map((p) => paymentOf(p.id)))).sort(
					(x, y) => (x.activatedAt?.getTime() ?? 0) - (y.activatedAt?.getTime() ?? 0),
				);
				return { rows, period: await prepaidOf(orgId) };
			}),
		);
		for (const { rows, period } of runs) {
			expect(rows.map((row) => row.status)).toEqual(["succeeded", "succeeded"]);
			expect(period.periodEnd.getTime()).toBe(addMonths(rows[0].periodStart as Date, 2).getTime());
		}
	});

	it("takes back the value a refunded payment granted, converted after a change of plan", async () => {
		const orgId = await createOrg();
		const agency = await checkout(orgId, YEAR, "agency");
		await pay(agency);
		const starter = await checkout(orgId, 1, "starter");
		await pay(starter);
		const result = await refundPayment({ paymentId: agency.id, actor: "admin-1", revoke: true, fetchImpl: fakeFetch });
		expect(result.ok).toBe(true);
		const left = ((await prepaidOf(orgId)).periodEnd.getTime() - Date.now()) / DAY;
		// What is left is the Starter month paid for, not decades of Starter.
		expect(left).toBeGreaterThan(STARTER_MONTH_DAYS_MIN);
		expect(left).toBeLessThan(STARTER_MONTH_DAYS_MAX);
	});

	it("asks for an end date before taking back an old payment whose plan has changed", async () => {
		const orgId = await createOrg();
		const old = await checkout(orgId, 1, "pro");
		await pay(old);
		await pay(await checkout(orgId, 1, "starter"));
		await db.update(mobileMoneyPayments).set({ grantedMs: null }).where(eq(mobileMoneyPayments.id, old.id));
		const refused = await recordOfflineRefund({ paymentId: old.id, actor: "admin-1", reference: "R-1", revoke: true });
		expect(refused).toEqual({ ok: false, error: "revoke_needs_end_date" });
		expect((await paymentOf(old.id)).status).toBe("succeeded");
		const until = new Date(Date.now() + 10 * DAY);
		const done = await recordOfflineRefund({
			paymentId: old.id,
			actor: "admin-1",
			reference: "R-1",
			revoke: true,
			revokeUntil: until,
		});
		expect(done.ok).toBe(true);
		expect((await prepaidOf(orgId)).periodEnd.getTime()).toBe(until.getTime());
	});

	it("records a manual refund once when two administrators race, and shortens the period once", async () => {
		const orgId = await createOrg();
		await pay(await checkout(orgId, THREE));
		const second = await checkout(orgId);
		await pay(second);
		const before = (await prepaidOf(orgId)).periodEnd;
		const results = await Promise.all(
			[1, 2].map(() => recordOfflineRefund({ paymentId: second.id, actor: "admin-1", reference: "R-2", revoke: true })),
		);
		expect(results.filter((result) => result.ok)).toHaveLength(1);
		expect((await prepaidOf(orgId)).periodEnd.getTime()).toBe(addMonths(before, -1).getTime());
	});

	it("never refunds twice when the answer to a refund is lost, and follows it until paid out", async () => {
		const orgId = await createOrg();
		const payment = await checkout(orgId);
		await pay(payment);
		refunds.lose = true;
		const lost = await refundPayment({ paymentId: payment.id, actor: "admin-1", revoke: true, fetchImpl: fakeFetch });
		expect(lost).toEqual({ ok: false, error: "refund_unknown" });
		expect((await paymentOf(payment.id)).status).toBe("refund_unknown");
		refunds.lose = false;
		const retry = await refundPayment({ paymentId: payment.id, actor: "admin-1", revoke: true, fetchImpl: fakeFetch });
		expect(retry).toEqual({ ok: true, status: "refund_pending" });
		expect(refunds.posts).toBe(1);
		const made = refunds.made.at(-1);
		if (made) made.status = "completed-momo";
		await trackRefunds({ now: new Date(Date.now() + DAY), fetchImpl: fakeFetch });
		const settled = await paymentOf(payment.id);
		expect(settled.status).toBe("refunded");
		expect(settled.revokedAt).not.toBeNull();
	});

	it("renews during the grace days from the end of the period", async () => {
		const orgId = await createOrg();
		await pay(await checkout(orgId));
		const end = new Date(Date.now() - DAY);
		await db
			.update(prepaidPlans)
			.set({ periodEnd: end, anchorDay: null })
			.where(eq(prepaidPlans.organizationId, orgId));
		await pay(await checkout(orgId));
		expect((await prepaidOf(orgId)).periodEnd.getTime()).toBe(addMonths(end, 1).getTime());
	});

	it("activates a payment that failed, then went through on a second try on the same page", async () => {
		const orgId = await createOrg();
		const payment = await checkout(orgId);
		paid.set(payment.reference, { amount: payment.amount, currency: "XOF", status: "failed" });
		expect((await confirmPayment(payment.id, { actor: "test", fetchImpl: fakeFetch }))?.state).toBe("failed");
		paid.set(payment.reference, { amount: payment.amount, currency: "XOF", status: "successful" });
		await db
			.update(mobileMoneyPayments)
			.set({ lastCheckedAt: new Date(Date.now() - RECHECK_LATER) })
			.where(eq(mobileMoneyPayments.id, payment.id));
		await reconcilePending({ fetchImpl: fakeFetch });
		expect((await paymentOf(payment.id)).status).toBe("succeeded");
		expect((await getOrgEntitlements(orgId, { mode: "cloud" })).planKey).toBe("pro");
	});

	it("processes again a notification that found the payment still pending", async () => {
		const orgId = await createOrg();
		const payment = await checkout(orgId);
		const delivery = {
			provider: "flutterwave",
			token: await webhookToken(),
			headers: new Headers({ "verif-hash": SECRET_HASH }),
			rawBody: webhookBody(payment.reference),
			fetchImpl: fakeFetch,
		};
		paid.set(payment.reference, { amount: payment.amount, currency: "XOF", status: "pending" });
		expect((await receiveWebhook(delivery)).body).toMatchObject({ state: "pending" });
		paid.set(payment.reference, { amount: payment.amount, currency: "XOF", status: "successful" });
		expect((await receiveWebhook(delivery)).activatedPaymentId).toBe(payment.id);
	});

	it("starts a scheduled period at once when the card subscription it waited for is deleted early", async () => {
		const orgId = await createOrg();
		const cardEnds = new Date(Date.now() + CARD_DAYS_LEFT * DAY);
		await db.insert(subscription).values({
			id: `sub-${orgId}`,
			plan: "basic",
			referenceId: orgId,
			status: "active",
			periodEnd: cardEnds,
			cancelAtPeriodEnd: true,
		});
		await pay(await checkout(orgId));
		const scheduled = await prepaidOf(orgId);
		await db.update(subscription).set({ status: "canceled" }).where(eq(subscription.referenceId, orgId));
		// Not before its start: the days between now and the card's end were never paid for.
		expect((await getOrgEntitlements(orgId, { mode: "cloud" })).standing).toBe("none");
		expect(await startOrphanedPeriods()).toBeGreaterThanOrEqual(1);
		const moved = await prepaidOf(orgId);
		expect(moved.periodEnd.getTime() - moved.periodStart.getTime()).toBe(
			scheduled.periodEnd.getTime() - scheduled.periodStart.getTime(),
		);
		expect((await getOrgEntitlements(orgId, { mode: "cloud" })).planKey).toBe("pro");
		await db.delete(subscription).where(eq(subscription.referenceId, orgId));
	});

	it("keeps the one-free-organization rule once a prepaid period has run out", async () => {
		// The free plan reads the deployment mode from the environment.
		vi.stubEnv("DEPLOYMENT_MODE", "cloud");
		const userId = `user-${randomUUID()}`;
		const first = await createOrg();
		expect(await activateFreePlan(first, userId)).toEqual({ ok: true });
		const second = await createOrg();
		const past = new Date(Date.now() - (PREPAID_GRACE_DAYS + 2) * DAY);
		await db.insert(prepaidPlans).values({ organizationId: second, plan: "pro", periodStart: past, periodEnd: past });
		expect((await getOrgEntitlements(second, { mode: "cloud" })).standing).toBe("none");
		expect(await activateFreePlan(second, userId)).toEqual({ ok: false, reason: "already-used" });
	});

	it("puts a provider transaction already used by another payment aside instead of failing", async () => {
		const orgId = await createOrg();
		const first = await checkout(orgId);
		expect((await pay(first, { id: "DUP-1" }))?.state).toBe("activated");
		const second = await checkout(orgId);
		expect((await pay(second, { id: "DUP-1" }))?.state).toBe("review");
		expect((await paymentOf(second.id)).failureReason).toBe("duplicate_transaction");
	});

	it("leaves a payment confirmed very late, or never verifiable, to an administrator", async () => {
		const orgId = await createOrg();
		const late = await checkout(orgId);
		await db
			.update(mobileMoneyPayments)
			.set({ status: "expired", createdAt: new Date(Date.now() - LATE_DAYS * DAY) })
			.where(eq(mobileMoneyPayments.id, late.id));
		expect((await pay(late))?.state).toBe("review");
		expect(await prepaidOf(orgId)).toBeUndefined();

		const lost = await checkout(orgId);
		// Made under keys of the other mode: the provider cannot be asked about it with the current ones.
		await db
			.update(mobileMoneyPayments)
			.set({ mode: "test", createdAt: new Date(Date.now() - THREE * DAY) })
			.where(eq(mobileMoneyPayments.id, lost.id));
		await reconcilePending({ now: new Date(Date.now() + RECHECK_LATER), fetchImpl: fakeFetch });
		const row = await paymentOf(lost.id);
		expect(row).toMatchObject({ status: "review" });
		expect(row.lastCheckedAt).not.toBeNull();
	});
});

// Last: switches the provider to a test account.
describe("test accounts", () => {
	it("are never offered to customers, and grant a plan only to listed test organizations", async () => {
		const customer = await createOrg();
		const tester = await createOrg();
		const livePayment = await checkout(customer);
		await configureFlutterwave(TEST_SECRET_KEY, [tester]);
		expect(await setProviderEnabled("flutterwave", true, "admin-1")).toEqual({ ok: false, error: "test_mode" });
		expect(await providersForCountry("CI", customer)).toEqual([]);
		expect(await providersForCountry("CI", tester)).toEqual(["flutterwave"]);
		await expect(checkout(customer)).rejects.toThrow("no_provider");

		const testPayment = await checkout(tester);
		expect(testPayment.mode).toBe("test");
		expect((await pay(testPayment))?.state).toBe("activated");
		expect((await getOrgEntitlements(tester, { mode: "cloud" })).planKey).toBe("pro");

		// A test-mode payment of an organization that is not listed: put aside, even by hand.
		await db.update(mobileMoneyPayments).set({ mode: "test" }).where(eq(mobileMoneyPayments.id, livePayment.id));
		expect((await pay(livePayment))?.state).toBe("review");
		expect((await activateManually(livePayment.id, "admin-1", "seen in the dashboard"))?.state).toBe("review");
		expect(await prepaidOf(customer)).toBeUndefined();
	});
});
