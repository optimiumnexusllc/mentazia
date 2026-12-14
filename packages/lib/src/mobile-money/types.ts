import type { MobileMoneyCurrency, MobileMoneyProviderId } from "@workspace/config/mobile-money";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type ProviderMode = "test" | "live";

export interface CheckoutRequest {
	reference: string;
	/** Whole units of the currency (XOF and XAF have no decimals). */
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
	/**
	 * `transactionId`: the provider's id of the attempt the notification is about, when it carries one.
	 * `kind` "refund": `reference` is then the refund's id, not the payment's.
	 */
	| { ok: true; reference: string; digest: string; transactionId?: string | null; kind?: "payment" | "refund" }
	| { ok: false; reason: "bad_signature" | "malformed" | "other_account"; detail?: string };

export interface WebhookInput {
	headers: Headers;
	/** The body as text, for reading it. */
	rawBody: string;
	/** The bytes as received (still compressed, BOM kept), when the signature covers them. */
	rawBytes?: Uint8Array;
	/** The address the notification was configured to reach: signatures that cover it are checked against it. */
	url: string;
}

export interface RefundRequest {
	providerTransactionId: string;
	/** Our reference of the payment (pawaPay's depositId). */
	paymentReference: string;
	amount: number;
	currency: string;
	/** Our id for the refund, for providers that take one: the same id twice is one refund. */
	refundId: string | null;
}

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
	checkWebhook(input: WebhookInput): WebhookCheck | Promise<WebhookCheck>;
	/** Absent when the provider has no refund API: the console then shows the manual procedure. */
	refund?: (input: RefundRequest) => Promise<RefundResult>;
	/** Where one refund stands, by the provider's refund id. */
	refundStatus?: (refundReference: string) => Promise<RefundState>;
	/** The refunds already made on a transaction (or under our refund id), to know whether an unanswered request went through. */
	findRefunds?: (input: {
		providerTransactionId: string | null;
		refundReference?: string | null;
		since: Date;
		until: Date;
	}) => Promise<RefundState[]>;
	testConnection(): Promise<ConnectionTest>;
	/** For providers that need a reference of their own format (pawaPay: a UUID). */
	newReference?: () => string;
	/** For providers that take our refund id, kept before the request is sent so a retry repeats it. */
	newRefundId?: () => string;
	/** A payment the provider still does not know after this long was abandoned on its page. */
	abandonedAfterMs?: number;
	/** Asks the provider to send its notification about a settled payment again. */
	resendNotification?: (reference: string) => Promise<ConnectionTest>;
}

/** Flutterwave and CinetPay check a notification with what they hold, without asking anything. */
export type SyncWebhookProvider = Omit<MobileMoneyProvider, "checkWebhook"> & {
	checkWebhook(input: Pick<WebhookInput, "headers" | "rawBody">): WebhookCheck;
};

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

export interface PawaPayCredentials {
	apiToken: string;
}

/** Our key for signed requests, once the administrator has added its public half in the pawaPay dashboard. */
export interface RequestSigningKey {
	keyId: string;
	privateKeyPem: string;
}

export type ProviderCredentials =
	| { provider: "pawapay"; credentials: PawaPayCredentials }
	| { provider: "flutterwave"; credentials: FlutterwaveCredentials }
	| { provider: "cinetpay"; credentials: CinetPayCredentials };
