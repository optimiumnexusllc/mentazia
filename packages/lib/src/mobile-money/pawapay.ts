/**
 * pawaPay Merchant API v2: the hosted Payment Page for deposits, the deposit's
 * status asked server to server, refunds with our own idempotent refund id,
 * callbacks signed per RFC 9421 with pawaPay's published keys, and the account's
 * active configuration (countries, wallets, limits) and wallet availability.
 * Financial requests are signed with our key once the administrator has added
 * its public half in the pawaPay dashboard.
 *
 * A deposit made through the Payment Page exists only once the customer presses
 * Pay: until then pawaPay answers NOT_FOUND, and after the page's 15 minutes an
 * unknown deposit was abandoned.
 * https://docs.pawapay.io/v2/api-reference/payment-page/deposit-via-payment-page
 * https://docs.pawapay.io/v2/docs/payment_page
 * https://docs.pawapay.io/v2/api-reference/deposits/check-deposit-status
 * https://docs.pawapay.io/v2/api-reference/deposits/resend-deposit-callback
 * https://docs.pawapay.io/v2/api-reference/refunds/initiate-refund
 * https://docs.pawapay.io/v2/api-reference/refunds/check-refund-status
 * https://docs.pawapay.io/v2/api-reference/toolkit/active-configuration
 * https://docs.pawapay.io/v2/api-reference/toolkit/availability
 * https://docs.pawapay.io/v2/api-reference/toolkit/public-keys
 * https://docs.pawapay.io/v2/docs/signatures
 */

import { createHash, type KeyObject, randomUUID } from "node:crypto";
import { alpha2FromAlpha3, alpha3FromAlpha2, isCheckoutUrl, mobileMoneyCurrency } from "@workspace/config/mobile-money";
import { callJson, field, sha256Hex, shortMessage, text, wholeAmount } from "./http";
import { publicKeyFromPem, signRequest, verifyCallbackSignature } from "./http-signatures";
import {
	type CheckoutLink,
	type CheckoutRequest,
	type ConnectionTest,
	type FetchLike,
	type MobileMoneyProvider,
	type PawaPayCredentials,
	ProviderError,
	type ProviderMode,
	type RefundRequest,
	type RefundResult,
	type RefundState,
	type RequestSigningKey,
	type VerifiedTransaction,
	type WebhookCheck,
	type WebhookInput,
} from "./types";

export const PAWAPAY_API = { live: "https://api.pawapay.io", test: "https://api.sandbox.pawapay.io" } as const;

const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_SERVER_ERROR = 500;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
/** The Payment Page lives 15 minutes; a deposit still unknown a little after that was abandoned. */
const ABANDONED_MINUTES = 20;
/** pawaPay's sample code reads its key list again at most every five minutes, and at least once a day. */
const KEY_REFRESH_MINUTES = 5;
const KEY_REFRESH_MS = KEY_REFRESH_MINUTES * MINUTE_MS;
const KEY_MAX_AGE_HOURS = 24;
/** A list this old is not used any more, even when pawaPay cannot be reached to read it again. */
const KEY_MAX_AGE_MS = KEY_MAX_AGE_HOURS * HOUR_MS;
const REASON_LENGTH = 50;
const CUSTOMER_MESSAGE = "Mentazia";

export interface PawaPayWallet {
	/** pawaPay's provider code, e.g. ORANGE_CIV. */
	provider: string;
	name: string;
	currency: string;
	minAmount: number | null;
	maxAmount: number | null;
	decimals: "NONE" | "TWO_PLACES" | null;
	status: "OPERATIONAL" | "DELAYED" | "CLOSED" | null;
}

export interface PawaPayCountry {
	alpha3: string;
	/** Alpha-2, or null for a country Mentazia does not know. */
	country: string | null;
	wallets: PawaPayWallet[];
}

/** What the account has switched on, from the active configuration. */
export interface PawaPayAccount {
	companyName: string | null;
	signedRequestsOnly: boolean | null;
	signedCallbacks: boolean | null;
	countries: PawaPayCountry[];
}

export interface PawaPayAvailability {
	alpha3: string;
	provider: string;
	status: "OPERATIONAL" | "DELAYED" | "CLOSED";
}

const WALLET_STATUSES = new Set(["OPERATIONAL", "DELAYED", "CLOSED"]);

function walletStatus(value: unknown): PawaPayWallet["status"] {
	const status = text(value);
	return status && WALLET_STATUSES.has(status) ? (status as PawaPayWallet["status"]) : null;
}

function limit(value: unknown): number | null {
	const raw = text(value);
	if (raw === null) return null;
	const n = Number(raw);
	return Number.isFinite(n) ? n : null;
}

/** The documentation shows `operationTypes` both as an object keyed by type and as a list: both are read. */
export function operationOf(operationTypes: unknown, type: string): unknown {
	if (!Array.isArray(operationTypes)) return field(operationTypes, type);
	const listed = operationTypes.find((entry) => field(entry, "operationType") === type);
	return listed ?? operationTypes.map((entry) => field(entry, type)).find(Boolean);
}

function walletsOf(provider: unknown): PawaPayWallet[] {
	const code = text(field(provider, "provider"));
	const currencies = field(provider, "currencies");
	if (!code || !Array.isArray(currencies)) return [];
	const name = text(field(provider, "nameDisplayedToCustomer")) ?? text(field(provider, "displayName")) ?? code;
	return currencies.flatMap((entry) => {
		const currency = text(field(entry, "currency"));
		const deposit = operationOf(field(entry, "operationTypes"), "DEPOSIT");
		if (!currency || !deposit) return [];
		const decimals = text(field(deposit, "decimalsInAmount"));
		return [
			{
				provider: code,
				name,
				currency: currency.toUpperCase(),
				minAmount: limit(field(deposit, "minAmount") ?? field(deposit, "minTransactionLimit")),
				maxAmount: limit(field(deposit, "maxAmount") ?? field(deposit, "maxTransactionLimit")),
				decimals: decimals === "NONE" || decimals === "TWO_PLACES" ? decimals : null,
				status: walletStatus(field(deposit, "status")),
			},
		];
	});
}

function flag(value: unknown): boolean | null {
	return typeof value === "boolean" ? value : null;
}

export function parseActiveConfiguration(body: unknown): PawaPayAccount | null {
	const countries = field(body, "countries");
	if (!Array.isArray(countries)) return null;
	const signature = field(body, "signatureConfiguration");
	return {
		companyName: text(field(body, "companyName")),
		signedRequestsOnly: flag(field(signature, "signedRequestsOnly")),
		signedCallbacks: flag(field(signature, "signedCallbacks")),
		countries: countries.flatMap((entry) => {
			const alpha3 = text(field(entry, "country"))?.toUpperCase();
			const providers = field(entry, "providers");
			if (!alpha3 || !Array.isArray(providers)) return [];
			return [{ alpha3, country: alpha2FromAlpha3(alpha3), wallets: providers.flatMap(walletsOf) }];
		}),
	};
}

export function parseAvailability(body: unknown): PawaPayAvailability[] | null {
	if (!Array.isArray(body)) return null;
	return body.flatMap((country) => {
		const alpha3 = text(field(country, "country"))?.toUpperCase();
		const providers = field(country, "providers");
		if (!alpha3 || !Array.isArray(providers)) return [];
		return providers.flatMap((provider) => {
			const code = text(field(provider, "provider"));
			const status = walletStatus(field(operationOf(field(provider, "operationTypes"), "DEPOSIT"), "status"));
			return code && status ? [{ alpha3, provider: code, status }] : [];
		});
	});
}

/**
 * The countries customers can pay from: open on the account for deposits, in the
 * currency of the country, and that currency priced by Mentazia (XOF, XAF).
 */
export function pawaPayCollectCountries(account: PawaPayAccount | null): string[] {
	if (!account) return [];
	const countries = account.countries.flatMap(({ country, wallets }) => {
		const currency = country ? mobileMoneyCurrency(country) : null;
		return country && currency && wallets.some((wallet) => wallet.currency === currency) ? [country] : [];
	});
	return [...new Set(countries)].sort();
}

/** pawaPay's own status of a deposit, as Mentazia acts on it: only COMPLETED is paid, only FAILED is not. */
export function depositState(status: string | null): VerifiedTransaction["status"] {
	if (status === "COMPLETED") return "succeeded";
	if (status === "FAILED") return "failed";
	// ACCEPTED, PROCESSING, IN_RECONCILIATION and anything new: not settled yet.
	return "pending";
}

export function refundState(status: string | null): RefundState["status"] {
	if (status === "COMPLETED") return "refunded";
	if (status === "FAILED") return "failed";
	return "refund_pending";
}

function failureMessage(body: unknown, fallback: string): string {
	const reason = field(body, "failureReason");
	const code = text(field(reason, "failureCode"));
	const message = text(field(reason, "failureMessage"));
	return shortMessage([code, message].filter(Boolean).join(": ") || null, fallback);
}

/** Up to 50 characters of the description, shown to the customer on the page. */
function reasonText(description: string): string {
	return description.slice(0, REASON_LENGTH).trim();
}

interface KeyCache {
	keys: Map<string, KeyObject>;
	refreshedAt: number;
	expiresAt: number;
}

/** pawaPay's callback keys, per environment and token: read once an hour, or again (at most every five minutes) for an unknown key id. */
const keyCaches = new Map<string, KeyCache>();

export function clearPawaPayKeyCache(): void {
	keyCaches.clear();
}

/** pawaPay unreachable: a list read in the last day still verifies; an older one may hold a revoked key. */
function staleKey(cached: KeyCache | undefined, keyId: string, now: number): KeyObject | null {
	if (!cached || now - cached.refreshedAt >= KEY_MAX_AGE_MS) return null;
	return cached.keys.get(keyId) ?? null;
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

/**
 * The operator's id is unique only for that operator: two wallets can hand out
 * the same one. It is kept with the operator's code, or our depositId stands in.
 */
export function pawaPayTransactionId(data: unknown): string | null {
	const operator = text(field(field(field(data, "payer"), "accountDetails"), "provider"));
	const id = text(field(data, "providerTransactionId"));
	return operator && id ? `${operator}:${id}` : text(field(data, "depositId"));
}

function depositFrom(data: unknown): VerifiedTransaction {
	const status = text(field(data, "status"));
	const account = field(field(data, "payer"), "accountDetails");
	return {
		status: depositState(status),
		reference: text(field(data, "depositId")),
		amount: wholeAmount(field(data, "amount")),
		currency: text(field(data, "currency")),
		providerTransactionId: pawaPayTransactionId(data),
		paymentMethod: text(field(account, "provider")),
		phone: text(field(account, "phoneNumber")),
		message: status === "FAILED" ? failureMessage(data, "FAILED") : (status ?? ""),
	};
}

function refundEntry(data: unknown): RefundState | null {
	const id = text(field(data, "refundId"));
	if (!id) return null;
	const status = text(field(data, "status"));
	return {
		refundReference: id,
		status: refundState(status),
		message: status === "FAILED" ? failureMessage(data, "FAILED") : (status ?? ""),
	};
}

/**
 * What pawaPay made of a request signed with our key: "accepted" when it went past
 * the signature check (and was refused only for its empty body), "refused" for
 * HTTP_SIGNATURE_ERROR, "unknown" for any other answer.
 */
export interface SigningProbe {
	outcome: "accepted" | "refused" | "unknown";
	message: string;
}

export interface PawaPayClient extends MobileMoneyProvider {
	activeConfiguration(): Promise<PawaPayAccount>;
	availability(): Promise<PawaPayAvailability[]>;
	probeSigning(): Promise<SigningProbe>;
}

/** Codes pawaPay gives to a body it read and found wanting: its signature was checked before. */
const BODY_REFUSALS = new Set(["INVALID_INPUT", "MISSING_PARAMETER", "INVALID_PARAMETER", "UNSUPPORTED_PARAMETER"]);

export function createPawaPay(
	credentials: PawaPayCredentials,
	options: { mode: ProviderMode; signing?: RequestSigningKey | null; fetchImpl?: FetchLike; now?: () => Date },
): PawaPayClient {
	const fetchImpl = options.fetchImpl ?? fetch;
	const base = PAWAPAY_API[options.mode];
	const auth = { Authorization: `Bearer ${credentials.apiToken}` };
	const cacheKey = `${base}:${createHash("sha256").update(credentials.apiToken).digest("hex")}`;
	const clock = options.now ?? (() => new Date());

	function get(path: string) {
		return callJson(fetchImpl, `${base}${path}`, { method: "GET", headers: auth });
	}

	/** Financial requests, signed when a key is set: the signature covers exactly these bytes. */
	function post(path: string, body: unknown) {
		const url = `${base}${path}`;
		const rawBody = JSON.stringify(body);
		const signed = options.signing
			? signRequest({
					method: "POST",
					url,
					body: rawBody,
					contentType: "application/json",
					keyId: options.signing.keyId,
					privateKeyPem: options.signing.privateKeyPem,
					now: clock(),
				})
			: {};
		return callJson(fetchImpl, url, { method: "POST", headers: { ...auth, ...signed }, rawBody });
	}

	function authFailure(httpStatus: number, body: unknown): never {
		throw new ProviderError(failureMessage(body, "pawaPay rejected the API token"), httpStatus);
	}

	async function createCheckout(request: CheckoutRequest): Promise<CheckoutLink> {
		const country = alpha3FromAlpha2(request.country);
		if (!country) throw new ProviderError(`pawaPay does not know the country ${request.country}`);
		const { httpStatus, body } = await post("/v2/paymentpage", {
			depositId: request.reference,
			returnUrl: request.returnUrl,
			customerMessage: CUSTOMER_MESSAGE,
			// Fixing the amount requires fixing the country; the customer picks the wallet on the page.
			amountDetails: { amount: String(request.amount), currency: request.currency },
			country,
			language: request.locale === "en" ? "EN" : "FR",
			reason: reasonText(request.description),
		});
		const url = text(field(body, "redirectUrl")) ?? text(field(body, "redirectURL"));
		if (httpStatus !== HTTP_OK || !url || field(body, "status") === "REJECTED") {
			throw new ProviderError(failureMessage(body, `pawaPay refused the payment page (${httpStatus})`), httpStatus);
		}
		if (!isCheckoutUrl(url, "pawapay"))
			throw new ProviderError("pawaPay answered with a payment page outside pawapay.io");
		return { url, providerTransactionId: null };
	}

	async function verify(reference: string): Promise<VerifiedTransaction> {
		const { httpStatus, body } = await get(`/v2/deposits/${encodeURIComponent(reference)}`);
		if (httpStatus === HTTP_UNAUTHORIZED || httpStatus === HTTP_FORBIDDEN) authFailure(httpStatus, body);
		const status = field(body, "status");
		if (status === "NOT_FOUND") return notFound("NOT_FOUND");
		const data = field(body, "data");
		if (httpStatus !== HTTP_OK || status !== "FOUND" || !data) {
			throw new ProviderError(`Unexpected pawaPay answer (${httpStatus})`, httpStatus);
		}
		return depositFrom(data);
	}

	async function fetchKeys(): Promise<Map<string, KeyObject>> {
		const { httpStatus, body } = await get("/v2/public-key/http");
		if (httpStatus !== HTTP_OK || !Array.isArray(body)) {
			throw new ProviderError(`pawaPay public keys unavailable (${httpStatus})`, httpStatus);
		}
		return new Map(
			body.flatMap((entry) => {
				const id = text(field(entry, "id"));
				const key = publicKeyFromPem(text(field(entry, "key")) ?? "");
				return id && key ? [[id, key] as const] : [];
			}),
		);
	}

	async function keyFor(keyId: string): Promise<KeyObject | null> {
		const now = clock().getTime();
		const cached = keyCaches.get(cacheKey);
		const found = cached && cached.expiresAt > now ? cached.keys.get(keyId) : undefined;
		if (found) return found;
		if (cached && now - cached.refreshedAt < KEY_REFRESH_MS) return null;
		try {
			const keys = await fetchKeys();
			keyCaches.set(cacheKey, { keys, refreshedAt: now, expiresAt: now + HOUR_MS });
			return keys.get(keyId) ?? null;
		} catch {
			return staleKey(cached, keyId, now);
		}
	}

	async function checkWebhook(input: WebhookInput): Promise<WebhookCheck> {
		const signature = await verifyCallbackSignature({
			headers: input.headers,
			rawBody: input.rawBytes ?? input.rawBody,
			url: input.url,
			keyFor,
			now: clock(),
		});
		if (!signature.ok) {
			const reason = signature.reason === "malformed" ? "malformed" : "bad_signature";
			return { ok: false, reason, detail: signature.reason };
		}
		let payload: unknown;
		try {
			payload = JSON.parse(input.rawBody);
		} catch {
			return { ok: false, reason: "malformed" };
		}
		const digest = sha256Hex(input.rawBody);
		const refundId = text(field(payload, "refundId"));
		if (refundId) return { ok: true, kind: "refund", reference: refundId, digest };
		const depositId = text(field(payload, "depositId"));
		if (!depositId) return { ok: false, reason: "malformed" };
		return { ok: true, kind: "payment", reference: depositId, digest };
	}

	async function refund(input: RefundRequest): Promise<RefundResult> {
		if (!input.refundId) throw new ProviderError("A pawaPay refund needs our refund id");
		const { httpStatus, body } = await post("/v2/refunds", {
			refundId: input.refundId,
			depositId: input.paymentReference,
			amount: String(input.amount),
			currency: input.currency,
		});
		const status = field(body, "status");
		// DUPLICATE_IGNORED: this refund id was already accepted, by a request whose answer was lost.
		if (status === "ACCEPTED" || status === "DUPLICATE_IGNORED") {
			return { status: "refund_pending", refundReference: input.refundId, message: String(status) };
		}
		if (status === "REJECTED" && httpStatus < HTTP_SERVER_ERROR) {
			return { status: "refused", refundReference: null, message: failureMessage(body, "REJECTED") };
		}
		throw new ProviderError(`Unexpected pawaPay answer to the refund (${httpStatus})`, httpStatus);
	}

	async function readRefund(refundId: string): Promise<RefundState | null> {
		const { httpStatus, body } = await get(`/v2/refunds/${encodeURIComponent(refundId)}`);
		if (field(body, "status") === "NOT_FOUND") return null;
		const entry = field(body, "status") === "FOUND" ? refundEntry(field(body, "data")) : null;
		if (!entry) throw new ProviderError(`Unexpected pawaPay answer about the refund (${httpStatus})`, httpStatus);
		return entry;
	}

	async function refundStatus(refundReference: string): Promise<RefundState> {
		const entry = await readRefund(refundReference);
		if (!entry) throw new ProviderError("pawaPay does not know this refund");
		return entry;
	}

	async function findRefunds(input: { refundReference?: string | null }): Promise<RefundState[]> {
		if (!input.refundReference) return [];
		const entry = await readRefund(input.refundReference);
		return entry ? [entry] : [];
	}

	async function resendNotification(reference: string): Promise<ConnectionTest> {
		const { httpStatus, body } = await callJson(
			fetchImpl,
			`${base}/v2/deposits/resend-callback/${encodeURIComponent(reference)}`,
			{ method: "POST", headers: auth },
		);
		if (field(body, "status") === "ACCEPTED") return { ok: true, message: "ACCEPTED" };
		return { ok: false, message: failureMessage(body, `pawaPay answered ${httpStatus}`) };
	}

	async function activeConfiguration(): Promise<PawaPayAccount> {
		const { httpStatus, body } = await get("/v2/active-conf");
		if (httpStatus === HTTP_UNAUTHORIZED || httpStatus === HTTP_FORBIDDEN) authFailure(httpStatus, body);
		const account = httpStatus === HTTP_OK ? parseActiveConfiguration(body) : null;
		if (!account) throw new ProviderError(`Unexpected pawaPay configuration answer (${httpStatus})`, httpStatus);
		return account;
	}

	async function availability(): Promise<PawaPayAvailability[]> {
		const { httpStatus, body } = await get("/v2/availability?operationType=DEPOSIT");
		const parsed = httpStatus === HTTP_OK ? parseAvailability(body) : null;
		if (!parsed) throw new ProviderError(`Unexpected pawaPay availability answer (${httpStatus})`, httpStatus);
		return parsed;
	}

	/** An empty payment page request, signed: pawaPay checks the signature before it reads the body. */
	async function probeSigning(): Promise<SigningProbe> {
		if (!options.signing) return { outcome: "unknown", message: "no_signing_key" };
		let answer: Awaited<ReturnType<typeof post>>;
		try {
			answer = await post("/v2/paymentpage", {});
		} catch (error) {
			return { outcome: "unknown", message: error instanceof Error ? error.message : "unreachable" };
		}
		const code = text(field(field(answer.body, "failureReason"), "failureCode"));
		const message = code ?? `HTTP ${answer.httpStatus}`;
		if (code === "HTTP_SIGNATURE_ERROR") return { outcome: "refused", message };
		if (code && BODY_REFUSALS.has(code)) return { outcome: "accepted", message };
		return { outcome: "unknown", message };
	}

	async function testConnection(): Promise<ConnectionTest> {
		const environment = options.mode === "live" ? "production" : "sandbox";
		try {
			const account = await activeConfiguration();
			const name = account.companyName ? ` · ${account.companyName}` : "";
			return {
				ok: true,
				message: `pawaPay ${environment} answered${name} · ${account.countries.length} countries`,
			};
		} catch (error) {
			return { ok: false, message: error instanceof Error ? error.message : `pawaPay ${environment} unreachable` };
		}
	}

	return {
		id: "pawapay",
		createCheckout,
		verify,
		checkWebhook,
		refund,
		refundStatus,
		findRefunds,
		testConnection,
		resendNotification,
		activeConfiguration,
		availability,
		probeSigning,
		newReference: () => randomUUID(),
		newRefundId: () => randomUUID(),
		abandonedAfterMs: ABANDONED_MINUTES * MINUTE_MS,
	};
}
