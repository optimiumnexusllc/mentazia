import { generateKeyPairSync, sign } from "node:crypto";
import { gzipSync } from "node:zlib";
import { beforeEach, describe, expect, it } from "vitest";
import { contentDigestMatches, generateSigningKey, signRequest, verifyCallbackSignature } from "./http-signatures";
import {
	clearPawaPayKeyCache,
	createPawaPay,
	PAWAPAY_API,
	parseActiveConfiguration,
	parseAvailability,
	pawaPayCollectCountries,
} from "./pawapay";
import { checkCredentials } from "./providers";
import { ProviderError } from "./types";
import { walletBlocker, walletsFor } from "./wallets";

const OK = 200;
const BAD_REQUEST = 400;
const UNAUTHORIZED = 401;
const SERVER_ERROR = 500;
const FORBIDDEN = 403;
const AMOUNT = 149_000;
const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY_HOURS = 24;
const PAGE_MINUTES = 15;
const STALE_MINUTES = 5;
const MIN_LIMIT = 100;
const ORANGE_MAX = 1_500_000;
const MTN_MAX = 100_000;
const SMALL = 50_000;
const TINY = 1_000;
const SANDBOX = PAWAPAY_API.test;
const TOKEN = "eyJraWQiOiIxIiwiYWxnIjoiRVMyNTYifQ.sandbox-token.signature";
const DEPOSIT_ID = "8917c345-4791-4285-a416-62f24b6982db";
const REFUND_ID = "c1f0bd27-1c5e-4b5b-9b0c-6f7f7e6f1d11";
const CALLBACK_URL = "https://app.example/api/mobile-money/webhook/pawapay/mzw_token";
const NOW = new Date("2026-12-14T10:00:00Z");
/** pawaPay's callback key id, as in its documentation. */
const PAWAPAY_KEY_ID = "HTTP_EC_P256_KEY:1";

interface Call {
	url: string;
	method: string;
	headers: Record<string, string>;
	rawBody: string | undefined;
}

function fakeFetch(responses: { status?: number; body: unknown }[]) {
	const calls: Call[] = [];
	const queue = [...responses];
	const impl = async (url: string, init?: RequestInit) => {
		calls.push({
			url,
			method: init?.method ?? "GET",
			headers: (init?.headers ?? {}) as Record<string, string>,
			rawBody: init?.body ? String(init.body) : undefined,
		});
		const next = queue.shift();
		if (!next) throw new Error(`unexpected call to ${url}`);
		return new Response(JSON.stringify(next.body), { status: next.status ?? OK });
	};
	return { impl, calls };
}

const REQUEST = {
	reference: DEPOSIT_ID,
	amount: AMOUNT,
	currency: "XOF" as const,
	country: "CI",
	description: "Mentazia pro 1 mois",
	customer: { email: "owner@example.com", name: "Owner" },
	returnUrl: "https://app.example/api/mobile-money/return/p1",
	notifyUrl: CALLBACK_URL,
	locale: "fr" as const,
};

/** Shaped like the COMPLETED example of "Check deposit status". */
function depositFound(overrides: Record<string, unknown> = {}) {
	return {
		status: "FOUND",
		data: {
			depositId: DEPOSIT_ID,
			status: "COMPLETED",
			amount: "149000.00",
			currency: "XOF",
			country: "CIV",
			payer: { type: "MMO", accountDetails: { phoneNumber: "2250734567890", provider: "ORANGE_CIV" } },
			customerMessage: "Mentazia",
			created: "2026-12-14T09:58:01Z",
			providerTransactionId: "MP261214.0958.A12345",
			...overrides,
		},
	};
}

const client = (impl: ReturnType<typeof fakeFetch>["impl"], extra: Partial<Parameters<typeof createPawaPay>[1]> = {}) =>
	createPawaPay({ apiToken: TOKEN }, { mode: "test", fetchImpl: impl, now: () => NOW, ...extra });

describe("pawaPay payment page and deposits", () => {
	it("opens the payment page for the exact amount in the country's currency, with our UUID", async () => {
		const { impl, calls } = fakeFetch([{ body: { redirectUrl: "https://sandbox.paywith.pawapay.io/?token=abc" } }]);
		const link = await client(impl).createCheckout(REQUEST);
		expect(link.url).toBe("https://sandbox.paywith.pawapay.io/?token=abc");
		expect(calls[0].url).toBe(`${SANDBOX}/v2/paymentpage`);
		expect(calls[0].headers.Authorization).toBe(`Bearer ${TOKEN}`);
		expect(JSON.parse(calls[0].rawBody ?? "")).toMatchObject({
			depositId: DEPOSIT_ID,
			returnUrl: REQUEST.returnUrl,
			amountDetails: { amount: "149000", currency: "XOF" },
			country: "CIV",
			language: "FR",
		});
	});

	it("reports a rejected payment page with pawaPay's reason", async () => {
		const { impl } = fakeFetch([
			{
				status: BAD_REQUEST,
				body: {
					depositId: DEPOSIT_ID,
					status: "REJECTED",
					failureReason: { failureCode: "AMOUNT_OUT_OF_BOUNDS", failureMessage: "Amount too large" },
				},
			},
		]);
		await expect(client(impl).createCheckout(REQUEST)).rejects.toThrow("AMOUNT_OUT_OF_BOUNDS");
	});

	it("goes to production only in live mode", async () => {
		const { impl, calls } = fakeFetch([{ body: { status: "NOT_FOUND" } }]);
		await client(impl, { mode: "live" }).verify(DEPOSIT_ID);
		expect(calls[0].url).toBe(`https://api.pawapay.io/v2/deposits/${DEPOSIT_ID}`);
	});

	it("reads the deposit's status: only COMPLETED is paid, only FAILED is not", async () => {
		const { impl } = fakeFetch([
			{ body: depositFound() },
			{
				body: depositFound({
					status: "FAILED",
					failureReason: { failureCode: "PAYMENT_NOT_APPROVED", failureMessage: "Not approved" },
				}),
			},
			{ body: depositFound({ status: "ACCEPTED" }) },
			{ body: depositFound({ status: "PROCESSING" }) },
			{ body: depositFound({ status: "IN_RECONCILIATION" }) },
			{ body: { status: "NOT_FOUND" } },
		]);
		const provider = client(impl);
		const paid = await provider.verify(DEPOSIT_ID);
		expect(paid).toMatchObject({
			status: "succeeded",
			reference: DEPOSIT_ID,
			amount: AMOUNT,
			currency: "XOF",
			providerTransactionId: "ORANGE_CIV:MP261214.0958.A12345",
			paymentMethod: "ORANGE_CIV",
		});
		const failed = await provider.verify(DEPOSIT_ID);
		expect(failed.status).toBe("failed");
		expect(failed.message).toContain("PAYMENT_NOT_APPROVED");
		const waiting = [await provider.verify(DEPOSIT_ID), await provider.verify(DEPOSIT_ID)];
		expect(waiting.map((entry) => entry.status)).toEqual(["pending", "pending"]);
		expect((await provider.verify(DEPOSIT_ID)).status).toBe("pending");
		expect((await provider.verify(DEPOSIT_ID)).status).toBe("not_found");
		expect(provider.abandonedAfterMs).toBeGreaterThan(PAGE_MINUTES * MINUTE);
	});

	it("keeps the operator's transaction id with the operator, since two operators can hand out the same one", async () => {
		const wave = depositFound({ payer: { type: "MMO", accountDetails: { provider: "WAVE_CIV" } } });
		const unnamed = depositFound({ providerTransactionId: undefined });
		const { impl } = fakeFetch([{ body: depositFound() }, { body: wave }, { body: unnamed }]);
		const provider = client(impl);
		const ids = [
			(await provider.verify(DEPOSIT_ID)).providerTransactionId,
			(await provider.verify(DEPOSIT_ID)).providerTransactionId,
			(await provider.verify(DEPOSIT_ID)).providerTransactionId,
		];
		expect(ids).toEqual(["ORANGE_CIV:MP261214.0958.A12345", "WAVE_CIV:MP261214.0958.A12345", DEPOSIT_ID]);
	});

	it("sends the customer only to an HTTPS page of pawapay.io", async () => {
		const elsewhere = [
			"https://paywith.pawapay.io.example.com/?token=abc",
			"http://paywith.pawapay.io/?token=abc",
			"https://evil.example/pawapay.io",
			"javascript:alert(1)",
		];
		const { impl } = fakeFetch(elsewhere.map((redirectUrl) => ({ body: { redirectUrl } })));
		const provider = client(impl);
		for (const url of elsewhere) {
			await expect(provider.createCheckout(REQUEST), url).rejects.toThrow("outside pawapay.io");
		}
	});

	it("never reads a fraction of a franc or a refused token as a payment", async () => {
		const { impl } = fakeFetch([
			{ body: depositFound({ amount: "148999.50" }) },
			{
				status: UNAUTHORIZED,
				body: { status: "REJECTED", failureReason: { failureCode: "AUTHENTICATION_ERROR" } },
			},
		]);
		const provider = client(impl);
		expect((await provider.verify(DEPOSIT_ID)).amount).toBeNull();
		await expect(provider.verify(DEPOSIT_ID)).rejects.toBeInstanceOf(ProviderError);
	});
});

describe("signed requests to pawaPay", () => {
	it("signs the payment page request so that the public key we show verifies it", async () => {
		const pair = generateSigningKey(NOW);
		const { impl, calls } = fakeFetch([{ body: { redirectUrl: "https://sandbox.paywith.pawapay.io/?token=abc" } }]);
		await client(impl, { signing: { keyId: pair.keyId, privateKeyPem: pair.privateKeyPem } }).createCheckout(REQUEST);
		const sent = calls[0];
		const headers = new Headers(sent.headers);
		// The documented component list, our key id and both bounds: `sig-pp=("@method" … "content-type");alg="ecdsa-p256-sha256";keyid="mentazia-20261214-ab12cd";created=1;expires=61`
		// matches; the same without `expires` does not.
		// https://regex101.com/?flavor=javascript&regex=%5Esig-pp%3D%5C(%22%40method%22%20%22%40authority%22%20%22%40path%22%20%22signature-date%22%20%22content-digest%22%20%22content-type%22%5C)%3Balg%3D%22ecdsa-p256-sha256%22%3Bkeyid%3D%22mentazia-20261214-%5B0-9a-f%5D%2B%22%3Bcreated%3D%5Cd%2B%3Bexpires%3D%5Cd%2B%24
		expect(headers.get("signature-input")).toMatch(
			/^sig-pp=\("@method" "@authority" "@path" "signature-date" "content-digest" "content-type"\);alg="ecdsa-p256-sha256";keyid="mentazia-20261214-[0-9a-f]+";created=\d+;expires=\d+$/,
		);
		expect(contentDigestMatches(headers.get("content-digest"), sent.rawBody ?? "")).toBe(true);
		const { createPublicKey } = await import("node:crypto");
		const check = await verifyCallbackSignature({
			headers,
			rawBody: sent.rawBody ?? "",
			url: sent.url,
			keyFor: async (keyId) => (keyId === pair.keyId ? createPublicKey(pair.publicKeyPem) : null),
			now: NOW,
		});
		expect(check).toEqual({ ok: true, keyId: pair.keyId });
	});

	it("signs refunds and leaves reads unsigned", async () => {
		const pair = generateSigningKey(NOW);
		const { impl, calls } = fakeFetch([
			{ body: { refundId: REFUND_ID, status: "ACCEPTED", created: "2026-12-14T10:00:00Z" } },
			{ body: { status: "NOT_FOUND" } },
		]);
		const provider = client(impl, { signing: { keyId: pair.keyId, privateKeyPem: pair.privateKeyPem } });
		await provider.refund?.({
			providerTransactionId: "x",
			paymentReference: DEPOSIT_ID,
			amount: AMOUNT,
			currency: "XOF",
			refundId: REFUND_ID,
		});
		await provider.verify(DEPOSIT_ID);
		expect(new Headers(calls[0].headers).has("signature")).toBe(true);
		expect(new Headers(calls[1].headers).has("signature")).toBe(false);
	});
});

describe("checking our signing key with pawaPay", () => {
	const pair = generateSigningKey(NOW);
	const signing = { keyId: pair.keyId, privateKeyPem: pair.privateKeyPem };
	const answer = (status: number, failureCode: string) => ({ status, body: { failureReason: { failureCode } } });

	it("sends an empty signed payment page request and reads pawaPay's verdict on the signature", async () => {
		const { impl, calls } = fakeFetch([
			answer(BAD_REQUEST, "MISSING_PARAMETER"),
			answer(FORBIDDEN, "HTTP_SIGNATURE_ERROR"),
			answer(SERVER_ERROR, "UNKNOWN_ERROR"),
			answer(FORBIDDEN, "AUTHENTICATION_ERROR"),
		]);
		const provider = client(impl, { signing });
		const outcomes = [
			await provider.probeSigning(),
			await provider.probeSigning(),
			await provider.probeSigning(),
			await provider.probeSigning(),
		];
		expect(outcomes.map((probe) => probe.outcome)).toEqual(["accepted", "refused", "unknown", "unknown"]);
		expect(calls[0]).toMatchObject({ url: `${SANDBOX}/v2/paymentpage`, method: "POST", rawBody: "{}" });
		expect(new Headers(calls[0].headers).get("signature-input")).toContain(`keyid="${pair.keyId}"`);
	});
});

describe("pawaPay refunds", () => {
	const input = {
		providerTransactionId: "MP261214",
		paymentReference: DEPOSIT_ID,
		amount: AMOUNT,
		currency: "XOF",
		refundId: REFUND_ID,
	};

	it("sends our refund id with the deposit id and the whole amount", async () => {
		const { impl, calls } = fakeFetch([{ body: { refundId: REFUND_ID, status: "ACCEPTED" } }]);
		expect(await client(impl).refund?.(input)).toEqual({
			status: "refund_pending",
			refundReference: REFUND_ID,
			message: "ACCEPTED",
		});
		expect(calls[0].url).toBe(`${SANDBOX}/v2/refunds`);
		expect(JSON.parse(calls[0].rawBody ?? "")).toEqual({
			refundId: REFUND_ID,
			depositId: DEPOSIT_ID,
			amount: "149000",
			currency: "XOF",
		});
	});

	it("treats a repeated refund id as the refund already accepted, a rejection as a refusal, an error as unknown", async () => {
		const { impl } = fakeFetch([
			{ body: { refundId: REFUND_ID, status: "DUPLICATE_IGNORED" } },
			{
				body: {
					refundId: REFUND_ID,
					status: "REJECTED",
					failureReason: { failureCode: "INVALID_STATE", failureMessage: "Deposit not completed" },
				},
			},
			{ status: SERVER_ERROR, body: { failureReason: { failureCode: "UNKNOWN_ERROR" } } },
		]);
		const provider = client(impl);
		expect((await provider.refund?.(input))?.status).toBe("refund_pending");
		expect(await provider.refund?.(input)).toMatchObject({
			status: "refused",
			message: expect.stringContaining("INVALID_STATE"),
		});
		await expect(provider.refund?.(input)).rejects.toBeInstanceOf(ProviderError);
	});

	it("follows a refund by our id until it is COMPLETED or FAILED", async () => {
		const { impl, calls } = fakeFetch([
			{ body: { status: "FOUND", data: { refundId: REFUND_ID, status: "PROCESSING" } } },
			{ body: { status: "FOUND", data: { refundId: REFUND_ID, status: "COMPLETED", amount: "149000.00" } } },
			{
				body: {
					status: "FOUND",
					data: { refundId: REFUND_ID, status: "FAILED", failureReason: { failureCode: "RECIPIENT_NOT_FOUND" } },
				},
			},
			{ body: { status: "NOT_FOUND" } },
		]);
		const provider = client(impl);
		expect((await provider.refundStatus?.(REFUND_ID))?.status).toBe("refund_pending");
		expect((await provider.refundStatus?.(REFUND_ID))?.status).toBe("refunded");
		expect((await provider.refundStatus?.(REFUND_ID))?.status).toBe("failed");
		expect(calls[0].url).toBe(`${SANDBOX}/v2/refunds/${REFUND_ID}`);
		const since = NOW;
		expect(
			await provider.findRefunds?.({ providerTransactionId: null, refundReference: REFUND_ID, since, until: since }),
		).toEqual([]);
	});
});

const ACTIVE_CONF = {
	companyName: "Optimium Nexus",
	signatureConfiguration: { signedRequestsOnly: true, signedCallbacks: true },
	countries: [
		{
			country: "CIV",
			displayName: { en: "Côte d'Ivoire", fr: "Côte d'Ivoire" },
			prefix: "225",
			providers: [
				{
					provider: "ORANGE_CIV",
					displayName: "Orange",
					nameDisplayedToCustomer: "Orange Money",
					currencies: [
						{
							currency: "XOF",
							operationTypes: {
								DEPOSIT: { minAmount: "100", maxAmount: "1500000", decimalsInAmount: "NONE", status: "OPERATIONAL" },
								REFUND: { minAmount: "100", maxAmount: "1500000" },
							},
						},
					],
				},
				{
					provider: "MTN_MOMO_CIV",
					displayName: "MTN",
					currencies: [
						{
							currency: "XOF",
							// The documentation's example lists operation types instead of keying them.
							operationTypes: [
								{
									operationType: "DEPOSIT",
									minTransactionLimit: "100",
									maxTransactionLimit: "100000",
									status: "DELAYED",
								},
							],
						},
					],
				},
			],
		},
		{
			country: "CMR",
			providers: [
				{
					provider: "MTN_MOMO_CMR",
					currencies: [{ currency: "XAF", operationTypes: [{ DEPOSIT: { minAmount: "100", maxAmount: "500000" } }] }],
				},
			],
		},
		{
			country: "GHA",
			providers: [{ provider: "MTN_MOMO_GHA", currencies: [{ currency: "GHS", operationTypes: { DEPOSIT: {} } }] }],
		},
		{
			country: "SEN",
			providers: [{ provider: "ORANGE_SEN", currencies: [{ currency: "XOF", operationTypes: { PAYOUT: {} } }] }],
		},
	],
};

describe("pawaPay account configuration", () => {
	it("reads the countries, wallets and limits open on the account, both documented shapes", () => {
		const account = parseActiveConfiguration(ACTIVE_CONF);
		expect(account?.signedRequestsOnly).toBe(true);
		const civ = account?.countries.find((entry) => entry.alpha3 === "CIV");
		expect(civ?.country).toBe("CI");
		expect(civ?.wallets).toEqual([
			{
				provider: "ORANGE_CIV",
				name: "Orange Money",
				currency: "XOF",
				minAmount: MIN_LIMIT,
				maxAmount: ORANGE_MAX,
				decimals: "NONE",
				status: "OPERATIONAL",
			},
			{
				provider: "MTN_MOMO_CIV",
				name: "MTN",
				currency: "XOF",
				minAmount: MIN_LIMIT,
				maxAmount: MTN_MAX,
				decimals: null,
				status: "DELAYED",
			},
		]);
	});

	it("offers only countries open for deposits in a currency Mentazia has prices for", () => {
		// Ghana collects in cedis, which currency.ts does not price; Senegal has no deposits switched on.
		expect(pawaPayCollectCountries(parseActiveConfiguration(ACTIVE_CONF))).toEqual(["CI", "CM"]);
		expect(pawaPayCollectCountries(null)).toEqual([]);
	});

	it("tells the customer when no wallet can take the amount now", () => {
		const account = parseActiveConfiguration(ACTIVE_CONF);
		const availability = parseAvailability([
			{
				country: "CIV",
				providers: [{ provider: "ORANGE_CIV", operationTypes: [{ operationType: "DEPOSIT", status: "CLOSED" }] }],
			},
		]);
		const row = { accountConfig: account as unknown as Record<string, unknown>, availability: availability as never };
		const wallets = walletsFor(row, "CI");
		expect(wallets.map((wallet) => [wallet.name, wallet.status])).toEqual([
			["Orange Money", "CLOSED"],
			["MTN", "DELAYED"],
		]);
		expect(walletBlocker(wallets, SMALL)).toBeNull();
		expect(walletBlocker(wallets, AMOUNT)).toBe("over_limit");
		expect(walletBlocker([{ ...wallets[0] }], TINY)).toBe("wallets_closed");
		expect(walletBlocker([], AMOUNT)).toBeNull();
	});

	it("tests the connection with the active configuration", async () => {
		const { impl, calls } = fakeFetch([{ body: ACTIVE_CONF }, { status: UNAUTHORIZED, body: { status: "REJECTED" } }]);
		expect(await client(impl).testConnection()).toMatchObject({
			ok: true,
			message: expect.stringContaining("sandbox"),
		});
		expect(calls[0].url).toBe(`${SANDBOX}/v2/active-conf`);
		expect((await client(impl).testConnection()).ok).toBe(false);
	});

	it("accepts a token, never stores 'Bearer', and keeps only a masked hint", () => {
		const checked = checkCredentials("pawapay", { apiToken: `Bearer ${TOKEN}` });
		expect(checked).toMatchObject({ ok: true, credentials: { apiToken: TOKEN }, mode: null });
		expect(checked.ok && checked.hint.includes(TOKEN)).toBe(false);
		expect(checkCredentials("pawapay", { apiToken: "short" })).toMatchObject({ ok: false });
	});
});

/** pawaPay's side: its own key, published at /v2/public-key/http, signing a callback to our address. */
const pawaPayKeys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pawaPayPublicPem = pawaPayKeys.publicKey.export({ type: "spki", format: "pem" }).toString();
const pawaPayPrivatePem = pawaPayKeys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();

function signedCallback(
	body: string,
	options: { at?: Date; url?: string; privateKeyPem?: string; bytes?: Uint8Array } = {},
): Headers {
	return new Headers(
		signRequest({
			method: "POST",
			url: options.url ?? CALLBACK_URL,
			body: options.bytes ?? body,
			contentType: "application/json",
			keyId: PAWAPAY_KEY_ID,
			privateKeyPem: options.privateKeyPem ?? pawaPayPrivatePem,
			now: options.at ?? NOW,
		}),
	);
}

const CALLBACK = JSON.stringify(depositFound().data);
const keysAnswer = { body: [{ id: PAWAPAY_KEY_ID, key: pawaPayPublicPem }] };

describe("pawaPay callbacks", () => {
	beforeEach(() => clearPawaPayKeyCache());

	it("accepts a callback signed by pawaPay's published key, and reads which deposit it is about", async () => {
		const { impl, calls } = fakeFetch([keysAnswer]);
		const provider = client(impl);
		const check = await provider.checkWebhook({
			headers: signedCallback(CALLBACK),
			rawBody: CALLBACK,
			url: CALLBACK_URL,
		});
		expect(check).toMatchObject({ ok: true, kind: "payment", reference: DEPOSIT_ID });
		expect(calls[0].url).toBe(`${SANDBOX}/v2/public-key/http`);
		// A second delivery uses the cached key, and gives the same digest: the receipts table ignores it.
		const again = await provider.checkWebhook({
			headers: signedCallback(CALLBACK),
			rawBody: CALLBACK,
			url: CALLBACK_URL,
		});
		expect(again.ok && check.ok && again.digest === check.digest).toBe(true);
		expect(calls).toHaveLength(1);
	});

	it("reads a refund callback as being about our refund id", async () => {
		const body = JSON.stringify({ refundId: REFUND_ID, status: "COMPLETED", amount: "149000.00", currency: "XOF" });
		const { impl } = fakeFetch([keysAnswer]);
		expect(
			await client(impl).checkWebhook({ headers: signedCallback(body), rawBody: body, url: CALLBACK_URL }),
		).toMatchObject({
			ok: true,
			kind: "refund",
			reference: REFUND_ID,
		});
	});

	it("refuses a forged signature, a modified body, another address, an unsigned or expired callback", async () => {
		const { impl } = fakeFetch([keysAnswer, keysAnswer]);
		const provider = client(impl);
		const check = (headers: Headers, rawBody = CALLBACK) =>
			provider.checkWebhook({ headers, rawBody, url: CALLBACK_URL });
		const forger = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
		const forgedPem = forger.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
		expect(await check(signedCallback(CALLBACK, { privateKeyPem: forgedPem }))).toMatchObject({
			ok: false,
			reason: "bad_signature",
			detail: "bad_signature",
		});
		const paidMore = CALLBACK.replace('"149000.00"', '"999999.00"');
		expect(await check(signedCallback(CALLBACK), paidMore)).toMatchObject({ ok: false, detail: "bad_digest" });
		// The digest recomputed for the new body, but the signature covered the old digest.
		const swapped = signedCallback(CALLBACK);
		swapped.set("content-digest", signedCallback(paidMore).get("content-digest") ?? "");
		expect(await check(swapped, paidMore)).toMatchObject({ ok: false, detail: "bad_signature" });
		const elsewhere = signedCallback(CALLBACK, { url: "https://app.example/api/mobile-money/webhook/pawapay/other" });
		expect(await check(elsewhere)).toMatchObject({ ok: false, detail: "bad_signature" });
		expect(await check(new Headers({ "content-type": "application/json" }))).toMatchObject({
			ok: false,
			detail: "unsigned",
		});
		const old = signedCallback(CALLBACK, { at: new Date(NOW.getTime() - STALE_MINUTES * MINUTE) });
		expect(await check(old)).toMatchObject({ ok: false, detail: "expired" });
	});

	it("reads the key list again, at most every five minutes, for a key id it does not know", async () => {
		let now = NOW;
		const { impl, calls } = fakeFetch([{ body: [] }, keysAnswer]);
		const provider = client(impl, { now: () => now });
		const at = (minutes: number) => {
			now = new Date(NOW.getTime() + minutes * MINUTE);
			return provider.checkWebhook({
				headers: signedCallback(CALLBACK, { at: now }),
				rawBody: CALLBACK,
				url: CALLBACK_URL,
			});
		};
		expect(await at(0)).toMatchObject({ ok: false, detail: "unknown_key" });
		expect(await at(2)).toMatchObject({ ok: false, detail: "unknown_key" });
		expect(calls).toHaveLength(1);
		expect(await at(STALE_MINUTES + 1)).toMatchObject({ ok: true });
		expect(calls).toHaveLength(2);
	});

	it("keeps using a key list pawaPay cannot refresh for a day, never longer", async () => {
		let now = NOW;
		const down = { status: SERVER_ERROR, body: {} };
		const { impl, calls } = fakeFetch([keysAnswer, down, down]);
		const provider = client(impl, { now: () => now });
		const at = (hours: number) => {
			now = new Date(NOW.getTime() + hours * HOUR);
			return provider.checkWebhook({
				headers: signedCallback(CALLBACK, { at: now }),
				rawBody: CALLBACK,
				url: CALLBACK_URL,
			});
		};
		expect(await at(0)).toMatchObject({ ok: true });
		expect(await at(2)).toMatchObject({ ok: true });
		expect(await at(DAY_HOURS + 1)).toMatchObject({ ok: false, detail: "unknown_key" });
		expect(calls).toHaveLength(3);
	});

	it("checks the digest over the bytes received, before any gunzip or BOM removal", async () => {
		const { impl } = fakeFetch([keysAnswer]);
		const provider = client(impl);
		const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(CALLBACK)]);
		const gzipped = gzipSync(Buffer.from(CALLBACK));
		for (const bytes of [withBom, gzipped]) {
			const headers = signedCallback("", { bytes });
			// The text a reader gets: gunzipped, BOM dropped. The digest only matches the bytes themselves.
			expect(await provider.checkWebhook({ headers, rawBody: CALLBACK, url: CALLBACK_URL })).toMatchObject({
				ok: false,
				detail: "bad_digest",
			});
			expect(
				await provider.checkWebhook({ headers, rawBody: CALLBACK, rawBytes: bytes, url: CALLBACK_URL }),
			).toMatchObject({ ok: true, kind: "payment", reference: DEPOSIT_ID });
		}
	});

	it("verifies only ECDSA P-256 with SHA-256, whatever the alg parameter or the key published", async () => {
		const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
		const rsaPublic = rsa.publicKey.export({ type: "spki", format: "pem" }).toString();
		const resigned = (alg: string | null, signer: (base: Buffer) => Buffer) => {
			const headers = signedCallback(CALLBACK);
			const input = headers.get("signature-input") ?? "";
			const params = alg === null ? input.replace(/;alg="[^"]*"/, "") : input.replace(/alg="[^"]*"/, `alg="${alg}"`);
			headers.set("signature-input", params);
			headers.set("signature", `sig-pp=:${signer(Buffer.from(signatureBaseOf(headers))).toString("base64")}:`);
			return headers;
		};
		const ecdsa = (base: Buffer) => sign("sha256", base, pawaPayKeys.privateKey);
		const pkcs1 = (hash: string) => (base: Buffer) => sign(hash, base, rsa.privateKey);
		const cases = [
			{ headers: resigned("constructor", ecdsa), keys: keysAnswer },
			{ headers: resigned("toString", ecdsa), keys: keysAnswer },
			// PSS announced, PKCS#1 v1.5 sent: the padding is not the one named.
			{
				headers: resigned("rsa-pss-sha512", pkcs1("sha512")),
				keys: { body: [{ id: PAWAPAY_KEY_ID, key: rsaPublic }] },
			},
			// No alg at all, and an RSA key under the expected key id.
			{ headers: resigned(null, pkcs1("sha256")), keys: { body: [{ id: PAWAPAY_KEY_ID, key: rsaPublic }] } },
		];
		for (const { headers, keys } of cases) {
			clearPawaPayKeyCache();
			const { impl } = fakeFetch([keys]);
			expect(await client(impl).checkWebhook({ headers, rawBody: CALLBACK, url: CALLBACK_URL })).toMatchObject({
				ok: false,
				detail: "unsupported_algorithm",
			});
		}
		clearPawaPayKeyCache();
		const { impl } = fakeFetch([keysAnswer]);
		const unnamed = resigned(null, ecdsa);
		expect(await client(impl).checkWebhook({ headers: unnamed, rawBody: CALLBACK, url: CALLBACK_URL })).toMatchObject({
			ok: true,
		});
	});

	it("accepts the raw r‖s encoding RFC 9421 describes as well as pawaPay's DER", async () => {
		const headers = signedCallback(CALLBACK);
		const der = Buffer.from((headers.get("signature") ?? "").slice("sig-pp=:".length, -1), "base64");
		const { createPublicKey, createPrivateKey, verify } = await import("node:crypto");
		const base = signatureBaseOf(headers);
		expect(verify("sha256", Buffer.from(base), createPublicKey(pawaPayPublicPem), der)).toBe(true);
		const raw = sign("sha256", Buffer.from(base), {
			key: createPrivateKey(pawaPayPrivatePem),
			dsaEncoding: "ieee-p1363",
		});
		headers.set("signature", `sig-pp=:${raw.toString("base64")}:`);
		const { impl } = fakeFetch([keysAnswer]);
		expect(await client(impl).checkWebhook({ headers, rawBody: CALLBACK, url: CALLBACK_URL })).toMatchObject({
			ok: true,
		});
	});
});

function signatureBaseOf(headers: Headers): string {
	const input = headers.get("signature-input") ?? "";
	const params = input.slice("sig-pp=".length);
	const url = new URL(CALLBACK_URL);
	return [
		`"@method": POST`,
		`"@authority": ${url.host}`,
		`"@path": ${url.pathname}`,
		`"signature-date": ${headers.get("signature-date")}`,
		`"content-digest": ${headers.get("content-digest")}`,
		`"content-type": ${headers.get("content-type")}`,
		`"@signature-params": ${params}`,
	].join("\n");
}
