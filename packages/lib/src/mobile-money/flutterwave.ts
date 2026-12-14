/**
 * Flutterwave v3: hosted checkout (Flutterwave Standard) limited to Francophone
 * mobile money, verification, refunds with their follow-up, and webhooks
 * carrying the dashboard's secret hash in `verif-hash`.
 *
 * One reference can have several attempts on the hosted page (a failed one, then
 * a paid one), and the documentation does not say which one verify_by_reference
 * returns. So a notification's transaction id is verified first (the method the
 * documentation recommends), and a "failed" answer is never taken as final: the
 * worker asks again for two days.
 * https://developer.flutterwave.com/docs/flutterwave-standard-1
 * https://developer.flutterwave.com/v3.0/docs/transaction-verification
 * https://developer.flutterwave.com/reference/verify-transaction-with-tx_ref
 * https://developer.flutterwave.com/docs/webhooks
 * https://developer.flutterwave.com/v3.0/docs/refunds
 * https://developer.flutterwave.com/v3.0/reference/get-transaction-refunds
 * https://developer.flutterwave.com/v3.0/reference/get-all-refunds
 */

import { isCheckoutUrl } from "@workspace/config/mobile-money";
import { callJson, field, sameSecret, sha256Hex, shortMessage, text, wholeAmount } from "./http";
import {
	type CheckoutLink,
	type CheckoutRequest,
	type ConnectionTest,
	type FetchLike,
	type FlutterwaveCredentials,
	ProviderError,
	type RefundResult,
	type RefundState,
	type SyncWebhookProvider,
	type VerifiedTransaction,
	type WebhookCheck,
} from "./types";

export const FLUTTERWAVE_API = "https://api.flutterwave.com/v3";

const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_BAD_REQUEST = 400;
const HTTP_SERVER_ERROR = 500;
const DATE_LENGTH = 10;
const NUMERIC_ID = /^\d+$/;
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

/**
 * Refund statuses as documented: "completed" alone means initiated and waiting to
 * be paid out; "completed-momo" and the other "completed-…" mean paid out.
 */
export function flutterwaveRefundState(status: string | null): RefundState["status"] {
	const value = (status ?? "").toLowerCase();
	if (value.startsWith("completed-")) return "refunded";
	if (value.includes("fail")) return "failed";
	return "refund_pending";
}

function refundEntry(data: unknown): RefundState | null {
	const id = text(field(data, "id"));
	if (!id) return null;
	const status = text(field(data, "status"));
	return { refundReference: id, status: flutterwaveRefundState(status), message: status ?? "" };
}

function isoDay(date: Date): string {
	return date.toISOString().slice(0, DATE_LENGTH);
}

export function createFlutterwave(
	credentials: FlutterwaveCredentials,
	fetchImpl: FetchLike = fetch,
): SyncWebhookProvider {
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
		if (!isCheckoutUrl(link, "flutterwave")) {
			throw new ProviderError("Flutterwave answered with a payment page outside flutterwave.com");
		}
		return { url: link, providerTransactionId: null };
	}

	async function verifyAt(url: string): Promise<VerifiedTransaction> {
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

	async function verify(reference: string, hint?: { transactionId?: string | null }): Promise<VerifiedTransaction> {
		const id = hint?.transactionId;
		if (id && NUMERIC_ID.test(id)) {
			const byId = await verifyAt(`${FLUTTERWAVE_API}/transactions/${id}/verify`);
			// An id that belongs to another reference proves nothing about this one.
			if (byId.status !== "not_found" && byId.reference === reference) return byId;
		}
		return verifyAt(`${FLUTTERWAVE_API}/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`);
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
		return { ok: true, reference, digest: sha256Hex(input.rawBody), transactionId: text(field(data, "id")) };
	}

	async function refund(input: { providerTransactionId: string; amount: number }): Promise<RefundResult> {
		const url = `${FLUTTERWAVE_API}/transactions/${encodeURIComponent(input.providerTransactionId)}/refund`;
		const { httpStatus, body } = await callJson(fetchImpl, url, {
			method: "POST",
			headers: auth,
			body: { amount: input.amount, comments: "Mentazia refund" },
		});
		const entry = field(body, "status") === "success" ? refundEntry(field(body, "data")) : null;
		if (entry) {
			if (entry.status === "failed")
				return { status: "refused", refundReference: entry.refundReference, message: entry.message };
			return { status: entry.status, refundReference: entry.refundReference, message: entry.message };
		}
		// A clear error on our request is a refusal; anything else may hide a refund that went through.
		if (field(body, "status") === "error" && httpStatus >= HTTP_BAD_REQUEST && httpStatus < HTTP_SERVER_ERROR) {
			return {
				status: "refused",
				refundReference: null,
				message: shortMessage(field(body, "message"), "Flutterwave refused the refund"),
			};
		}
		throw new ProviderError(`Unexpected Flutterwave answer to the refund (${httpStatus})`, httpStatus);
	}

	async function refundStatus(refundReference: string): Promise<RefundState> {
		const url = `${FLUTTERWAVE_API}/refunds/${encodeURIComponent(refundReference)}`;
		const { httpStatus, body } = await callJson(fetchImpl, url, { method: "GET", headers: auth });
		const entry = field(body, "status") === "success" ? refundEntry(field(body, "data")) : null;
		if (!entry) throw new ProviderError(`Unexpected Flutterwave answer about the refund (${httpStatus})`, httpStatus);
		return entry;
	}

	async function findRefunds(input: {
		providerTransactionId: string | null;
		since: Date;
		until: Date;
	}): Promise<RefundState[]> {
		if (!input.providerTransactionId) throw new ProviderError("A Flutterwave refund lookup needs the transaction id");
		const query = new URLSearchParams({
			from: isoDay(input.since),
			to: isoDay(input.until),
			id: input.providerTransactionId,
		});
		const { httpStatus, body } = await callJson(fetchImpl, `${FLUTTERWAVE_API}/refunds?${query}`, {
			method: "GET",
			headers: auth,
		});
		const data = field(body, "data");
		if (field(body, "status") !== "success" || !Array.isArray(data)) {
			throw new ProviderError(`Unexpected Flutterwave answer to the refund list (${httpStatus})`, httpStatus);
		}
		// Filtered by transaction already; an entry naming another transaction is left out.
		const ofTransaction = data.filter((entry) => {
			const tx = text(field(entry, "tx_id")) ?? text(field(entry, "TransactionId"));
			return tx === null || tx === input.providerTransactionId;
		});
		return ofTransaction.map(refundEntry).filter((entry): entry is RefundState => entry !== null);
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

	return { id: "flutterwave", createCheckout, verify, checkWebhook, refund, refundStatus, findRefunds, testConnection };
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
