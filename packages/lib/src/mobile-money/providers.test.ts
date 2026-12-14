import { describe, expect, it } from "vitest";
import { csvCell } from "./admin";
import { CINETPAY_API, cinetPayDescription, cinetPaySignature, createCinetPay } from "./cinetpay";
import { modeAfterSave } from "./config-store";
import { createFlutterwave, FLUTTERWAVE_API, flutterwaveKeyMode, flutterwaveRefundState } from "./flutterwave";
import { compareWithExpected, newPaymentReference, stripeRule } from "./payments";
import { checkCredentials } from "./providers";
import { ProviderError, type VerifiedTransaction } from "./types";

const OK = 200;
const CREATED = 201;
const BAD_REQUEST = 400;
const UNAUTHORIZED = 401;
const AMOUNT = 149_000;
const LESS = 1_000;
const FLW_ID = 1_163_068;
const REFUND_ID = 75_923;

interface Call {
	url: string;
	method: string;
	headers: Record<string, string>;
	body: unknown;
}

/** A fetch that answers from a list of canned responses, in order, and remembers what it was asked. */
function fakeFetch(responses: { status?: number; body: unknown }[]) {
	const calls: Call[] = [];
	const queue = [...responses];
	const impl = async (url: string, init?: RequestInit) => {
		calls.push({
			url,
			method: init?.method ?? "GET",
			headers: (init?.headers ?? {}) as Record<string, string>,
			body: init?.body ? JSON.parse(String(init.body)) : undefined,
		});
		const next = queue.shift();
		if (!next) throw new Error("unexpected call");
		return new Response(JSON.stringify(next.body), { status: next.status ?? OK });
	};
	return { impl, calls };
}

const FLW = { secretKey: "FLWSECK_TEST-abcdef1234567890-X", secretHash: "a-long-webhook-secret-hash" };
const REQUEST = {
	reference: "MZM0123456789ABCDEF0123",
	amount: AMOUNT,
	currency: "XOF" as const,
	country: "CI",
	description: "Mentazia pro 1 mois",
	customer: { email: "owner@example.com", name: "Owner" },
	returnUrl: "https://app.example/api/mobile-money/return/p1",
	notifyUrl: "https://app.example/api/mobile-money/webhook/cinetpay/mzw_token",
	locale: "fr" as const,
};

/** Shaped like the "Verify transaction" example in Flutterwave's documentation. */
function flutterwaveVerified(overrides: Record<string, unknown> = {}) {
	return {
		status: "success",
		message: "Transaction fetched successfully",
		data: {
			id: FLW_ID,
			tx_ref: REQUEST.reference,
			flw_ref: "FLW-MOCK",
			amount: AMOUNT,
			currency: "XOF",
			charged_amount: AMOUNT,
			processor_response: "Approved",
			payment_type: "mobilemoneyfranco",
			status: "successful",
			customer: { email: "owner@example.com", phone_number: "+2250712345678" },
			...overrides,
		},
	};
}

describe("Flutterwave", () => {
	it("refuses a hosted link outside flutterwave.com", async () => {
		const { impl } = fakeFetch([
			{ body: { status: "success", message: "Hosted Link", data: { link: "https://flutterwave.com.example/pay/x" } } },
		]);
		await expect(createFlutterwave(FLW, impl).createCheckout(REQUEST)).rejects.toThrow("outside flutterwave.com");
	});

	it("opens a hosted checkout limited to Francophone mobile money", async () => {
		const { impl, calls } = fakeFetch([
			{
				body: {
					status: "success",
					message: "Hosted Link",
					data: { link: "https://checkout.flutterwave.com/v3/hosted/pay/x" },
				},
			},
		]);
		const link = await createFlutterwave(FLW, impl).createCheckout(REQUEST);
		expect(link.url).toBe("https://checkout.flutterwave.com/v3/hosted/pay/x");
		expect(calls[0]).toMatchObject({ url: `${FLUTTERWAVE_API}/payments`, method: "POST" });
		expect(calls[0].headers.Authorization).toBe(`Bearer ${FLW.secretKey}`);
		expect(calls[0].body).toMatchObject({
			tx_ref: REQUEST.reference,
			amount: AMOUNT,
			currency: "XOF",
			payment_options: "mobilemoneyfranco",
			redirect_url: REQUEST.returnUrl,
		});
	});

	it("reports a refused checkout with the provider's message", async () => {
		const { impl } = fakeFetch([
			{ status: BAD_REQUEST, body: { status: "error", message: "Invalid currency", data: null } },
		]);
		await expect(createFlutterwave(FLW, impl).createCheckout(REQUEST)).rejects.toThrow("Invalid currency");
	});

	it("verifies by our reference and reads the documented fields", async () => {
		const { impl, calls } = fakeFetch([{ body: flutterwaveVerified() }]);
		const verified = await createFlutterwave(FLW, impl).verify(REQUEST.reference);
		expect(calls[0].url).toBe(`${FLUTTERWAVE_API}/transactions/verify_by_reference?tx_ref=${REQUEST.reference}`);
		expect(verified).toMatchObject({
			status: "succeeded",
			reference: REQUEST.reference,
			amount: AMOUNT,
			currency: "XOF",
			providerTransactionId: String(FLW_ID),
		});
	});

	it("treats an unknown reference as not found and a bad key as an error", async () => {
		const missing = fakeFetch([
			{ status: BAD_REQUEST, body: { status: "error", message: "No transaction was found for this id", data: null } },
		]);
		expect((await createFlutterwave(FLW, missing.impl).verify("MZMX")).status).toBe("not_found");
		const badKey = fakeFetch([
			{ status: UNAUTHORIZED, body: { status: "error", message: "Invalid authorization key" } },
		]);
		await expect(createFlutterwave(FLW, badKey.impl).verify("MZMX")).rejects.toBeInstanceOf(ProviderError);
	});

	it("maps failed and pending charges", async () => {
		const { impl } = fakeFetch([
			{ body: flutterwaveVerified({ status: "failed" }) },
			{ body: flutterwaveVerified({ status: "pending" }) },
		]);
		const provider = createFlutterwave(FLW, impl);
		expect((await provider.verify(REQUEST.reference)).status).toBe("failed");
		expect((await provider.verify(REQUEST.reference)).status).toBe("pending");
	});

	it("accepts a webhook carrying the secret hash and refuses a forged one", () => {
		const provider = createFlutterwave(FLW, fakeFetch([]).impl);
		const rawBody = JSON.stringify({
			event: "charge.completed",
			data: { id: FLW_ID, tx_ref: REQUEST.reference, status: "successful" },
		});
		const valid = provider.checkWebhook({ headers: new Headers({ "verif-hash": FLW.secretHash }), rawBody });
		expect(valid).toMatchObject({ ok: true, reference: REQUEST.reference });
		const replay = provider.checkWebhook({ headers: new Headers({ "verif-hash": FLW.secretHash }), rawBody });
		// The same bytes give the same digest, which the receipt table refuses twice.
		expect(replay.ok && valid.ok && replay.digest === valid.digest).toBe(true);
		expect(provider.checkWebhook({ headers: new Headers({ "verif-hash": "guess" }), rawBody })).toEqual({
			ok: false,
			reason: "bad_signature",
		});
		expect(provider.checkWebhook({ headers: new Headers(), rawBody })).toEqual({ ok: false, reason: "bad_signature" });
	});

	it("refunds through the API", async () => {
		const { impl, calls } = fakeFetch([
			{
				body: {
					status: "success",
					message: "Transaction refund initiated",
					data: { id: REFUND_ID, status: "pending-momo" },
				},
			},
		]);
		const refund = await createFlutterwave(FLW, impl).refund?.({
			providerTransactionId: String(FLW_ID),
			paymentReference: REQUEST.reference,
			amount: AMOUNT,
			currency: "XOF",
			refundId: null,
		});
		expect(calls[0].url).toBe(`${FLUTTERWAVE_API}/transactions/${FLW_ID}/refund`);
		expect(refund).toMatchObject({ status: "refund_pending", refundReference: String(REFUND_ID) });
	});

	it("reads a plain 'completed' refund as initiated, not paid out", async () => {
		expect(flutterwaveRefundState("completed")).toBe("refund_pending");
		expect(flutterwaveRefundState("completed-momo")).toBe("refunded");
		expect(flutterwaveRefundState("processing")).toBe("refund_pending");
		expect(flutterwaveRefundState("failed")).toBe("failed");
		const { impl } = fakeFetch([{ body: { status: "success", data: { id: REFUND_ID, status: "completed" } } }]);
		const refund = await createFlutterwave(FLW, impl).refund?.({
			providerTransactionId: String(FLW_ID),
			paymentReference: REQUEST.reference,
			amount: AMOUNT,
			currency: "XOF",
			refundId: null,
		});
		expect(refund?.status).toBe("refund_pending");
	});

	it("tells a refused refund from one whose answer was lost", async () => {
		const input = {
			providerTransactionId: String(FLW_ID),
			paymentReference: REQUEST.reference,
			amount: AMOUNT,
			currency: "XOF",
			refundId: null,
		};
		const refused = fakeFetch([
			{ status: BAD_REQUEST, body: { status: "error", message: "Refund amount exceeds", data: null } },
		]);
		expect(await createFlutterwave(FLW, refused.impl).refund?.(input)).toMatchObject({ status: "refused" });
		const SERVER_ERROR = 502;
		const lost = fakeFetch([{ status: SERVER_ERROR, body: "gateway" }]);
		await expect(createFlutterwave(FLW, lost.impl).refund?.(input)).rejects.toBeInstanceOf(ProviderError);
	});

	it("follows a refund and lists the refunds of a transaction", async () => {
		const { impl, calls } = fakeFetch([
			{ body: { status: "success", data: { id: REFUND_ID, status: "completed-momo" } } },
			{
				body: {
					status: "success",
					data: [
						{ id: REFUND_ID, tx_id: FLW_ID, status: "pending-momo" },
						{ id: REFUND_ID + 1, tx_id: FLW_ID + 1, status: "completed-momo" },
					],
				},
			},
		]);
		const provider = createFlutterwave(FLW, impl);
		expect(await provider.refundStatus?.(String(REFUND_ID))).toMatchObject({ status: "refunded" });
		expect(calls[0].url).toBe(`${FLUTTERWAVE_API}/refunds/${REFUND_ID}`);
		const found = await provider.findRefunds?.({
			providerTransactionId: String(FLW_ID),
			since: new Date("2026-12-01T00:00:00Z"),
			until: new Date("2026-12-15T00:00:00Z"),
		});
		expect(found).toEqual([{ refundReference: String(REFUND_ID), status: "refund_pending", message: "pending-momo" }]);
		expect(calls[1].url).toBe(`${FLUTTERWAVE_API}/refunds?from=2026-12-01&to=2026-12-15&id=${FLW_ID}`);
	});

	it("verifies the attempt a notification names, and falls back to the reference", async () => {
		const { impl, calls } = fakeFetch([
			{ body: flutterwaveVerified() },
			{ body: flutterwaveVerified({ tx_ref: "MZMOTHER" }) },
			{ body: flutterwaveVerified({ status: "failed" }) },
		]);
		const provider = createFlutterwave(FLW, impl);
		expect((await provider.verify(REQUEST.reference, { transactionId: String(FLW_ID) })).status).toBe("succeeded");
		expect(calls[0].url).toBe(`${FLUTTERWAVE_API}/transactions/${FLW_ID}/verify`);
		// An id belonging to another reference proves nothing: the reference is asked about instead.
		expect((await provider.verify(REQUEST.reference, { transactionId: String(FLW_ID) })).status).toBe("failed");
		expect(calls[2].url).toContain("verify_by_reference");
		const rawBody = JSON.stringify({ event: "charge.completed", data: { id: FLW_ID, tx_ref: REQUEST.reference } });
		const check = provider.checkWebhook({ headers: new Headers({ "verif-hash": FLW.secretHash }), rawBody });
		expect(check).toMatchObject({ ok: true, transactionId: String(FLW_ID) });
	});

	it("tests the connection with the balances endpoint and tells test keys from live keys", async () => {
		const { impl } = fakeFetch([{ body: { status: "success", data: [] } }]);
		expect(await createFlutterwave(FLW, impl).testConnection()).toMatchObject({ ok: true });
		expect(flutterwaveKeyMode("FLWSECK-live")).toBe("live");
		expect(flutterwaveKeyMode("sk_live_x")).toBeNull();
	});
});

const CINETPAY = { apiKey: "12345678901234567890", siteId: "445566", secretKey: "cinetpay-secret-key" };

function notification(fields: Record<string, string>): string {
	return new URLSearchParams({
		cpm_site_id: CINETPAY.siteId,
		cpm_trans_id: REQUEST.reference,
		cpm_trans_date: "2026-12-14 10:00:00",
		cpm_amount: String(AMOUNT),
		cpm_currency: "XOF",
		signature: "abc",
		payment_method: "OM",
		cel_phone_num: "0712345678",
		cpm_phone_prefixe: "225",
		cpm_language: "fr",
		cpm_version: "V4",
		cpm_payment_config: "SINGLE",
		cpm_page_action: "PAYMENT",
		cpm_custom: "",
		cpm_designation: "Mentazia",
		cpm_error_message: "",
		...fields,
	}).toString();
}

describe("CinetPay", () => {
	it("opens a payment link for mobile money only", async () => {
		const { impl, calls } = fakeFetch([
			{
				body: {
					code: String(CREATED),
					message: "CREATED",
					data: { payment_token: "tok", payment_url: "https://checkout.cinetpay.com/payment/tok" },
				},
			},
		]);
		const link = await createCinetPay(CINETPAY, impl).createCheckout({ ...REQUEST, description: "Pro #3 / $" });
		expect(link).toEqual({ url: "https://checkout.cinetpay.com/payment/tok", providerTransactionId: "tok" });
		expect(calls[0]).toMatchObject({ url: `${CINETPAY_API}/payment`, method: "POST" });
		expect(calls[0].body).toMatchObject({
			apikey: CINETPAY.apiKey,
			site_id: CINETPAY.siteId,
			transaction_id: REQUEST.reference,
			amount: AMOUNT,
			currency: "XOF",
			channels: "MOBILE_MONEY",
			notify_url: REQUEST.notifyUrl,
			description: "Pro 3",
		});
	});

	it("reports missing fields", async () => {
		const { impl } = fakeFetch([{ body: { code: "608", message: "MINIMUM_REQUIRED_FIELDS", description: "amount" } }]);
		await expect(createCinetPay(CINETPAY, impl).createCheckout(REQUEST)).rejects.toThrow("amount");
	});

	it("reads the documented check responses", async () => {
		const { impl } = fakeFetch([
			{
				body: {
					code: "00",
					message: "SUCCES",
					data: {
						amount: String(AMOUNT),
						currency: "XOF",
						status: "ACCEPTED",
						payment_method: "OM",
						operator_id: "MP220915.2257.A76307",
						payment_date: "2022-09-15 22:57:15",
					},
				},
			},
			{ body: { code: "627", message: "TRANSACTION_CANCEL", data: { status: "REFUSED", payment_method: "MOMO" } } },
			{ body: { code: "662", message: "WAITING_CUSTOMER_PAYMENT", data: { status: "WAITING_FOR_CUSTOMER" } } },
		]);
		const provider = createCinetPay(CINETPAY, impl);
		expect(await provider.verify(REQUEST.reference)).toMatchObject({
			status: "succeeded",
			amount: AMOUNT,
			currency: "XOF",
			providerTransactionId: "MP220915.2257.A76307",
		});
		expect((await provider.verify(REQUEST.reference)).status).toBe("failed");
		expect((await provider.verify(REQUEST.reference)).status).toBe("pending");
	});

	it("reads an empty operator id as no id", async () => {
		const { impl } = fakeFetch([
			{
				body: {
					code: "00",
					message: "SUCCES",
					data: { amount: AMOUNT, currency: "XOF", status: "ACCEPTED", operator_id: "" },
				},
			},
		]);
		expect((await createCinetPay(CINETPAY, impl).verify(REQUEST.reference)).providerTransactionId).toBeNull();
	});

	it("refuses to go on with a wrong API key", async () => {
		const { impl } = fakeFetch([
			{ body: { code: "609", message: "AUTH_NOT_FOUND" } },
			{ body: { code: "609", message: "AUTH_NOT_FOUND" } },
		]);
		const provider = createCinetPay(CINETPAY, impl);
		await expect(provider.verify(REQUEST.reference)).rejects.toThrow("API key");
		expect((await provider.testConnection()).ok).toBe(false);
	});

	it("checks the x-token HMAC of a notification", () => {
		const provider = createCinetPay(CINETPAY, fakeFetch([]).impl);
		const rawBody = notification({});
		const token = cinetPaySignature(new URLSearchParams(rawBody), CINETPAY.secretKey);
		expect(provider.checkWebhook({ headers: new Headers({ "x-token": token }), rawBody })).toMatchObject({
			ok: true,
			reference: REQUEST.reference,
		});
		const tampered = notification({ cpm_amount: String(LESS) });
		expect(provider.checkWebhook({ headers: new Headers({ "x-token": token }), rawBody: tampered })).toEqual({
			ok: false,
			reason: "bad_signature",
		});
		const otherSite = notification({ cpm_site_id: "999" });
		const otherToken = cinetPaySignature(new URLSearchParams(otherSite), CINETPAY.secretKey);
		expect(provider.checkWebhook({ headers: new Headers({ "x-token": otherToken }), rawBody: otherSite })).toEqual({
			ok: false,
			reason: "other_account",
		});
	});

	it("keeps descriptions to characters CinetPay accepts", () => {
		expect(cinetPayDescription("Mentazia Pro – 3 mois #1 / année")).toBe("Mentazia Pro 3 mois 1 année");
	});
});

describe("expected payment", () => {
	const payment = { reference: REQUEST.reference, currency: "XOF", amount: AMOUNT };
	const verified = (overrides: Partial<VerifiedTransaction>): VerifiedTransaction => ({
		status: "succeeded",
		reference: REQUEST.reference,
		amount: AMOUNT,
		currency: "XOF",
		providerTransactionId: "1",
		paymentMethod: null,
		phone: null,
		message: "",
		...overrides,
	});

	it("accepts the amount asked for, or more when fees were added", () => {
		expect(compareWithExpected(payment, verified({}))).toBeNull();
		expect(compareWithExpected(payment, verified({ amount: AMOUNT + LESS }))).toBeNull();
	});

	it("refuses a smaller amount, another currency or another reference", () => {
		expect(compareWithExpected(payment, verified({ amount: AMOUNT - LESS }))).toBe("amount");
		expect(compareWithExpected(payment, verified({ amount: null }))).toBe("amount");
		expect(compareWithExpected(payment, verified({ currency: "XAF" }))).toBe("currency");
		expect(compareWithExpected(payment, verified({ reference: "MZMOTHER" }))).toBe("reference");
		// An answer that names no reference is not an answer about this payment.
		expect(compareWithExpected(payment, verified({ reference: null }))).toBe("reference");
	});

	it("makes references both providers accept", () => {
		const reference = newPaymentReference();
		const HEX = "0123456789ABCDEF";
		expect(reference.startsWith("MZM")).toBe(true);
		expect([...reference.slice("MZM".length)].every((char) => HEX.includes(char))).toBe(true);
		const REFERENCE_HEX_CHARS = 20;
		expect(reference.length).toBe("MZM".length + REFERENCE_HEX_CHARS);
	});
});

describe("one way to pay at a time", () => {
	const periodEnd = new Date("2027-01-01T00:00:00Z");

	it("blocks prepaying while a card subscription renews", () => {
		expect(stripeRule({ status: "active", cancelAtPeriodEnd: false, periodEnd }).blocked).toBe(true);
		expect(stripeRule({ status: "past_due", cancelAtPeriodEnd: true, periodEnd }).blocked).toBe(true);
	});

	it("lets a subscription set to end hand over at its end", () => {
		expect(stripeRule({ status: "active", cancelAtPeriodEnd: true, periodEnd })).toEqual({
			blocked: false,
			notBefore: periodEnd,
		});
		expect(stripeRule({ status: "canceled", cancelAtPeriodEnd: false, periodEnd }).blocked).toBe(false);
		expect(stripeRule(null).blocked).toBe(false);
	});
});

describe("credentials", () => {
	it("refuses keys that cannot be right and only keeps a hint", () => {
		expect(checkCredentials("flutterwave", { secretKey: "sk_live_x", secretHash: "x" })).toMatchObject({ ok: false });
		const checked = checkCredentials("flutterwave", FLW);
		expect(checked).toMatchObject({ ok: true, mode: "test" });
		expect(checked.ok && checked.hint.includes(FLW.secretKey)).toBe(false);
		expect(checkCredentials("cinetpay", { apiKey: "short", siteId: "1", secretKey: "x" })).toMatchObject({ ok: false });
	});
});

describe("payments export", () => {
	it("defuses cells a spreadsheet would read as a formula, tab and carriage return included", () => {
		expect(csvCell("=HYPERLINK()")).toBe(`"'=HYPERLINK()"`);
		expect(csvCell("\t=1+1")).toBe(`"'\t=1+1"`);
		expect(csvCell("\r=1+1")).toBe(`"'\r=1+1"`);
		expect(csvCell("Acme")).toBe(`"Acme"`);
	});
});

describe("live confirmation", () => {
	it("follows the key, not the mode the form sent", () => {
		const liveKey = { secretKey: "FLWSECK-abcdef1234567890-X", secretHash: FLW.secretHash };
		expect(modeAfterSave("flutterwave", liveKey, "test", null)).toBe("live");
		expect(modeAfterSave("flutterwave", null, "test", "live")).toBe("live");
		expect(modeAfterSave("flutterwave", FLW, "live", "live")).toBe("test");
		expect(modeAfterSave("cinetpay", null, "live", "test")).toBe("live");
	});
});
