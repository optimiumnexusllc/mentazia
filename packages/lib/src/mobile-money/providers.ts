import type { MobileMoneyProviderId } from "@workspace/config/mobile-money";
import { maskSecret } from "../secret-box";
import { createCinetPay } from "./cinetpay";
import { createFlutterwave, flutterwaveKeyMode } from "./flutterwave";
import type {
	CinetPayCredentials,
	FetchLike,
	FlutterwaveCredentials,
	MobileMoneyProvider,
	ProviderMode,
} from "./types";

const MAX_FIELD = 300;
const MIN_HASH_LENGTH = 16;
const MIN_KEY_LENGTH = 8;

function clean(value: unknown): string {
	return typeof value === "string" ? value.trim().slice(0, MAX_FIELD) : "";
}

export type CredentialsCheck =
	| { ok: true; credentials: FlutterwaveCredentials | CinetPayCredentials; mode: ProviderMode | null; hint: string }
	| { ok: false; error: string };

function flutterwaveCredentials(input: Record<string, unknown>): CredentialsCheck {
	const secretKey = clean(input.secretKey);
	const secretHash = clean(input.secretHash);
	const mode = flutterwaveKeyMode(secretKey);
	if (!mode) return { ok: false, error: "flutterwave_secret_key" };
	if (secretHash.length < MIN_HASH_LENGTH) return { ok: false, error: "flutterwave_secret_hash" };
	return { ok: true, credentials: { secretKey, secretHash }, mode, hint: maskSecret(secretKey) };
}

function cinetPayCredentials(input: Record<string, unknown>): CredentialsCheck {
	const apiKey = clean(input.apiKey);
	const siteId = clean(input.siteId);
	const secretKey = clean(input.secretKey);
	if (apiKey.length < MIN_KEY_LENGTH) return { ok: false, error: "cinetpay_api_key" };
	if (!siteId) return { ok: false, error: "cinetpay_site_id" };
	if (secretKey.length < MIN_KEY_LENGTH) return { ok: false, error: "cinetpay_secret_key" };
	// CinetPay keys do not say whether the account is in test or live: the administrator does.
	return {
		ok: true,
		credentials: { apiKey, siteId, secretKey },
		mode: null,
		hint: `site ${siteId} · ${maskSecret(apiKey)}`,
	};
}

/** Validates what the administrator typed; the hint is the only part ever shown again. */
export function checkCredentials(provider: MobileMoneyProviderId, input: Record<string, unknown>): CredentialsCheck {
	return provider === "flutterwave" ? flutterwaveCredentials(input) : cinetPayCredentials(input);
}

export function buildProvider(
	provider: MobileMoneyProviderId,
	credentials: unknown,
	fetchImpl: FetchLike = fetch,
): MobileMoneyProvider {
	if (provider === "flutterwave") return createFlutterwave(credentials as FlutterwaveCredentials, fetchImpl);
	return createCinetPay(credentials as CinetPayCredentials, fetchImpl);
}
