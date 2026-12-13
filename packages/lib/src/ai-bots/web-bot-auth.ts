/**
 * Checks the HTTP message signature (RFC 9421, the "Web Bot Auth" profile) that some AI agents put on their
 * requests: ChatGPT agent signs with `Signature-Agent: "https://chatgpt.com"`, Google-Agent with
 * `Signature-Agent: g="https://agent.bot.goog"`. Keys come only from the directories of agents in the catalog, never
 * from a URL the request names, so a forged header can't make the server fetch anything else.
 */

import { createHash, createPublicKey, verify } from "node:crypto";
import { entryForSignatureAgent } from "./catalog";

/** What a collector forwards from a signed request. Used for the check, then dropped. */
export interface SignatureEvidence {
	signature: string;
	input: string;
	agent: string;
	/** The Host the request was sent to. */
	authority?: string;
	method?: string;
	/** Path and query as requested. */
	target?: string;
	scheme?: string;
	/** Other covered headers, lower-case names. */
	headers?: Record<string, string>;
}

/** "invalid": the signature is wrong, expired or made with another key. "unchecked": it could not be checked. */
export type SignatureCheck = "valid" | "invalid" | "unchecked";

export interface CoveredComponent {
	name: string;
	/** Its parameters as sent, e.g. `;key="g"` for one member of a dictionary header. */
	rawParams: string;
	key: string | null;
}

export interface SignatureParams {
	label: string;
	components: CoveredComponent[];
	params: Record<string, string | number | boolean>;
	/** The inner list and its parameters exactly as sent: the `@signature-params` line is built from it. */
	raw: string;
}

const DIRECTORY_PATH = "/.well-known/http-message-signatures-directory";
const KEY_CACHE_MS = 3_600_000;
const KEY_RETRY_MS = 600_000;
const ROTATION_REFRESH_MS = 60_000;
const FETCH_TIMEOUT_MS = 5_000;
/** A collector sends events minutes after the request: the signature must have been valid when it was made. */
const CLOCK_SKEW_S = 120;
const MS_PER_S = 1_000;
const MAX_HEADER = 4_096;

// A dictionary member's name and the rest: `sig1=("@authority");tag="x"` → ("sig1", `("@authority");tag="x"`); "=x" is rejected.
// https://regex101.com/?flavor=javascript&regex=%5E(%5Ba-z*%5D%5Ba-z0-9_.*-%5D*)%3D(.*)%24&flags=gm&testString=sig1%3D(%22%40authority%22)%3Btag%3D%22x%22%0A%3Dx
const MEMBER = /^([a-z*][a-z0-9_.*-]*)=(.*)$/;
// One component of an inner list with its parameters: `("@authority" "signature-agent";key="g")` → ("@authority", ""),
// then ("signature-agent", `;key="g"`); `(x)` has none.
// https://regex101.com/?flavor=javascript&regex=%22(%5B%5E%22%5D*)%22((%3F%3A%3B%5Ba-z%5D%2B(%3F%3A%3D(%3F%3A%22%5B%5E%22%5D*%22%7C%5B%5E%5Cs%3B)%22%5D%2B))%3F)*)&flags=g&testString=(%22%40authority%22%20%22signature-agent%22%3Bkey%3D%22g%22)%0A(x)
const COMPONENT = /"([^"]*)"((?:;[a-z]+(?:=(?:"[^"]*"|[^\s;)"]+))?)*)/g;
// The `key` parameter of a component: `;key="g"` → "g"; `;sf` has none.
// https://regex101.com/?flavor=javascript&regex=%3Bkey%3D%22(%5B%5E%22%5D*)%22&flags=gm&testString=%3Bkey%3D%22g%22%0A%3Bsf
const KEY_PARAM = /;key="([^"]*)"/;
// A byte sequence: `:AbC=:` → "AbC="; `AbC` is rejected.
// https://regex101.com/?flavor=javascript&regex=%5E%3A(%5BA-Za-z0-9%2B%2F%3D_-%5D*)%3A%24&flags=gm&testString=%3AAbC%3D%3A%0AAbC
const BYTES = /^:([A-Za-z0-9+/=_-]*):$/;

/** Splits a structured-field dictionary on top-level commas, leaving commas inside quotes and parentheses alone. */
export function splitMembers(header: string): string[] {
	const members: string[] = [];
	let depth = 0;
	let quoted = false;
	let start = 0;
	[...header].forEach((char, index) => {
		if (char === '"' && header[index - 1] !== "\\") quoted = !quoted;
		if (quoted) return;
		if (char === "(") depth += 1;
		if (char === ")") depth -= 1;
		if (char === "," && depth === 0) {
			members.push(header.slice(start, index).trim());
			start = index + 1;
		}
	});
	members.push(header.slice(start).trim());
	return members.filter(Boolean);
}

function dictionary(header: string): Map<string, string> {
	return new Map(
		splitMembers(header.slice(0, MAX_HEADER)).flatMap((member) => {
			const match = MEMBER.exec(member);
			return match ? [[match[1] as string, (match[2] as string).trim()] as const] : [];
		}),
	);
}

function paramValue(raw: string): string | number | boolean {
	if (raw.startsWith('"')) return raw.slice(1, -1);
	if (raw === "?1") return true;
	if (raw === "?0") return false;
	const n = Number(raw);
	return Number.isFinite(n) ? n : raw;
}

export function parseSignatureInput(header: string): SignatureParams[] {
	return [...dictionary(header)].flatMap(([label, value]) => {
		const close = value.indexOf(")");
		if (!value.startsWith("(") || close < 0) return [];
		const components = [...value.slice(0, close + 1).matchAll(COMPONENT)].map((match) => ({
			name: match[1] as string,
			rawParams: match[2] ?? "",
			key: KEY_PARAM.exec(match[2] ?? "")?.[1] ?? null,
		}));
		const params = Object.fromEntries(
			value
				.slice(close + 1)
				.split(";")
				.filter(Boolean)
				.map((pair) => {
					const at = pair.indexOf("=");
					return at < 0 ? [pair.trim(), true] : [pair.slice(0, at).trim(), paramValue(pair.slice(at + 1).trim())];
				}),
		);
		return [{ label, components, params, raw: value }];
	});
}

export function parseSignatures(header: string): Map<string, Buffer> {
	return new Map(
		[...dictionary(header)].flatMap(([label, value]) => {
			const match = BYTES.exec(value);
			return match ? [[label, Buffer.from(match[1] as string, "base64")] as const] : [];
		}),
	);
}

/** A header's value as covered: the whole field, or one member of it when the component names a `key`. */
function fieldValue(raw: string | undefined, key: string | null): string | null {
	if (raw === undefined) return null;
	return key === null ? raw.trim() : (dictionary(raw).get(key) ?? null);
}

function targetParts(target: string | undefined): { path: string; query: string } {
	const value = target || "/";
	const at = value.indexOf("?");
	return at < 0 ? { path: value, query: "" } : { path: value.slice(0, at), query: value.slice(at + 1) };
}

/** The value of one covered component, or null when the collector did not forward it. */
function componentValue(component: CoveredComponent, evidence: SignatureEvidence): string | null {
	const { path, query } = targetParts(evidence.target);
	const scheme = (evidence.scheme ?? "https").toLowerCase();
	const authority = evidence.authority?.toLowerCase() ?? null;
	const derived: Record<string, () => string | null> = {
		"@authority": () => authority,
		"@method": () => evidence.method?.toUpperCase() ?? null,
		"@path": () => (evidence.target ? path : null),
		"@query": () => (evidence.target ? `?${query}` : null),
		"@target-uri": () => (authority && evidence.target ? `${scheme}://${authority}${evidence.target}` : null),
		"@scheme": () => scheme,
		"@request-target": () => evidence.target ?? null,
		"signature-agent": () => fieldValue(evidence.agent, component.key),
	};
	const fromDerived = derived[component.name];
	if (fromDerived) return fromDerived();
	return fieldValue(evidence.headers?.[component.name], component.key);
}

export function signatureBase(params: SignatureParams, evidence: SignatureEvidence): string | null {
	const lines = params.components.map((component) => {
		const value = componentValue(component, evidence);
		return value === null ? null : `"${component.name}"${component.rawParams}: ${value}`;
	});
	if (lines.some((line) => line === null)) return null;
	return [...lines, `"@signature-params": ${params.raw}`].join("\n");
}

/** RFC 7638 thumbprint of an Ed25519 public key, as Web Bot Auth uses it for `keyid`. */
export function jwkThumbprint(jwk: { crv?: unknown; x?: unknown }): string {
	const canonical = JSON.stringify({ crv: jwk.crv, kty: "OKP", x: jwk.x });
	return createHash("sha256").update(canonical).digest("base64url");
}

interface Directory {
	keys: Map<string, ReturnType<typeof createPublicKey>>;
	expiresAt: number;
}

const directories = new Map<string, Directory>();
/** When each directory was last read again for an unknown key, so forged key ids can't make us fetch it on every hit. */
const rotationRefreshes = new Map<string, number>();

export function clearSignatureKeyCache(): void {
	directories.clear();
	rotationRefreshes.clear();
}

function keysFrom(json: unknown): Directory["keys"] {
	const list = (json as { keys?: unknown })?.keys;
	const keys: Directory["keys"] = new Map();
	if (!Array.isArray(list)) return keys;
	list.forEach((key: { kty?: unknown; crv?: unknown; x?: unknown; kid?: unknown }) => {
		if (key?.kty !== "OKP" || key.crv !== "Ed25519" || typeof key.x !== "string") return;
		try {
			const publicKey = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: key.x }, format: "jwk" });
			keys.set(jwkThumbprint(key), publicKey);
			// The directory draft's own example declares a `kid` that is not the RFC 7638 thumbprint; honor both.
			if (typeof key.kid === "string" && key.kid) keys.set(key.kid, publicKey);
		} catch {
			// One malformed key must not hide the others.
		}
	});
	return keys;
}

/** Reads an agent's key directory afresh, bypassing the cache: the Ed25519 key ids it publishes. */
export async function readSignatureDirectory(agentUrl: string, fetcher: typeof fetch = fetch): Promise<string[]> {
	const response = await fetcher(`${agentUrl}${DIRECTORY_PATH}`, {
		headers: { accept: "application/http-message-signatures-directory+json, application/json" },
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
	});
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return [...keysFrom(await response.json()).keys()];
}

async function directoryFor(
	agentUrl: string,
	fetcher: typeof fetch,
	now: number,
	fresh = false,
): Promise<Directory["keys"]> {
	const cached = directories.get(agentUrl);
	if (!fresh && cached && cached.expiresAt > now) return cached.keys;
	let keys: Directory["keys"] = new Map();
	try {
		const response = await fetcher(`${agentUrl}${DIRECTORY_PATH}`, {
			headers: { accept: "application/http-message-signatures-directory+json, application/json" },
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		});
		if (response.ok) keys = keysFrom(await response.json());
	} catch (error) {
		console.warn(`[ai-bots] signature directory unavailable for ${agentUrl}:`, error);
	}
	// A failed download keeps the previous keys rather than leaving every signed agent unchecked.
	const kept = keys.size > 0 ? keys : (cached?.keys ?? keys);
	directories.set(agentUrl, { keys: kept, expiresAt: now + (keys.size > 0 ? KEY_CACHE_MS : KEY_RETRY_MS) });
	return kept;
}

/**
 * The key a signature names. An unknown key id may be a key the agent has just rotated in, so the directory is read
 * again, at most once a minute; a key still unknown proves nothing either way.
 */
async function keyFor(agentUrl: string, keyid: string, fetcher: typeof fetch, now: number) {
	const key = (await directoryFor(agentUrl, fetcher, now)).get(keyid);
	if (key) return key;
	const last = rotationRefreshes.get(agentUrl);
	if (last !== undefined && now - last < ROTATION_REFRESH_MS) return undefined;
	rotationRefreshes.set(agentUrl, now);
	return (await directoryFor(agentUrl, fetcher, now, true)).get(keyid);
}

function pickSignature(evidence: SignatureEvidence): SignatureParams | null {
	const candidates = parseSignatureInput(evidence.input).filter((params) =>
		params.components.some((component) => component.name === "signature-agent"),
	);
	return candidates.find((params) => params.params.tag === "web-bot-auth") ?? candidates[0] ?? null;
}

/** Web Bot Auth requires both bounds: a signature without them would stay valid forever once captured. */
function hasValidityWindow(params: SignatureParams): boolean {
	return typeof params.params.created === "number" && typeof params.params.expires === "number";
}

function inValidity(params: SignatureParams, at: Date): boolean {
	const seconds = at.getTime() / MS_PER_S;
	const created = params.params.created as number;
	const expires = params.params.expires as number;
	return seconds >= created - CLOCK_SKEW_S && seconds <= expires + CLOCK_SKEW_S;
}

/**
 * Whether a request was signed by the agent its `Signature-Agent` names. `at` is when the request was made: the
 * collector forwards it later, when a short-lived signature has already expired.
 */
export async function checkSignature(
	evidence: SignatureEvidence,
	options: { at?: Date; fetcher?: typeof fetch; now?: number } = {},
): Promise<SignatureCheck> {
	const entry = entryForSignatureAgent(evidence.agent);
	const params = pickSignature(evidence);
	if (!entry?.signatureAgent || !params) return "unchecked";
	const signature = parseSignatures(evidence.signature).get(params.label);
	const keyid = params.params.keyid;
	if (!signature || typeof keyid !== "string") return "invalid";
	if (!hasValidityWindow(params)) return "unchecked";
	if (!inValidity(params, options.at ?? new Date())) return "invalid";
	const base = signatureBase(params, evidence);
	if (base === null) return "unchecked";
	const key = await keyFor(entry.signatureAgent, keyid, options.fetcher ?? fetch, options.now ?? Date.now());
	if (!key) return "unchecked";
	try {
		return verify(null, Buffer.from(base), key, signature) ? "valid" : "invalid";
	} catch {
		return "invalid";
	}
}
