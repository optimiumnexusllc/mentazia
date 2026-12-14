import type { MobileMoneyCurrency, MobileMoneyProviderId } from "@workspace/config/mobile-money";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type ProviderMode = "test" | "live";

export interface CheckoutRequest {
	reference: string;
	/** Whole CFA francs. */
	amount: number;
	currency: MobileMoneyCurrency;
	country: string;
	description: string;
	customer: { email: string; name: string };
	returnUrl: string;
	notifyUrl: string;
	locale: "fr" | "en";
}

export interface CheckoutLink {
	url: string;
	providerTransactionId: string | null;
}

/** What the provider says about a payment when asked directly, server to server. */
export interface VerifiedTransaction {
	status: "succeeded" | "pending" | "failed" | "not_found";
	reference: string | null;
	amount: number | null;
	currency: string | null;
	providerTransactionId: string | null;
	paymentMethod: string | null;
	/** Raw from the provider; mask it before keeping it anywhere. */
	phone: string | null;
	message: string;
}

export type WebhookCheck =
	/** `transactionId`: the provider's id of the attempt the notification is about, when it carries one. */
	| { ok: true; reference: string; digest: string; transactionId?: string | null }
	| { ok: false; reason: "bad_signature" | "malformed" | "other_account" };

/**
 * The provider's answer to a refund request. "refused" is a definite no (nothing
 * was refunded); a network error or an unreadable answer throws instead, since
 * the refund may then have gone through.
 */
export interface RefundResult {
	status: "refunded" | "refund_pending" | "refused";
	refundReference: string | null;
	message: string;
}

/** Where a refund stands with the provider. */
export interface RefundState {
	refundReference: string;
	status: "refunded" | "refund_pending" | "failed";
	message: string;
}

export interface ConnectionTest {
	ok: boolean;
	message: string;
}

export interface MobileMoneyProvider {
	id: MobileMoneyProviderId;
	createCheckout(request: CheckoutRequest): Promise<CheckoutLink>;
	/** `transactionId` (from a notification) names the attempt to check when one reference has several. */
	verify(reference: string, hint?: { transactionId?: string | null }): Promise<VerifiedTransaction>;
	checkWebhook(input: { headers: Headers; rawBody: string }): WebhookCheck;
	/** Absent when the provider has no refund API: the console then shows the manual procedure. */
	refund?: (input: { providerTransactionId: string; amount: number }) => Promise<RefundResult>;
	/** Where one refund stands, by the provider's refund id. */
	refundStatus?: (refundReference: string) => Promise<RefundState>;
	/** The refunds already made on a transaction, to know whether an unanswered request went through. */
	findRefunds?: (input: { providerTransactionId: string; since: Date; until: Date }) => Promise<RefundState[]>;
	testConnection(): Promise<ConnectionTest>;
}

export class ProviderError extends Error {
	constructor(
		message: string,
		readonly httpStatus: number | null = null,
	) {
		super(message);
		this.name = "ProviderError";
	}
}

export interface FlutterwaveCredentials {
	secretKey: string;
	/** The "secret hash" set in the Flutterwave dashboard, sent back in the verif-hash header. */
	secretHash: string;
}

export interface CinetPayCredentials {
	apiKey: string;
	siteId: string;
	/** Signs notifications (x-token header). */
	secretKey: string;
}

export type ProviderCredentials =
	| { provider: "flutterwave"; credentials: FlutterwaveCredentials }
	| { provider: "cinetpay"; credentials: CinetPayCredentials };
