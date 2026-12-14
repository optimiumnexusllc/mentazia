/**
 * Flutterwave v3: hosted checkout (Flutterwave Standard) limited to Francophone
 * mobile money, verification by our reference, refunds, and webhooks carrying
 * the dashboard's secret hash in `verif-hash`.
 * https://developer.flutterwave.com/docs/flutterwave-standard-1
 * https://developer.flutterwave.com/v3.0/docs/transaction-verification
 * https://developer.flutterwave.com/docs/webhooks
 * https://developer.flutterwave.com/v3.0/docs/refunds
 */

import { callJson, field, sameSecret, sha256Hex, shortMessage, text, wholeAmount } from "./http";
import {
	type CheckoutLink,
	type CheckoutRequest,
	type ConnectionTest,
	type FetchLike,
	type FlutterwaveCredentials,
	type MobileMoneyProvider,
	ProviderError,
	type RefundResult,
	type VerifiedTransaction,
	type WebhookCheck,
} from "./types";

export const FLUTTERWAVE_API = "https://api.flutterwave.com/v3";

const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_BAD_REQUEST = 400;
/** The customer has an hour on the hosted page; a late payment is still found by reconciliation. */
const SESSION_MINUTES = 60;

/** Test keys carry "_TEST" (FLWSECK_TEST-…); live keys do not. */
export function flutterwaveKeyMode(secretKey: string): "test" | "live" | null {
	if (!secretKey.startsWith("FLWSECK")) return null;
	return secretKey.includes("_TEST") ? "test" : "live";
}

function verifiedStatus(status: string | null): VerifiedTransaction["status"] {
	if (status === "successful") return "succeeded";
	if (status === "failed" || status === "cancelled") return "failed";
	return "pending";
}

export function createFlutterwave(
	credentials: FlutterwaveCredentials,
	fetchImpl: FetchLike = fetch,
): MobileMoneyProvider {
	const auth = { Authorization: `Bearer ${credentials.secretKey}` };

	async function createCheckout(request: CheckoutRequest): Promise<CheckoutLink> {
		const { httpStatus, body } = await callJson(fetchImpl, `${FLUTTERWAVE_API}/payments`, {
			method: "POST",
			headers: auth,
			body: {
				tx_ref: request.reference,
				amount: request.amount,
				currency: request.currency,
				redirect_url: request.returnUrl,
				payment_options: "mobilemoneyfranco",
				session_duration: SESSION_MINUTES,
				customer: { email: request.customer.email, name: request.customer.name },
				customizations: { title: "Mentazia", description: request.description },
				meta: { reference: request.reference },
			},
		});
		const link = text(field(field(body, "data"), "link"));
		if (field(body, "status") !== "success" || !link) {
			throw new ProviderError(shortMessage(field(body, "message"), "Flutterwave refused the payment"), httpStatus);
		}
		return { url: link, providerTransactionId: null };
	}

	async function verify(reference: string): Promise<VerifiedTransaction> {
		const url = `${FLUTTERWAVE_API}/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`;
		const { httpStatus, body } = await callJson(fetchImpl, url, { method: "GET", headers: auth });
		if (httpStatus === HTTP_UNAUTHORIZED) throw new ProviderError("Flutterwave rejected the secret key", httpStatus);
		const data = field(body, "data");
		if (field(body, "status") !== "success" || !data) {
			if (httpStatus === HTTP_NOT_FOUND || httpStatus === HTTP_BAD_REQUEST || field(body, "status") === "error") {
				return notFound(shortMessage(field(body, "message"), "No transaction found"));
			}
			throw new ProviderError(`Unexpected Flutterwave answer (${httpStatus})`, httpStatus);
		}
		return {
			status: verifiedStatus(text(field(data, "status"))),
			reference: text(field(data, "tx_ref")),
			amount: wholeAmount(field(data, "amount")),
			currency: text(field(data, "currency")),
			providerTransactionId: text(field(data, "id")),
			paymentMethod: text(field(data, "payment_type")),
			phone: text(field(field(data, "customer"), "phone_number")),
			message: shortMessage(field(data, "processor_response"), text(field(data, "status")) ?? ""),
		};
	}

	function checkWebhook(input: { headers: Headers; rawBody: string }): WebhookCheck {
		if (!sameSecret(input.headers.get("verif-hash"), credentials.secretHash)) {
			return { ok: false, reason: "bad_signature" };
		}
		let payload: unknown;
		try {
			payload = JSON.parse(input.rawBody);
		} catch {
			return { ok: false, reason: "malformed" };
		}
		const data = field(payload, "data") ?? payload;
		const reference = text(field(data, "tx_ref")) ?? text(field(data, "txRef"));
		if (!reference) return { ok: false, reason: "malformed" };
		return { ok: true, reference, digest: sha256Hex(input.rawBody) };
	}

	async function refund(input: { providerTransactionId: string; amount: number }): Promise<RefundResult> {
		const url = `${FLUTTERWAVE_API}/transactions/${encodeURIComponent(input.providerTransactionId)}/refund`;
		const { httpStatus, body } = await callJson(fetchImpl, url, {
			method: "POST",
			headers: auth,
			body: { amount: input.amount, comments: "Mentazia refund" },
		});
		const data = field(body, "data");
		if (field(body, "status") !== "success" || !data) {
			throw new ProviderError(shortMessage(field(body, "message"), "Flutterwave refused the refund"), httpStatus);
		}
		const status = text(field(data, "status")) ?? "";
		return {
			status: status.startsWith("completed") ? "refunded" : "refund_pending",
			refundReference: text(field(data, "id")),
			message: status,
		};
	}

	async function testConnection(): Promise<ConnectionTest> {
		const mode = flutterwaveKeyMode(credentials.secretKey);
		if (!mode) return { ok: false, message: "The secret key should start with FLWSECK" };
		const { httpStatus, body } = await callJson(fetchImpl, `${FLUTTERWAVE_API}/balances`, {
			method: "GET",
			headers: auth,
		});
		if (field(body, "status") === "success") return { ok: true, message: `Flutterwave answered (${mode} key)` };
		return { ok: false, message: shortMessage(field(body, "message"), `Flutterwave answered ${httpStatus}`) };
	}

	return { id: "flutterwave", createCheckout, verify, checkWebhook, refund, testConnection };
}

function notFound(message: string): VerifiedTransaction {
	return {
		status: "not_found",
		reference: null,
		amount: null,
		currency: null,
		providerTransactionId: null,
		paymentMethod: null,
		phone: null,
		message,
	};
}
