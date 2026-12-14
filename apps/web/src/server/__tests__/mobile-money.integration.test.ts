import { randomUUID } from "node:crypto";
import { addMonths, PREPAID_GRACE_DAYS, type PrepaidMonths } from "@workspace/config/mobile-money";
import { PLANS } from "@workspace/config/plans";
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
	claimDueNotices,
	confirmPayment,
	listProviderConfigs,
	prepaidPeriodRunning,
	providersForCountry,
	receiveWebhook,
	reconcilePending,
	refundPayment,
	saveProviderConfig,
	setProviderEnabled,
	startCheckout,
	testProviderConfig,
} from "@workspace/lib/mobile-money";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const DAY = 86_400_000;
const PRO_MONTH_XOF = 149_000;
const THREE = 3;
const ACTIVATION_RACE = 4;
const SECRET_HASH = "integration-test-webhook-hash";
const SECRET_KEY = "FLWSECK_TEST-integration0000000000-X";
const FLW_ID_BASE = 900_000;
const UNDERPAID = 1_000;
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const CARD_DAYS_LEFT = 10;

type Answer = { status?: number; body: unknown };

/** Flutterwave as its documentation answers, with what each reference "was paid" set by the test. */
const paid = new Map<string, { amount: number; currency: string; status: string }>();
let transactionCounter = FLW_ID_BASE;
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
					id: `${reference}-tx`,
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
	if (url.endsWith("/refund"))
		return { body: { status: "success", data: { id: transactionCounter, status: "completed-momo" } } };
	return { status: HTTP_NOT_FOUND, body: { status: "error", message: `unexpected ${url}` } };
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

beforeEach(() => paid.clear());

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
	it("keeps tracking through a short grace, then returns to the free plan", async () => {
		const orgId = await createOrg();
		const payment = await checkout(orgId);
		paid.set(payment.reference, { amount: PRO_MONTH_XOF, currency: "XOF", status: "successful" });
		await confirmPayment(payment.id, { actor: "test", fetchImpl: fakeFetch });
		const { periodEnd } = await prepaidOf(orgId);

		const inGrace = await getOrgEntitlements(orgId, { mode: "cloud", now: new Date(periodEnd.getTime() + DAY) });
		expect(inGrace).toMatchObject({ planKey: "pro", standing: "grace", trackingActive: true });
		const after = new Date(periodEnd.getTime() + (PREPAID_GRACE_DAYS + 1) * DAY);
		const ended = await getOrgEntitlements(orgId, { mode: "cloud", now: after });
		expect(ended).toMatchObject({ planKey: "free", standing: "active", maxBrands: PLANS.free.maxBrands });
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
		expect(first).toEqual({ ok: true, status: "refunded" });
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
