import { createHash } from "node:crypto";
import type { MobileMoneyProviderId } from "@workspace/config/mobile-money";
import { maskSecret } from "../secret-box";
import { createCinetPay } from "./cinetpay";
import { createFlutterwave, flutterwaveKeyMode } from "./flutterwave";
import { createPawaPay } from "./pawapay";
import type {
	CinetPayCredentials,
	FetchLike,
	FlutterwaveCredentials,
	MobileMoneyProvider,
	PawaPayCredentials,
	ProviderMode,
	RequestSigningKey,
} from "./types";

const MAX_FIELD = 300;
const MIN_HASH_LENGTH = 16;
const MIN_KEY_LENGTH = 8;
const MIN_TOKEN_LENGTH = 20;
/** pawaPay's tokens are JWTs of a few hundred characters; this leaves room for longer ones. */
export const MAX_PAWAPAY_TOKEN = 4096;

function clean(value: unknown): string {
	return typeof value === "string" ? value.trim().slice(0, MAX_FIELD) : "";
}

export type CredentialsCheck =
	| {
			ok: true;
			credentials: FlutterwaveCredentials | CinetPayCredentials | PawaPayCredentials;
			mode: ProviderMode | null;
			hint: string;
	  }
	| { ok: false; error: string };

/** pawaPay tokens are JWTs, longer than the other fields; whether one is for the sandbox is not in the token. */
function pawaPayCredentials(input: Record<string, unknown>): CredentialsCheck {
	const raw = typeof input.apiToken === "string" ? input.apiToken.trim() : "";
	const apiToken = raw.replace(/^Bearer\s+/i, "");
	if (apiToken.length < MIN_TOKEN_LENGTH || apiToken.length > MAX_PAWAPAY_TOKEN || /\s/.test(apiToken)) {
		return { ok: false, error: "pawapay_api_token" };
	}
	return { ok: true, credentials: { apiToken }, mode: null, hint: maskSecret(apiToken) };
}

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

/** The credential that names the account: another one may be another account, which does not know our payments. */
function accountKey(provider: MobileMoneyProviderId, credentials: unknown): string {
	const values = (credentials ?? {}) as Record<string, unknown>;
	const pick = (name: string) => (typeof values[name] === "string" ? (values[name] as string) : "");
	if (provider === "pawapay") return pick("apiToken");
	if (provider === "flutterwave") return pick("secretKey");
	return `${pick("siteId")}:${pick("apiKey")}`;
}

/** SHA-256 of the account's credential: kept on each payment, it never reveals the credential. */
export function credentialsFingerprint(provider: MobileMoneyProviderId, credentials: unknown): string {
	return createHash("sha256")
		.update(`${provider}:${accountKey(provider, credentials)}`, "utf8")
		.digest("hex");
}

/** Validates what the administrator typed; the hint is the only part ever shown again. */
export function checkCredentials(provider: MobileMoneyProviderId, input: Record<string, unknown>): CredentialsCheck {
	if (provider === "pawapay") return pawaPayCredentials(input);
	return provider === "flutterwave" ? flutterwaveCredentials(input) : cinetPayCredentials(input);
}

export function buildProvider(
	provider: MobileMoneyProviderId,
	credentials: unknown,
	fetchImpl: FetchLike = fetch,
	options: { mode?: ProviderMode; signing?: RequestSigningKey | null } = {},
): MobileMoneyProvider {
	if (provider === "pawapay") {
		return createPawaPay(credentials as PawaPayCredentials, {
			mode: options.mode ?? "test",
			signing: options.signing,
			fetchImpl,
		});
	}
	if (provider === "flutterwave") return createFlutterwave(credentials as FlutterwaveCredentials, fetchImpl);
	return createCinetPay(credentials as CinetPayCredentials, fetchImpl);
}
