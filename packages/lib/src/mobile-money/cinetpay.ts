/**
 * CinetPay checkout API v2: a payment link, a status check, and notifications
 * signed with an HMAC-SHA256 of the posted fields in the `x-token` header. The
 * checkout API has no refund call: refunds go through the CinetPay back office.
 * https://docs.cinetpay.com/api/1.0-fr/checkout/initialisation
 * https://docs.cinetpay.com/api/1.0-fr/checkout/verification
 * https://docs.cinetpay.com/api/1.0-fr/checkout/hmac
 * https://docs.cinetpay.com/api/1.0-en/checkout/tableau
 */

import { randomBytes } from "node:crypto";
import { callJson, field, hmacSha256Hex, sameSecret, sha256Hex, shortMessage, text, wholeAmount } from "./http";
import {
	type CheckoutLink,
	type CheckoutRequest,
	type CinetPayCredentials,
	type ConnectionTest,
	type FetchLike,
	type MobileMoneyProvider,
	ProviderError,
	type VerifiedTransaction,
	type WebhookCheck,
} from "./types";

export const CINETPAY_API = "https://api-checkout.cinetpay.com/v2";

/** In the order CinetPay concatenates them for the x-token HMAC. */
export const CINETPAY_SIGNED_FIELDS = [
	"cpm_site_id",
	"cpm_trans_id",
	"cpm_trans_date",
	"cpm_amount",
	"cpm_currency",
	"signature",
	"payment_method",
	"cel_phone_num",
	"cpm_phone_prefixe",
	"cpm_language",
	"cpm_version",
	"cpm_payment_config",
	"cpm_page_action",
	"cpm_custom",
	"cpm_designation",
	"cpm_error_message",
] as const;

const CODE_CREATED = "201";
const CODE_SUCCESS = "00";
/** Waiting for the customer to confirm, pay or type their OTP. */
const WAITING_CODES = new Set(["623", "662", "663"]);
const FAILED_CODES = new Set(["600", "602", "604", "606", "627"]);
const AUTH_CODES = new Set(["608", "609"]);
const TEST_ID_BYTES = 8;

const SAFE_PUNCTUATION = new Set([".", ",", "'", "-"]);
const DIGITS = new Set("0123456789");

function isLetterOrDigit(char: string): boolean {
	return DIGITS.has(char) || char.toLowerCase() !== char.toUpperCase();
}

/**
 * CinetPay refuses some punctuation in descriptions: keep letters (any script),
 * digits, spaces and a few separators. "Pro 3 mois" stays; "Pro #3 / $" loses "#", "/" and "$".
 */
export function cinetPayDescription(value: string): string {
	const kept = [...value].map((char) => (isLetterOrDigit(char) || SAFE_PUNCTUATION.has(char) ? char : " "));
	return kept.join("").split(" ").filter(Boolean).join(" ");
}

function statusFrom(code: string | null, status: string | null): VerifiedTransaction["status"] {
	if (code === CODE_SUCCESS && status === "ACCEPTED") return "succeeded";
	if (status === "REFUSED" || (code !== null && FAILED_CODES.has(code))) return "failed";
	// Unknown codes and WAITING_* stay pending: never activated, and expired by reconciliation.
	return "pending";
}

export function cinetPaySignature(form: URLSearchParams, secretKey: string): string {
	return hmacSha256Hex(secretKey, CINETPAY_SIGNED_FIELDS.map((name) => form.get(name) ?? "").join(""));
}

export function createCinetPay(credentials: CinetPayCredentials, fetchImpl: FetchLike = fetch): MobileMoneyProvider {
	const account = { apikey: credentials.apiKey, site_id: credentials.siteId };

	async function createCheckout(request: CheckoutRequest): Promise<CheckoutLink> {
		const { httpStatus, body } = await callJson(fetchImpl, `${CINETPAY_API}/payment`, {
			method: "POST",
			body: {
				...account,
				transaction_id: request.reference,
				amount: request.amount,
				currency: request.currency,
				description: cinetPayDescription(request.description),
				notify_url: request.notifyUrl,
				return_url: request.returnUrl,
				channels: "MOBILE_MONEY",
				lang: request.locale,
				metadata: request.reference,
				customer_name: request.customer.name,
				customer_email: request.customer.email,
				customer_country: request.country,
			},
		});
		const data = field(body, "data");
		const url = text(field(data, "payment_url"));
		if (text(field(body, "code")) !== CODE_CREATED || !url) {
			const reason = text(field(body, "description")) ?? text(field(body, "message"));
			throw new ProviderError(shortMessage(reason, "CinetPay refused the payment"), httpStatus);
		}
		return { url, providerTransactionId: text(field(data, "payment_token")) };
	}

	async function check(reference: string) {
		return callJson(fetchImpl, `${CINETPAY_API}/payment/check`, {
			method: "POST",
			body: { ...account, transaction_id: reference },
		});
	}

	async function verify(reference: string): Promise<VerifiedTransaction> {
		const { httpStatus, body } = await check(reference);
		const code = text(field(body, "code"));
		if (!body || !code) throw new ProviderError(`Unexpected CinetPay answer (${httpStatus})`, httpStatus);
		if (AUTH_CODES.has(code)) throw new ProviderError("CinetPay rejected the API key or site ID", httpStatus);
		const data = field(body, "data");
		const status = text(field(data, "status"));
		return {
			status: WAITING_CODES.has(code) ? "pending" : statusFrom(code, status),
			reference,
			amount: wholeAmount(field(data, "amount")),
			currency: text(field(data, "currency")),
			// An empty operator id is no id: kept as "", it would collide with every other empty one.
			providerTransactionId: text(field(data, "operator_id"))?.trim() || null,
			paymentMethod: text(field(data, "payment_method")),
			phone: null,
			message: shortMessage(field(body, "message"), code),
		};
	}

	function checkWebhook(input: { headers: Headers; rawBody: string }): WebhookCheck {
		const form = new URLSearchParams(input.rawBody);
		const expected = cinetPaySignature(form, credentials.secretKey);
		if (!sameSecret(input.headers.get("x-token")?.toLowerCase(), expected)) {
			return { ok: false, reason: "bad_signature" };
		}
		if (form.get("cpm_site_id") !== credentials.siteId) return { ok: false, reason: "other_account" };
		const reference = form.get("cpm_trans_id");
		if (!reference) return { ok: false, reason: "malformed" };
		return { ok: true, reference, digest: sha256Hex(input.rawBody) };
	}

	async function testConnection(): Promise<ConnectionTest> {
		const probe = `MZMTEST${randomBytes(TEST_ID_BYTES).toString("hex").toUpperCase()}`;
		const { httpStatus, body } = await check(probe);
		const code = text(field(body, "code"));
		if (!code) return { ok: false, message: `CinetPay answered ${httpStatus} without a code` };
		if (AUTH_CODES.has(code)) {
			return { ok: false, message: shortMessage(field(body, "message"), `CinetPay refused the keys (${code})`) };
		}
		return { ok: true, message: `CinetPay recognised the API key and site ID (code ${code})` };
	}

	return { id: "cinetpay", createCheckout, verify, checkWebhook, testConnection };
}
