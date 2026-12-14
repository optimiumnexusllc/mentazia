/**
 * HTTP message signatures as pawaPay uses them (RFC 9421 with a body digest from
 * RFC 9530): label `sig-pp`, ECDSA P-256 over SHA-256 with a DER-encoded
 * signature, and a `Signature-Date` header covered by the signature. The parsing
 * and the signature base are the ones the AI bot checks use.
 * https://docs.pawapay.io/v2/docs/signatures
 */

import {
	createHash,
	createPrivateKey,
	createPublicKey,
	generateKeyPairSync,
	type KeyObject,
	randomBytes,
	sign,
	timingSafeEqual,
	verify,
} from "node:crypto";
import {
	parseSignatureInput,
	parseSignatures,
	type SignatureEvidence,
	type SignatureParams,
	signatureBase,
} from "../ai-bots/web-bot-auth";

export const SIGNATURE_LABEL = "sig-pp";
export const SIGNATURE_ALGORITHM = "ecdsa-p256-sha256";
/** pawaPay rejects a request after `expires`; a minute is what its documentation uses. */
const VALIDITY_S = 60;
/** Clocks drift: a callback signed this much "in the future", or expired this recently, still counts. */
const CLOCK_SKEW_S = 30;
/** A signature older than this is refused even if its `expires` says otherwise: no captured callback lives long. */
const MAX_AGE_S = 300;
const MS_PER_S = 1000;
const KEY_ID_BYTES = 3;
const DATE_LENGTH = 10;

const COVERED = ["@method", "@authority", "@path", "signature-date", "content-digest", "content-type"] as const;
/** What a callback must cover for its signature to say anything about this body sent to this address. */
const REQUIRED_COVERED = ["@method", "@authority", "@path", "content-digest"];
/** pawaPay signs its callbacks with ECDSA P-256 only: any other algorithm, or a key of another kind, is refused. */
const CALLBACK_CURVE = "prime256v1";
const CALLBACK_HASH = "sha256";
const DIGESTS = new Map([
	["sha-512", "sha512"],
	["sha-256", "sha256"],
]);

export type BodyBytes = string | Uint8Array;

function bytesOf(body: BodyBytes): Buffer {
	return typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);
}

export function contentDigest(body: BodyBytes): string {
	return `sha-512=:${createHash("sha512").update(bytesOf(body)).digest("base64")}:`;
}

/** Whether `Content-Digest` matches these exact bytes, with every algorithm it names that we know. */
export function contentDigestMatches(header: string | null, body: BodyBytes): boolean {
	if (!header) return false;
	const bytes = bytesOf(body);
	const digests = [...parseSignatures(header)].filter(([alg]) => DIGESTS.has(alg));
	if (digests.length === 0) return false;
	return digests.every(([alg, received]) => {
		const expected = createHash(DIGESTS.get(alg) as string)
			.update(bytes)
			.digest();
		return received.length === expected.length && timingSafeEqual(received, expected);
	});
}

export interface SigningKeyPair {
	keyId: string;
	publicKeyPem: string;
	privateKeyPem: string;
}

/** A P-256 key pair: the public half goes into the pawaPay dashboard under this key id. */
export function generateSigningKey(now = new Date()): SigningKeyPair {
	const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
	const day = now.toISOString().slice(0, DATE_LENGTH).replaceAll("-", "");
	return {
		keyId: `mentazia-${day}-${randomBytes(KEY_ID_BYTES).toString("hex")}`,
		publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
		privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
	};
}

function evidenceFor(
	url: URL,
	method: string,
	input: string,
	signature: string,
	headers: Record<string, string>,
): SignatureEvidence {
	return {
		signature,
		input,
		agent: "",
		authority: url.host,
		method,
		target: `${url.pathname}${url.search}`,
		scheme: url.protocol.replace(":", ""),
		headers,
	};
}

/** The headers that sign one request: send them with exactly this body. */
export function signRequest(input: {
	method: string;
	url: string;
	body: BodyBytes;
	contentType: string;
	keyId: string;
	privateKeyPem: string;
	now?: Date;
}): Record<string, string> {
	const url = new URL(input.url);
	const now = input.now ?? new Date();
	const created = Math.floor(now.getTime() / MS_PER_S);
	const components = url.search ? [...COVERED, "@query"] : [...COVERED];
	const list = components.map((name) => `"${name}"`).join(" ");
	const params = `;alg="${SIGNATURE_ALGORITHM}";keyid="${input.keyId}";created=${created};expires=${created + VALIDITY_S}`;
	const signatureInput = `${SIGNATURE_LABEL}=(${list})${params}`;
	const headers = {
		"content-type": input.contentType,
		"content-digest": contentDigest(input.body),
		"signature-date": now.toISOString(),
	};
	const [parsed] = parseSignatureInput(signatureInput);
	const base = parsed ? signatureBase(parsed, evidenceFor(url, input.method, signatureInput, "", headers)) : null;
	if (!base) throw new Error("signature_base");
	const signature = sign("sha256", Buffer.from(base), {
		key: createPrivateKey(input.privateKeyPem),
		dsaEncoding: "der",
	});
	return {
		"Content-Type": headers["content-type"],
		"Content-Digest": headers["content-digest"],
		"Signature-Date": headers["signature-date"],
		"Signature-Input": signatureInput,
		Signature: `${SIGNATURE_LABEL}=:${signature.toString("base64")}:`,
	};
}

export type CallbackSignatureCheck =
	| { ok: true; keyId: string }
	| {
			ok: false;
			reason:
				| "unsigned"
				| "bad_digest"
				| "malformed"
				| "unsupported_algorithm"
				| "expired"
				| "unknown_key"
				| "bad_signature";
	  };

function pickParams(input: string): SignatureParams | null {
	const all = parseSignatureInput(input);
	return all.find((params) => params.label === SIGNATURE_LABEL) ?? all[0] ?? null;
}

function covers(params: SignatureParams, url: URL): boolean {
	const names = new Set(params.components.map((component) => component.name));
	const required = url.search ? [...REQUIRED_COVERED, "@query"] : REQUIRED_COVERED;
	return required.every((name) => names.has(name));
}

function fresh(params: SignatureParams, now: Date): boolean {
	const { created, expires } = params.params;
	if (typeof created !== "number" || typeof expires !== "number") return false;
	const seconds = now.getTime() / MS_PER_S;
	return created <= seconds + CLOCK_SKEW_S && seconds <= expires + CLOCK_SKEW_S && seconds - created <= MAX_AGE_S;
}

function headerValues(headers: Headers, params: SignatureParams): Record<string, string> {
	return Object.fromEntries(
		params.components
			.filter((component) => !component.name.startsWith("@"))
			.flatMap((component) => {
				const value = headers.get(component.name);
				return value === null ? [] : [[component.name, value] as const];
			}),
	);
}

export function isCallbackKey(key: KeyObject): boolean {
	return key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === CALLBACK_CURVE;
}

/** ECDSA signatures are DER per pawaPay; RFC 9421 itself says raw r‖s, so both are tried. */
function verifies(base: string, key: KeyObject, signature: Buffer): boolean {
	const data = Buffer.from(base);
	return (["der", "ieee-p1363"] as const).some((dsaEncoding) => {
		try {
			return verify(CALLBACK_HASH, data, { key, dsaEncoding }, signature);
		} catch {
			return false;
		}
	});
}

/**
 * Checks a callback: its body against `Content-Digest`, then the signature over
 * the address the callback was configured with (not the Host it arrived on), with
 * a key from pawaPay's public key list. `keyFor` may refresh that list once for an unknown key id.
 */
export async function verifyCallbackSignature(input: {
	headers: Headers;
	/** The bytes received, before any decoding: `Content-Digest` is computed over them. */
	rawBody: BodyBytes;
	/** The callback URL configured in pawaPay. */
	url: string;
	method?: string;
	keyFor: (keyId: string) => Promise<KeyObject | null>;
	now?: Date;
}): Promise<CallbackSignatureCheck> {
	const signatureHeader = input.headers.get("signature");
	const inputHeader = input.headers.get("signature-input");
	if (!signatureHeader || !inputHeader) return { ok: false, reason: "unsigned" };
	if (!contentDigestMatches(input.headers.get("content-digest"), input.rawBody)) {
		return { ok: false, reason: "bad_digest" };
	}
	const url = new URL(input.url);
	const params = pickParams(inputHeader);
	const signature = params ? parseSignatures(signatureHeader).get(params.label) : undefined;
	const keyId = params?.params.keyid;
	if (!params || !signature || typeof keyId !== "string" || !covers(params, url)) {
		return { ok: false, reason: "malformed" };
	}
	const alg = params.params.alg;
	if (alg !== undefined && alg !== SIGNATURE_ALGORITHM) return { ok: false, reason: "unsupported_algorithm" };
	if (!fresh(params, input.now ?? new Date())) return { ok: false, reason: "expired" };
	const evidence = evidenceFor(
		url,
		input.method ?? "POST",
		inputHeader,
		signatureHeader,
		headerValues(input.headers, params),
	);
	const base = signatureBase(params, evidence);
	if (base === null) return { ok: false, reason: "malformed" };
	const key = await input.keyFor(keyId);
	if (!key) return { ok: false, reason: "unknown_key" };
	if (!isCallbackKey(key)) return { ok: false, reason: "unsupported_algorithm" };
	return verifies(base, key, signature) ? { ok: true, keyId } : { ok: false, reason: "bad_signature" };
}

export function publicKeyFromPem(pem: string): KeyObject | null {
	try {
		return createPublicKey(pem);
	} catch {
		return null;
	}
}
