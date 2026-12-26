import { createPublicKey, generateKeyPairSync, randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { addMonths, PREPAID_GRACE_DAYS, type PrepaidMonths } from "@workspace/config/mobile-money";
import { PLANS } from "@workspace/config/plans";
import { activateFreePlan } from "@workspace/lib/agency";
import { paymentConflicts } from "@workspace/lib/billing/alerts";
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
	clearPawaPayKeyCache,
	confirmPayment,
	confirmSigningKey,
	coveredCountries,
	createSigningKey,
	listProviderConfigs,
	PAWAPAY_API,
	prepaidPeriodRunning,
	providersForCountry,
	receiveWebhook,
	reconcilePending,
	recordOfflineRefund,
	refreshProviderAccount,
	refundPayment,
	saveProviderConfig,
	setProviderEnabled,
	signRequest,
	startCheckout,
	startOrphanedPeriods,
	testProviderConfig,
	trackRefunds,
	verifyCallbackSignature,
	webhookAddress,
} from "@workspace/lib/mobile-money";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mobileMoneyOptions } from "@/server/mobile-money-core";

/** The console's server functions as the browser calls them: input validated, then the handler. */
type Schema = { parse: (input: unknown) => unknown };
type Handler = (input: { data: unknown }) => Promise<unknown>;

vi.mock("@tanstack/react-start", () => {
	function builder() {
		let schema: Schema | null = null;
		const self = {
			validator: (next: Schema) => {
				schema = next;
				return self;
			},
			handler: (handler: Handler) => async (input: { data: unknown }) =>
				handler({ data: schema ? schema.parse(input.data) : input.data }),
		};
		return self;
	}
	return { createServerFn: () => builder() };
});
vi.mock("@/lib/auth/helpers", () => {
	const session = async () => ({
		user: { id: "admin-1", email: "admin@example.com", name: "Admin", role: "admin" },
		session: { id: "s" },
	});
	return { isAdmin: () => true, requireAuthSession: session, requirePlatformAdmin: session };
});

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
const HTTP_FORBIDDEN = 403;
const CARD_DAYS_LEFT = 10;
const KIB = 1024;

type Answer = { status?: number; body: unknown };

/** Flutterwave as its documentation answers, with what each reference "was paid" set by the test. */
const paid = new Map<string, { amount: number; currency: string; status: string; id?: string }>();
let transactionCounter = FLW_ID_BASE;
/** How the refund endpoint behaves: answers, or loses the answer (a gateway error) after recording the refund. */
const refunds = { lose: false, made: [] as { id: number; txId: string; status: string }[], posts: 0 };
const fakeFetch = async (url: string, init?: RequestInit): Promise<Response> => {
	const answer = await asyncRoute(url, init);
	return new Response(JSON.stringify(answer.body), { status: answer.status ?? HTTP_OK });
};

/** The answers that need to wait for something: a signature check, or a test changing the setup meanwhile. */
async function asyncRoute(url: string, init?: RequestInit): Promise<Answer> {
	const path = url.startsWith(PAWAPAY_API.test) || url.startsWith(PAWAPAY_API.live) ? new URL(url).pathname : "";
	if (path === "/v2/active-conf" && pawaPay.beforeAccountAnswer) {
		const hook = pawaPay.beforeAccountAnswer;
		pawaPay.beforeAccountAnswer = null;
		await hook();
	}
	if (path === "/v2/paymentpage" && String(init?.body) === "{}") return pawaPaySignatureGate(url, init);
	return route(url, init);
}

function route(url: string, init?: RequestInit): Answer {
	const pawaPayAnswer = pawaPayRoute(url, init);
	if (pawaPayAnswer) return pawaPayAnswer;
	if (url.endsWith("/balances")) return { body: { status: "success", data: [] } };
	if (url.endsWith("/payments") && init?.method === "POST") {
		const body = JSON.parse(String(init.body)) as { tx_ref: string };
		return {
			body: {
				status: "success",
				message: "Hosted Link",
				data: { link: `https://checkout.flutterwave.com/v3/hosted/pay/${body.tx_ref}` },
			},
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

	it("holds a payment confirmed while a renewing card covers the period for review, granting nothing", async () => {
		const orgId = await createOrg();
		const payment = await checkout(orgId);
		// The customer paid by card while the mobile money approval was slow.
		await db.insert(subscription).values({
			id: `sub-${orgId}`,
			plan: "pro",
			referenceId: orgId,
			status: "active",
			periodEnd: new Date(Date.now() + CARD_DAYS_LEFT * DAY),
			cancelAtPeriodEnd: false,
		});
		const outcome = await pay(payment);
		expect(outcome?.state).toBe("review");
		expect(await paymentOf(payment.id)).toMatchObject({ status: "review", failureReason: "stripe_active" });
		expect((await paymentConflicts(new Date())).map((conflict) => conflict.id)).toContain(`mm:${payment.id}`);
		expect(await prepaidOf(orgId)).toBeUndefined();
		await db.delete(subscription).where(eq(subscription.referenceId, orgId));
	});

	it("offers to end a card refused at renewal instead of asking to cancel it in the portal", async () => {
		const orgId = await createOrg();
		await db.insert(subscription).values({
			id: `sub-${orgId}`,
			plan: "pro",
			referenceId: orgId,
			status: "past_due",
			periodStart: new Date(Date.now() - DAY),
			periodEnd: new Date(Date.now() + CARD_DAYS_LEFT * DAY),
			cancelAtPeriodEnd: true,
		});
		expect((await mobileMoneyOptions(orgId)).blocker).toBe("card_unpaid");
		await db
			.update(subscription)
			.set({ status: "active", cancelAtPeriodEnd: false })
			.where(eq(subscription.referenceId, orgId));
		expect((await mobileMoneyOptions(orgId)).blocker).toBe("stripe_active");
		await db.delete(subscription).where(eq(subscription.referenceId, orgId));
	});

	it("holds a payment confirmed after its organization was erased for review", async () => {
		const orgId = await createOrg();
		const payment = await checkout(orgId);
		await db.delete(organization).where(eq(organization.id, orgId));
		const outcome = await pay(payment);
		expect(outcome?.state).toBe("review");
		expect(await paymentOf(payment.id)).toMatchObject({
			status: "review",
			failureReason: "organization_erased",
			organizationId: null,
		});
		expect((await paymentConflicts(new Date())).map((conflict) => conflict.id)).toContain(`mm:${payment.id}`);
		await db.delete(mobileMoneyPayments).where(eq(mobileMoneyPayments.id, payment.id));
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

/** pawaPay as its v2 documentation answers: deposits and refunds by our ids, the account's configuration, its callback key. */
const pawaPay = {
	deposits: new Map<string, { status: string; amount: string; currency: string }>(),
	refunds: new Map<string, { status: string; depositId: string }>(),
	pages: [] as { body: Record<string, unknown>; headers: Headers }[],
	refundPosts: 0,
	refundReads: 0,
	loseRefund: false,
	/** Public keys added in the dashboard, checked when the account accepts only signed requests. */
	knownKeys: new Map<string, string>(),
	/** Called before the active configuration is answered: lets a test change the setup meanwhile. */
	beforeAccountAnswer: null as null | (() => Promise<void>),
};
const PAWAPAY_TOKEN = "eyJhbGciOiJFUzI1NiJ9.integration-sandbox-token.signature";
const PAWAPAY_KEY_ID = "HTTP_EC_P256_KEY:1";
const PAWAPAY_KEYS = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const PAWAPAY_PRIVATE = PAWAPAY_KEYS.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const PAWAPAY_PUBLIC = PAWAPAY_KEYS.publicKey.export({ type: "spki", format: "pem" }).toString();
const APP_URL = "https://app.example";
const HTTP_SERVER_ERROR = 500;
const ABANDONED_LATER = 25 * MINUTE;
const STILL_ON_PAGE = 5 * MINUTE;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const PAWAPAY_ACCOUNT = {
	companyName: "Example Merchant",
	signatureConfiguration: { signedRequestsOnly: false as boolean, signedCallbacks: true },
	countries: [
		{
			country: "CIV",
			providers: [
				{
					provider: "ORANGE_CIV",
					nameDisplayedToCustomer: "Orange Money",
					currencies: [{ currency: "XOF", operationTypes: { DEPOSIT: { minAmount: "100", maxAmount: "2000000" } } }],
				},
			],
		},
		{
			country: "CMR",
			providers: [
				{
					provider: "MTN_MOMO_CMR",
					currencies: [{ currency: "XAF", operationTypes: { DEPOSIT: { minAmount: "100", maxAmount: "2000000" } } }],
				},
			],
		},
		{
			country: "GHA",
			providers: [{ provider: "MTN_MOMO_GHA", currencies: [{ currency: "GHS", operationTypes: { DEPOSIT: {} } }] }],
		},
	],
};

function pawaPayDeposit(depositId: string): Answer {
	const deposit = pawaPay.deposits.get(depositId);
	if (!deposit) return { body: { status: "NOT_FOUND" } };
	return {
		body: {
			status: "FOUND",
			data: {
				depositId,
				...deposit,
				country: "CIV",
				payer: { type: "MMO", accountDetails: { phoneNumber: "2250734567890", provider: "ORANGE_CIV" } },
				created: new Date().toISOString(),
				providerTransactionId: `OP-${depositId.slice(0, 8)}`,
			},
		},
	};
}

function pawaPayRefund(body: { refundId: string; depositId: string }): Answer {
	pawaPay.refundPosts += 1;
	const known = pawaPay.refunds.has(body.refundId);
	if (!known) pawaPay.refunds.set(body.refundId, { status: "ACCEPTED", depositId: body.depositId });
	if (pawaPay.loseRefund)
		return { status: HTTP_SERVER_ERROR, body: { failureReason: { failureCode: "UNKNOWN_ERROR" } } };
	return { body: { refundId: body.refundId, status: known ? "DUPLICATE_IGNORED" : "ACCEPTED" } };
}

function pawaPayRoute(url: string, init?: RequestInit): Answer | null {
	if (!url.startsWith(PAWAPAY_API.test) && !url.startsWith(PAWAPAY_API.live)) return null;
	const path = new URL(url).pathname;
	if (path === "/v2/active-conf") return { body: PAWAPAY_ACCOUNT };
	if (path === "/v2/availability") {
		return {
			body: [
				{
					country: "CIV",
					providers: [
						{ provider: "ORANGE_CIV", operationTypes: [{ operationType: "DEPOSIT", status: "OPERATIONAL" }] },
					],
				},
			],
		};
	}
	if (path === "/v2/public-key/http") return { body: [{ id: PAWAPAY_KEY_ID, key: PAWAPAY_PUBLIC }] };
	if (path === "/v2/paymentpage") {
		const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
		if (!body.depositId) return null;
		pawaPay.pages.push({ body, headers: new Headers(init?.headers) });
		return { body: { redirectUrl: `https://sandbox.paywith.pawapay.io/?token=${String(body.depositId)}` } };
	}
	if (path === "/v2/refunds" && init?.method === "POST") return pawaPayRefund(JSON.parse(String(init.body)));
	const refund = path.match(/^\/v2\/refunds\/(.+)$/)?.[1];
	if (refund) {
		pawaPay.refundReads += 1;
		const entry = pawaPay.refunds.get(refund);
		return entry
			? { body: { status: "FOUND", data: { refundId: refund, ...entry } } }
			: { body: { status: "NOT_FOUND" } };
	}
	const deposit = path.match(/^\/v2\/deposits\/(.+)$/)?.[1];
	return deposit ? pawaPayDeposit(deposit) : null;
}

/** pawaPay's own check of a signed financial request, when the account accepts only signed ones. */
async function pawaPaySignatureGate(url: string, init?: RequestInit): Promise<Answer> {
	const headers = new Headers(init?.headers);
	const reject = { status: HTTP_FORBIDDEN, body: { failureReason: { failureCode: "HTTP_SIGNATURE_ERROR" } } };
	if (PAWAPAY_ACCOUNT.signatureConfiguration.signedRequestsOnly) {
		const check = await verifyCallbackSignature({
			headers,
			rawBody: String(init?.body ?? ""),
			url,
			keyFor: async (keyId) => {
				const pem = pawaPay.knownKeys.get(keyId);
				return pem ? createPublicKey(pem) : null;
			},
		});
		if (!check.ok) return reject;
	}
	return { status: HTTP_BAD_REQUEST, body: { failureReason: { failureCode: "MISSING_PARAMETER" } } };
}

async function pawaPayToken(): Promise<string> {
	const [row] = await db.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, "pawapay"));
	return row.webhookToken;
}

/** A callback as pawaPay sends it: signed with its key over the address configured in its dashboard. */
async function pawaPayCallback(body: Record<string, unknown>, signer = PAWAPAY_PRIVATE) {
	const token = await pawaPayToken();
	const rawBody = JSON.stringify(body);
	const headers = new Headers(
		signRequest({
			method: "POST",
			url: webhookAddress(APP_URL, "pawapay", token),
			body: rawBody,
			contentType: "application/json",
			keyId: PAWAPAY_KEY_ID,
			privateKeyPem: signer,
		}),
	);
	return receiveWebhook({ provider: "pawapay", token, headers, rawBody, appUrl: APP_URL, fetchImpl: fakeFetch });
}

async function configurePawaPay(mode: "test" | "live", testOrganizationIds: string[] = []) {
	const saved = await saveProviderConfig({
		provider: "pawapay",
		mode,
		countries: ["SN"],
		credentials: { apiToken: PAWAPAY_TOKEN },
		testOrganizationIds,
		actor: "admin-1",
	});
	expect(saved.ok).toBe(true);
	expect((await testProviderConfig("pawapay", "admin-1", fakeFetch)).testOk).toBe(true);
	if (mode === "live") expect((await setProviderEnabled("pawapay", true, "admin-1")).ok).toBe(true);
}

// After the Flutterwave suites: starts again from no provider at all.
describe("pawaPay", () => {
	let tester = "";
	let customer = "";

	beforeAll(async () => {
		await db.delete(mobileMoneyProviders);
		await db.delete(mobileMoneyWebhookReceipts);
		clearPawaPayKeyCache();
		tester = await createOrg();
		customer = await createOrg();
		await configurePawaPay("test", [tester]);
	});

	it("reads the open countries from the account and keeps its sandbox for test organizations", async () => {
		const configs = await listProviderConfigs();
		expect(configs.map((config) => config.provider)).toEqual(["pawapay", "flutterwave"]);
		const [view] = configs;
		// Ghana collects in cedis, which Mentazia has no prices for; the form's "SN" is ignored.
		expect(view.countries).toEqual(["CI", "CM"]);
		expect(view.account?.config?.companyName).toBe("Example Merchant");
		expect(JSON.stringify(view)).not.toContain(PAWAPAY_TOKEN);
		expect(await setProviderEnabled("pawapay", true, "admin-1")).toEqual({ ok: false, error: "test_mode" });
		expect(await providersForCountry("CI", customer)).toEqual([]);
		expect(await providersForCountry("CI", tester)).toEqual(["pawapay"]);
		expect(await providersForCountry("GH", tester)).toEqual([]);
		await expect(checkout(customer)).rejects.toThrow("no_provider");
	});

	it("can no longer set up or switch on CinetPay, even with an old enabled row", async () => {
		const saved = await saveProviderConfig({
			provider: "cinetpay",
			mode: "live",
			countries: ["SN"],
			credentials: { apiKey: "12345678901234567890", siteId: "445566", secretKey: "cinetpay-secret-key" },
			actor: "admin-1",
		});
		expect(saved).toEqual({ ok: false, error: "provider_retired" });
		await db.insert(mobileMoneyProviders).values({
			provider: "cinetpay",
			mode: "live",
			enabled: true,
			testOk: true,
			sealedCredentials: "v1.x.y.z",
			credentialHint: "site 445566",
			countries: ["SN"],
			webhookToken: `mzw_${randomUUID()}`,
		});
		expect(await providersForCountry("SN")).toEqual([]);
		expect(await setProviderEnabled("cinetpay", true, "admin-1")).toEqual({ ok: false, error: "provider_retired" });
		await db.delete(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, "cinetpay"));
	});

	it("opens the payment page with our UUID and activates once, only after asking pawaPay", async () => {
		const payment = await checkout(tester);
		expect(payment).toMatchObject({ provider: "pawapay", mode: "test", amount: PRO_MONTH_XOF, currency: "XOF" });
		expect(payment.reference).toMatch(UUID);
		expect(pawaPay.pages.at(-1)?.body).toMatchObject({
			depositId: payment.reference,
			amountDetails: { amount: String(PRO_MONTH_XOF), currency: "XOF" },
			country: "CIV",
			returnUrl: `${APP_URL}/api/mobile-money/return/${payment.id}`,
		});

		const callback = { depositId: payment.reference, status: "COMPLETED", amount: "149000.00", currency: "XOF" };
		// The callback says COMPLETED, pawaPay asked directly says PROCESSING: nothing happens yet.
		pawaPay.deposits.set(payment.reference, { status: "PROCESSING", amount: "149000.00", currency: "XOF" });
		expect((await pawaPayCallback(callback)).body).toMatchObject({ state: "pending" });
		const forger = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
		const forged = await pawaPayCallback(callback, forger.export({ type: "pkcs8", format: "pem" }).toString());
		expect(forged.httpStatus).toBe(HTTP_UNAUTHORIZED);
		expect((await paymentOf(payment.id)).status).toBe("pending");

		pawaPay.deposits.set(payment.reference, { status: "COMPLETED", amount: "149000.00", currency: "XOF" });
		const first = await pawaPayCallback(callback);
		expect(first.activatedPaymentId).toBe(payment.id);
		const replay = await pawaPayCallback(callback);
		expect(replay.body).toMatchObject({ duplicate: true });
		expect((await confirmPayment(payment.id, { actor: "poll", fetchImpl: fakeFetch }))?.state).toBe("already_done");
		const row = await paymentOf(payment.id);
		expect(row).toMatchObject({ status: "succeeded", paymentMethod: "ORANGE_CIV", payerPhoneMasked: "•••• 90" });
		expect((await prepaidOf(tester)).periodEnd.getTime()).toBe(addMonths(row.periodStart as Date, 1).getTime());
		expect((await getOrgEntitlements(tester, { mode: "cloud" })).planKey).toBe("pro");
	});

	it("extends the period with the next payment", async () => {
		const before = (await prepaidOf(tester)).periodEnd;
		const payment = await checkout(tester, THREE);
		pawaPay.deposits.set(payment.reference, { status: "COMPLETED", amount: String(payment.amount), currency: "XOF" });
		expect((await confirmPayment(payment.id, { actor: "poll", fetchImpl: fakeFetch }))?.state).toBe("activated");
		expect((await prepaidOf(tester)).periodEnd.getTime()).toBe(addMonths(before, THREE).getTime());
	});

	it("waits while the customer is on the page, then counts an unknown deposit as abandoned", async () => {
		const payment = await checkout(tester);
		const at = (delay: number) => new Date(payment.createdAt.getTime() + delay);
		const early = await confirmPayment(payment.id, { actor: "poll", fetchImpl: fakeFetch, now: at(STILL_ON_PAGE) });
		expect(early?.state).toBe("pending");
		const late = await confirmPayment(payment.id, { actor: "poll", fetchImpl: fakeFetch, now: at(ABANDONED_LATER) });
		expect(late?.state).toBe("failed");
		expect((await paymentOf(payment.id)).failureReason).toBe("abandoned");
	});

	it("signs financial requests only once the administrator confirms the key is in pawaPay", async () => {
		const created = await createSigningKey("pawapay", "admin-1");
		if (!created.ok) throw new Error(created.error);
		const pending = created.config.signing?.pending;
		expect(pending?.publicKeyPem).toContain("BEGIN PUBLIC KEY");
		expect(JSON.stringify(created.config)).not.toContain("PRIVATE KEY");
		const [row] = await db.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, "pawapay"));
		expect(JSON.stringify(row.signingKeys)).not.toContain("PRIVATE KEY");

		await checkout(tester);
		expect(pawaPay.pages.at(-1)?.headers.has("signature")).toBe(false);
		expect((await confirmSigningKey("pawapay", pending?.keyId ?? "", "admin-1")).ok).toBe(true);
		const signed = await checkout(tester);
		const page = pawaPay.pages.at(-1);
		const check = await verifyCallbackSignature({
			headers: page?.headers ?? new Headers(),
			rawBody: JSON.stringify(page?.body),
			url: `${PAWAPAY_API.test}/v2/paymentpage`,
			keyFor: async (keyId) => (keyId === pending?.keyId ? createPublicKey(pending.publicKeyPem) : null),
		});
		expect(check).toEqual({ ok: true, keyId: pending?.keyId });
		expect(signed.reference).toMatch(UUID);

		// Production is another dashboard: the key waits for confirmation there, and nothing is signed meanwhile.
		const moved = await saveProviderConfig({ provider: "pawapay", mode: "live", countries: [], actor: "admin-1" });
		expect(moved.ok && moved.config.signing).toEqual({
			active: null,
			pending: expect.objectContaining({ keyId: pending?.keyId }),
		});
		await saveProviderConfig({ provider: "pawapay", mode: "test", countries: [], actor: "admin-1" });
		await testProviderConfig("pawapay", "admin-1", fakeFetch);
	});

	it("refunds under one id of ours, never twice, and settles on pawaPay's signed refund callback", async () => {
		const org = await createOrg();
		await saveProviderConfig({
			provider: "pawapay",
			mode: "test",
			countries: [],
			testOrganizationIds: [tester, org],
			actor: "admin-1",
		});
		const payment = await checkout(org);
		pawaPay.deposits.set(payment.reference, { status: "COMPLETED", amount: "149000", currency: "XOF" });
		await confirmPayment(payment.id, { actor: "poll", fetchImpl: fakeFetch });
		const paidUntil = (await prepaidOf(org)).periodEnd;

		pawaPay.loseRefund = true;
		const lost = await refundPayment({ paymentId: payment.id, actor: "admin-1", revoke: true, fetchImpl: fakeFetch });
		expect(lost).toEqual({ ok: false, error: "refund_unknown" });
		const refundId = (await paymentOf(payment.id)).refundReference ?? "";
		expect(refundId).toMatch(UUID);

		pawaPay.loseRefund = false;
		const again = await refundPayment({ paymentId: payment.id, actor: "admin-1", revoke: true, fetchImpl: fakeFetch });
		expect(again).toEqual({ ok: true, status: "refund_pending" });
		expect(pawaPay.refundPosts).toBe(1);
		expect((await prepaidOf(org)).periodEnd.getTime()).toBeLessThan(paidUntil.getTime());

		pawaPay.refunds.set(refundId, { status: "COMPLETED", depositId: payment.reference });
		const settled = await pawaPayCallback({ refundId, status: "COMPLETED", amount: "149000.00", currency: "XOF" });
		expect(settled.body).toMatchObject({ state: "refund_settled" });
		expect((await paymentOf(payment.id)).status).toBe("refunded");
	});

	it("prefers pawaPay where it and Flutterwave both collect, and keeps Flutterwave for the rest", async () => {
		await db.delete(mobileMoneyProviders);
		await configurePawaPay("live");
		await configureFlutterwave(SECRET_KEY);
		expect(await providersForCountry("CI")).toEqual(["pawapay", "flutterwave"]);
		expect(await providersForCountry("SN")).toEqual(["flutterwave"]);
		expect(await coveredCountries()).toEqual({ CI: ["pawapay", "flutterwave"], CM: ["pawapay"], SN: ["flutterwave"] });

		const org = await createOrg();
		const ivorian = await checkout(org);
		expect(ivorian).toMatchObject({ provider: "pawapay", mode: "live" });
		const senegal = await startCheckout({
			organizationId: org,
			userId: "user-1",
			plan: "pro",
			months: 1,
			country: "SN",
			provider: "pawapay",
			customer: { email: "owner@example.com", name: "Owner" },
			appUrl: APP_URL,
			locale: "fr",
			fetchImpl: fakeFetch,
		});
		expect(senegal.ok && (await paymentOf(senegal.paymentId)).provider).toBe("flutterwave");
	});
});

const OTHER_PAWAPAY_TOKEN = "eyJhbGciOiJFUzI1NiJ9.another-merchant-account.signature";
const LOCK_HOLD_MS = 300;

async function useToken(apiToken: string, mode: "test" | "live" = "test", testOrganizationIds?: string[]) {
	const saved = await saveProviderConfig({
		provider: "pawapay",
		mode,
		countries: [],
		credentials: { apiToken },
		testOrganizationIds,
		actor: "admin-1",
	});
	expect(saved.ok).toBe(true);
	expect((await testProviderConfig("pawapay", "admin-1", fakeFetch)).testOk).toBe(true);
}

async function paidPawaPay(organizationId: string) {
	const payment = await checkout(organizationId);
	pawaPay.deposits.set(payment.reference, { status: "COMPLETED", amount: String(payment.amount), currency: "XOF" });
	expect((await confirmPayment(payment.id, { actor: "poll", fetchImpl: fakeFetch }))?.state).toBe("activated");
	return paymentOf(payment.id);
}

async function signingKeysOf() {
	const [row] = await db.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, "pawapay"));
	return row.signingKeys;
}

// After the pawaPay suite: starts again from a sandbox pawaPay account only.
describe("pawaPay security review", () => {
	let tester = "";

	beforeAll(async () => {
		await db.delete(mobileMoneyProviders);
		await db.delete(mobileMoneyWebhookReceipts);
		clearPawaPayKeyCache();
		tester = await createOrg();
		await useToken(PAWAPAY_TOKEN, "test", [tester]);
	});

	beforeEach(async () => {
		const [row] = await db.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, "pawapay"));
		if (row.mode !== "test" || !(await providersForCountry("CI", tester)).length) {
			await useToken(PAWAPAY_TOKEN, "test", [tester]);
		}
	});

	it("never counts a payment as abandoned once the token is another account's: it waits for an administrator", async () => {
		const payment = await checkout(tester);
		expect(payment.accountFingerprint).toMatch(/^[0-9a-f]{64}$/);
		expect(payment.accountFingerprint).not.toContain(PAWAPAY_TOKEN);
		await useToken(OTHER_PAWAPAY_TOKEN);
		const later = new Date(payment.createdAt.getTime() + ABANDONED_LATER);
		const outcome = await confirmPayment(payment.id, { actor: "worker", fetchImpl: fakeFetch, now: later });
		expect(outcome?.state).toBe("review");
		expect((await paymentOf(payment.id)).failureReason).toBe("provider_account_changed");

		// The old account's token is back: an administrator's check finds the payment and activates it.
		await useToken(PAWAPAY_TOKEN);
		pawaPay.deposits.set(payment.reference, { status: "COMPLETED", amount: String(payment.amount), currency: "XOF" });
		expect((await confirmPayment(payment.id, { actor: "admin", fetchImpl: fakeFetch }))?.state).toBe("activated");
	});

	it("refunds, follows refunds and resends callbacks only with the mode and account a payment was made with", async () => {
		const { resendPaymentNotification } = await import("@workspace/lib/mobile-money");
		const payment = await paidPawaPay(tester);
		const posts = pawaPay.refundPosts;

		await useToken(OTHER_PAWAPAY_TOKEN);
		const refund = () =>
			refundPayment({ paymentId: payment.id, actor: "admin-1", revoke: false, fetchImpl: fakeFetch });
		expect(await refund()).toEqual({ ok: false, error: "provider_account_changed" });
		expect(await resendPaymentNotification(payment.id, "admin-1", fakeFetch)).toEqual({
			ok: false,
			message: "provider_account_changed",
		});
		await useToken(PAWAPAY_TOKEN, "live");
		expect(await refund()).toEqual({ ok: false, error: "provider_mode_changed" });
		expect(pawaPay.refundPosts).toBe(posts);

		// A refund already under way is not followed with the other account's keys either, and does not hold up the rest.
		await useToken(OTHER_PAWAPAY_TOKEN);
		const refundId = randomUUID();
		await db
			.update(mobileMoneyPayments)
			.set({ status: "refund_pending", refundReference: refundId, refundRequestedAt: new Date(0), lastCheckedAt: null })
			.where(eq(mobileMoneyPayments.id, payment.id));
		pawaPay.refunds.set(refundId, { status: "COMPLETED", depositId: payment.reference });
		const reads = pawaPay.refundReads;
		await trackRefunds({ fetchImpl: fakeFetch });
		const held = await paymentOf(payment.id);
		expect(pawaPay.refundReads).toBe(reads);
		expect(held).toMatchObject({ status: "refund_pending", failureReason: "provider_account_changed" });
		expect(held.lastCheckedAt).not.toBeNull();

		await useToken(PAWAPAY_TOKEN);
		await db.update(mobileMoneyPayments).set({ lastCheckedAt: null }).where(eq(mobileMoneyPayments.id, payment.id));
		await trackRefunds({ fetchImpl: fakeFetch });
		expect((await paymentOf(payment.id)).status).toBe("refunded");
	});

	it("gives the period back when pawaPay fails a refund it had accepted, and takes it again on a new refund", async () => {
		const org = await createOrg();
		await useToken(PAWAPAY_TOKEN, "test", [tester, org]);
		const payment = await paidPawaPay(org);
		const paidUntil = (await prepaidOf(org)).periodEnd.getTime();

		const asked = await refundPayment({ paymentId: payment.id, actor: "admin-1", revoke: true, fetchImpl: fakeFetch });
		expect(asked).toEqual({ ok: true, status: "refund_pending" });
		expect((await prepaidOf(org)).periodEnd.getTime()).toBeLessThan(paidUntil);
		const refundId = (await paymentOf(payment.id)).refundReference ?? "";

		pawaPay.refunds.set(refundId, { status: "FAILED", depositId: payment.reference });
		const failed = await pawaPayCallback({ refundId, status: "FAILED" });
		expect(failed.body).toMatchObject({ state: "refund_settled" });
		const row = await paymentOf(payment.id);
		expect(row).toMatchObject({ status: "refund_failed", revokedAt: null });
		expect(row.revokeRestoredAt).not.toBeNull();
		expect((await prepaidOf(org)).periodEnd.getTime()).toBe(paidUntil);

		const again = await refundPayment({ paymentId: payment.id, actor: "admin-1", revoke: true, fetchImpl: fakeFetch });
		expect(again).toEqual({ ok: true, status: "refund_pending" });
		expect((await prepaidOf(org)).periodEnd.getTime()).toBeLessThan(paidUntil);
	});

	it("checks the address before reading a byte of the body, and slows down a malformed signature", async () => {
		const { handleMobileMoneyWebhook } = await import("../mobile-money-webhook");
		let pulled = 0;
		const body = new ReadableStream<Uint8Array>(
			{
				pull(controller) {
					pulled += 1;
					controller.enqueue(new Uint8Array(KIB).fill(1));
				},
			},
			{ highWaterMark: 0 },
		);
		const unknown = new Request(`${APP_URL}/api/mobile-money/webhook/pawapay/mzw_guess`, {
			method: "POST",
			body,
			duplex: "half",
		} as RequestInit);
		expect((await handleMobileMoneyWebhook(unknown, "pawapay", "mzw_guess")).status).toBe(HTTP_NOT_FOUND);
		expect(pulled).toBe(0);

		const token = await pawaPayToken();
		const rawBody = JSON.stringify({ depositId: randomUUID(), status: "COMPLETED" });
		const headers = new Headers(
			signRequest({
				method: "POST",
				url: webhookAddress(APP_URL, "pawapay", token),
				body: rawBody,
				contentType: "application/json",
				keyId: PAWAPAY_KEY_ID,
				privateKeyPem: PAWAPAY_PRIVATE,
			}),
		);
		headers.set("signature-input", (headers.get("signature-input") ?? "").replace(/\("[^)]*\)/, '("@method")'));
		const malformed = await receiveWebhook({ provider: "pawapay", token, headers, rawBody, appUrl: APP_URL });
		expect(malformed).toMatchObject({ httpStatus: HTTP_BAD_REQUEST, signed: false });
	});

	it("checks pawaPay's digest over the bytes received, compressed or with a BOM", async () => {
		const { handleMobileMoneyWebhook } = await import("../mobile-money-webhook");
		vi.stubEnv("APP_URL", APP_URL);
		const token = await pawaPayToken();
		const address = webhookAddress(APP_URL, "pawapay", token);
		const send = async (bytes: Uint8Array, extra: Record<string, string>) => {
			const headers = signRequest({
				method: "POST",
				url: address,
				body: bytes,
				contentType: "application/json",
				keyId: PAWAPAY_KEY_ID,
				privateKeyPem: PAWAPAY_PRIVATE,
			});
			const request = new Request(address, {
				method: "POST",
				headers: { ...headers, ...extra },
				body: new Blob([bytes as BlobPart]),
			});
			return (await handleMobileMoneyWebhook(request, "pawapay", token)).json();
		};
		const callback = (depositId: string) => Buffer.from(JSON.stringify({ depositId, status: "COMPLETED" }));
		const zipped = await send(gzipSync(callback(randomUUID())), { "content-encoding": "gzip" });
		expect(zipped).toMatchObject({ ok: true, ignored: true });
		const withBom = await send(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), callback(randomUUID())]), {});
		expect(withBom).toMatchObject({ ok: true, ignored: true });
	});

	it("keeps what pawaPay said about a token off the token saved while it answered", async () => {
		const swap = async () => {
			await saveProviderConfig({
				provider: "pawapay",
				mode: "test",
				countries: [],
				credentials: { apiToken: OTHER_PAWAPAY_TOKEN },
				actor: "admin-2",
			});
		};
		pawaPay.beforeAccountAnswer = swap;
		await refreshProviderAccount("pawapay", { actor: "admin-1", fetchImpl: fakeFetch, force: true });
		const [refreshed] = await db
			.select()
			.from(mobileMoneyProviders)
			.where(eq(mobileMoneyProviders.provider, "pawapay"));
		expect(refreshed).toMatchObject({ accountConfig: null, countries: [], testOk: false });

		await useToken(PAWAPAY_TOKEN);
		pawaPay.beforeAccountAnswer = swap;
		const tested = await testProviderConfig("pawapay", "admin-1", fakeFetch);
		expect(tested).toMatchObject({ testOk: false, credentialHint: expect.any(String) });
		const [after] = await db.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, "pawapay"));
		expect(after.testOk).toBe(false);
	});

	it("never loses a key another administrator made while a confirmation was under way", async () => {
		const first = await createSigningKey("pawapay", "admin-1");
		const pending = first.ok ? first.config.signing?.pending : null;
		if (!pending) throw new Error("no pending key");
		let confirming: ReturnType<typeof confirmSigningKey> | null = null;
		let replacement = "";
		await db.transaction(async (tx) => {
			await tx.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, "pawapay")).for("update");
			confirming = confirmSigningKey("pawapay", pending.keyId, "admin-1", fakeFetch);
			await new Promise((resolve) => setTimeout(resolve, LOCK_HOLD_MS));
			const [row] = await tx.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, "pawapay"));
			const keys = row.signingKeys;
			if (!keys?.pending) throw new Error("no pending key");
			replacement = `${keys.pending.keyId}-other`;
			await tx
				.update(mobileMoneyProviders)
				.set({ signingKeys: { active: keys.active, pending: { ...keys.pending, keyId: replacement } } })
				.where(eq(mobileMoneyProviders.provider, "pawapay"));
		});
		expect(await confirming).toEqual({ ok: false, error: "no_pending_key" });
		expect((await signingKeysOf())?.pending?.keyId).toBe(replacement);
	});

	it("turns a key on only once pawaPay, which accepts only signed requests, recognizes it", async () => {
		PAWAPAY_ACCOUNT.signatureConfiguration.signedRequestsOnly = true;
		try {
			const created = await createSigningKey("pawapay", "admin-1");
			const pending = created.ok ? created.config.signing?.pending : null;
			if (!pending) throw new Error("no pending key");
			expect(await confirmSigningKey("pawapay", pending.keyId, "admin-1", fakeFetch)).toEqual({
				ok: false,
				error: "signing_key_refused",
			});
			expect((await signingKeysOf())?.pending?.keyId).toBe(pending.keyId);

			pawaPay.knownKeys.set(pending.keyId, pending.publicKeyPem);
			const confirmed = await confirmSigningKey("pawapay", pending.keyId, "admin-1", fakeFetch);
			expect(confirmed.ok && confirmed.config.signing?.active).toMatchObject({
				keyId: pending.keyId,
				check: { result: "accepted", message: "MISSING_PARAMETER" },
			});
		} finally {
			PAWAPAY_ACCOUNT.signatureConfiguration.signedRequestsOnly = false;
		}
	});
});

const SEGMENT = 180;
/** Shaped like a pawaPay token: a signed JWT of about 400 characters. */
const PAWAPAY_JWT = `eyJraWQiOiIxIiwiYWxnIjoiRVMyNTYifQ.${"a".repeat(SEGMENT)}.${"b".repeat(SEGMENT)}`;
const TOO_LONG = 5_000;
const JWT_MIN = 350;
const HASH_LENGTH = 20;

// Last: leaves pawaPay as a live account.
describe("mobile money console", () => {
	beforeAll(async () => {
		await db.delete(mobileMoneyProviders);
	});

	it("takes a real pawaPay token, which is far longer than the other credentials", async () => {
		const { saveMobileMoneyProviderFn } = await import("../mobile-money-admin-fn");
		expect(PAWAPAY_JWT.length).toBeGreaterThan(JWT_MIN);
		const save = (apiToken: string) =>
			saveMobileMoneyProviderFn({
				data: {
					provider: "pawapay",
					mode: "test",
					countries: [],
					credentials: { apiToken },
					confirmText: "pawapay",
				},
			});
		const saved = (await save(PAWAPAY_JWT)) as { configured: boolean; credentialHint: string };
		expect(saved.configured).toBe(true);
		expect(saved.credentialHint).not.toContain(PAWAPAY_JWT);
		await expect(save("x".repeat(TOO_LONG))).rejects.toThrow();
		const tooLongSecret = saveMobileMoneyProviderFn({
			data: {
				provider: "flutterwave",
				mode: "test",
				countries: [],
				credentials: {
					secretKey: `FLWSECK_TEST-${"x".repeat(PAWAPAY_JWT.length)}-X`,
					secretHash: "h".repeat(HASH_LENGTH),
				},
				confirmText: "flutterwave",
			},
		});
		await expect(tooLongSecret).rejects.toThrow();
	});

	it("asks for LIVE before changing the webhook address of a production account", async () => {
		const { rotateMobileMoneyWebhookFn } = await import("../mobile-money-admin-fn");
		await saveProviderConfig({
			provider: "pawapay",
			mode: "live",
			countries: [],
			credentials: { apiToken: PAWAPAY_JWT },
			actor: "admin-1",
		});
		const [before] = await db.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, "pawapay"));
		const rotate = (confirmText: string) => rotateMobileMoneyWebhookFn({ data: { provider: "pawapay", confirmText } });
		await expect(rotate("pawapay")).rejects.toThrow("confirmation_mismatch");
		const [kept] = await db.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, "pawapay"));
		expect(kept.webhookToken).toBe(before.webhookToken);
		await rotate("LIVE pawapay");
		const [rotated] = await db.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, "pawapay"));
		expect(rotated.webhookToken).not.toBe(before.webhookToken);
	});
});
