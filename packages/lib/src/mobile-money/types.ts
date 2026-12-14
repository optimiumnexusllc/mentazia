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
	| { ok: true; reference: string; digest: string }
	| { ok: false; reason: "bad_signature" | "malformed" | "other_account" };

export interface RefundResult {
	status: "refunded" | "refund_pending";
	refundReference: string | null;
	message: string;
}

export interface ConnectionTest {
	ok: boolean;
	message: string;
}

export interface MobileMoneyProvider {
	id: MobileMoneyProviderId;
	createCheckout(request: CheckoutRequest): Promise<CheckoutLink>;
	verify(reference: string): Promise<VerifiedTransaction>;
	checkWebhook(input: { headers: Headers; rawBody: string }): WebhookCheck;
	/** Absent when the provider has no refund API: the console then shows the manual procedure. */
	refund?: (input: { providerTransactionId: string; amount: number }) => Promise<RefundResult>;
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
