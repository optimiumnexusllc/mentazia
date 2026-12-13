/**
 * What may be sent to a customer's site: the kit's contract, then tighter
 * limits of our own (sizes, URLs on the brand's own domain, crawler names,
 * same-site redirects), so a malformed or oversized asset never leaves Mentazia.
 */

import { createHash } from "node:crypto";
import type { KitAssetKind } from "../db/schema-kit";
import { normalizePath } from "../edge/paths";
import { adviceOnly, type KitPayloads, kitPayloads, SAFE_FILENAME } from "../kit/contract";
import { hostInDomain } from "../search-engines/site-verification";

export type ValidationCode =
	| "unknown-kind"
	| "invalid"
	| "too-large"
	| "off-domain"
	| "bad-jsonld"
	| "bad-agent"
	| "bad-redirect"
	| "bad-file"
	| "unsafe-text";

export type ValidAsset = { [K in KitAssetKind]: { kind: K; payload: KitPayloads[K] } }[KitAssetKind];
type AssetOf<K extends KitAssetKind> = Extract<ValidAsset, { kind: K }>;

const MAX_PAYLOAD_BYTES = 200_000;
const MAX_JSONLD_BYTES = 32_000;
const MAX_JSONLD_DEPTH = 12;
const MAX_FAQ_ITEMS = 30;
const MAX_FAQ_QUESTION = 300;
const MAX_FAQ_ANSWER = 3_000;
const MAX_MARKDOWN = 100_000;
const MAX_LLMS_TXT = 100_000;
const MAX_ROBOTS_AGENTS = 40;
const MAX_FILE_BYTES = 500_000;
const MAX_PATH = 500;

export const LIMITS = Object.freeze({
	payloadBytes: MAX_PAYLOAD_BYTES,
	jsonLdBytes: MAX_JSONLD_BYTES,
	faqItems: MAX_FAQ_ITEMS,
	markdown: MAX_MARKDOWN,
	llmsTxt: MAX_LLMS_TXT,
	robotsAgents: MAX_ROBOTS_AGENTS,
	fileBytes: MAX_FILE_BYTES,
} as const);

/** The types Mentazia serves from its own domain; any other file (HTML included) is only explained by hand. */
export const HOSTED_FILE_TYPES: ReadonlySet<string> = new Set([
	"text/plain",
	"text/markdown",
	"text/csv",
	"application/json",
	"application/ld+json",
	"application/xml",
	"text/xml",
]);

const SCHEMA_ORG = "https://schema.org";
const WEB_PROTOCOLS: readonly string[] = ["https:", "http:"];

// A crawler's user-agent token. Matches "OAI-SearchBot", "Claude-User"; rejects "Bad Bot", "x\nDisallow: /".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9%5D%5BA-Za-z0-9._-%5D%7B0%2C59%7D%24&flags=gm&testString=OAI-SearchBot%0AClaude-User%0ABad%20Bot
const AGENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/;
// The schema.org context, with or without a trailing slash, http or https. Matches "https://schema.org/"; rejects "https://evil.test".
// https://regex101.com/?flavor=javascript&regex=%5Ehttps%3F%3A%5C%2F%5C%2Fschema%5C.org%5C%2F%3F%24&flags=gm&testString=https%3A%2F%2Fschema.org%2F%0Ahttp%3A%2F%2Fschema.org%0Ahttps%3A%2F%2Fevil.test
const SCHEMA_CONTEXT = /^https?:\/\/schema\.org\/?$/;
// Characters a path on the site may not hold. Matches "/a b", "/a<b"; rejects "/old-page?x=1".
// https://regex101.com/?flavor=javascript&regex=%5B%5Cs%3C%3E%22%5C%5C%5D&flags=gm&testString=%2Fa%20b%0A%2Fa%3Cb%0A%2Fold-page%3Fx%3D1
const UNSAFE_PATH_CHARS = /[\s<>"\\]/;
// Characters that can end a <script> block or a JS string once an SEO plugin prints JSON-LD without escaping them.
// Matches "</script>", "a > b", U+2028; leaves "Café & Co" alone.
// https://regex101.com/?flavor=javascript&regex=%5B%3C%3E%5Cu2028%5Cu2029%5D&flags=gm&testString=%3C%2Fscript%3E%0Aa%20%3E%20b%0ACaf%C3%A9%20%26%20Co
const SCRIPT_BREAKING = /[<>\u2028\u2029]/;

export class AssetValidationError extends Error {
	constructor(
		public readonly code: ValidationCode,
		detail = "",
	) {
		super(detail ? `${code}: ${detail}` : code);
	}
}

function compareKeys([a]: [string, unknown], [b]: [string, unknown]): number {
	if (a === b) return 0;
	return a < b ? -1 : 1;
}

/** Same value, same text: keys sorted at every level. */
export function stableJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
	if (value && typeof value === "object") {
		const entries = Object.entries(value as Record<string, unknown>)
			.filter(([, item]) => item !== undefined)
			.sort(compareKeys);
		return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
	}
	return JSON.stringify(value ?? null);
}

export function payloadHash(kind: string, payload: unknown): string {
	return createHash("sha256")
		.update(`${kind}\n${stableJson(payload)}`)
		.digest("hex");
}

function depth(value: unknown, level = 0): number {
	if (level > MAX_JSONLD_DEPTH) return level;
	if (Array.isArray(value)) return Math.max(level, ...value.map((item) => depth(item, level + 1)));
	if (value && typeof value === "object") {
		return Math.max(level, ...Object.values(value).map((item) => depth(item, level + 1)));
	}
	return level;
}

function typesOf(node: Record<string, unknown>): string[] {
	const type = node["@type"];
	if (typeof type === "string") return [type];
	return Array.isArray(type) ? type.filter((item): item is string => typeof item === "string") : [];
}

function nodesOf(json: Record<string, unknown>): Record<string, unknown>[] {
	const graph = json["@graph"];
	// A @graph is a list of nodes; each is checked for a type before use.
	return Array.isArray(graph) ? (graph as Record<string, unknown>[]) : [json];
}

/** The first key or text in the value that could break out of a script block, or null. */
function scriptBreakingText(value: unknown): string | null {
	if (typeof value === "string") return SCRIPT_BREAKING.test(value) ? value : null;
	const entries: [string | null, unknown][] = Array.isArray(value)
		? value.map((item) => [null, item])
		: value && typeof value === "object"
			? Object.entries(value)
			: [];
	for (const [key, item] of entries) {
		if (key !== null && SCRIPT_BREAKING.test(key)) return key;
		const found = scriptBreakingText(item);
		if (found !== null) return found;
	}
	return null;
}

const UNSAFE_PREVIEW_CHARS = 80;

/**
 * A JSON-LD object with a schema.org context and a type, within size and depth
 * limits, and with no "<", ">", U+2028 or U+2029 in any key or text: Yoast and
 * Rank Math print their graph without escaping them.
 */
export function checkJsonLd(json: Record<string, unknown>): Record<string, unknown> {
	const context = json["@context"];
	const nodes = nodesOf(json);
	const typed = nodes.every((node) => node && typeof node === "object" && typesOf(node).length);
	if (!nodes.length || !typed) throw new AssetValidationError("bad-jsonld", "@type");
	if (context !== undefined && !(typeof context === "string" && SCHEMA_CONTEXT.test(context))) {
		throw new AssetValidationError("bad-jsonld", "@context");
	}
	if (Buffer.byteLength(JSON.stringify(json)) > MAX_JSONLD_BYTES)
		throw new AssetValidationError("too-large", "json-ld");
	if (depth(json) > MAX_JSONLD_DEPTH) throw new AssetValidationError("bad-jsonld", "depth");
	const unsafe = scriptBreakingText(json);
	if (unsafe !== null) throw new AssetValidationError("unsafe-text", unsafe.slice(0, UNSAFE_PREVIEW_CHARS));
	return { "@context": SCHEMA_ORG, ...json };
}

export function jsonLdTypes(json: Record<string, unknown>): string[] {
	return nodesOf(json).flatMap(typesOf);
}

function onDomain(url: string | undefined, domain: string): void {
	if (url === undefined) return;
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new AssetValidationError("off-domain", url);
	}
	if (!WEB_PROTOCOLS.includes(parsed.protocol) || !hostInDomain(parsed.hostname, domain)) {
		throw new AssetValidationError("off-domain", url);
	}
}

const PATH_BASE = "https://path.invalid";

/** The text as a path on this site only: a browser resolves "//evil.example/x" or "/\\evil.example" to another site. */
function ownPath(text: string): string {
	if (!text.startsWith("/") || text.startsWith("//") || UNSAFE_PATH_CHARS.test(text) || text.length > MAX_PATH) {
		throw new AssetValidationError("bad-redirect", text);
	}
	let resolved: URL;
	try {
		resolved = new URL(text, PATH_BASE);
	} catch {
		throw new AssetValidationError("bad-redirect", text);
	}
	if (resolved.origin !== PATH_BASE) throw new AssetValidationError("bad-redirect", text);
	return text;
}

/** A redirect source or target as a path on the site; a full URL must be on the brand's domain. */
export function sitePath(value: string, domain: string): string {
	const text = value.trim();
	if (text.startsWith("/") && !text.startsWith("//")) return ownPath(text);
	onDomain(text, domain);
	const url = new URL(text);
	return ownPath(`${url.pathname}${url.search}`);
}

/**
 * A redirect any channel may set up (edge, Shopify, WordPress…): both ends become paths on the brand's
 * site, the source has no query (it would never match) and is not the home page, and the target is not
 * the source again once "/old/" and "/old?ref=1" are seen as "/old", which would loop forever.
 */
export function checkRedirect(fromValue: string, toValue: string, domain: string): { from: string; to: string } {
	const from = sitePath(fromValue, domain);
	const to = sitePath(toValue, domain);
	if (from.includes("?") || from.includes("#")) throw new AssetValidationError("bad-redirect", from);
	const source = normalizePath(from);
	if (source === "/" || normalizePath(new URL(to, PATH_BASE).pathname) === source) {
		throw new AssetValidationError("bad-redirect", from);
	}
	return { from, to };
}

function tooLong(text: string | undefined, max: number, what: string): void {
	if ((text ?? "").length > max) throw new AssetValidationError("too-large", what);
}

type Checker<K extends KitAssetKind> = (asset: AssetOf<K>, domain: string) => AssetOf<K>;

const checkers: { readonly [K in KitAssetKind]: Checker<K> } = {
	jsonld: (asset, domain) => {
		onDomain(asset.payload.url, domain);
		if (asset.payload.scope === "page" && !asset.payload.url) throw new AssetValidationError("invalid", "url");
		return { kind: "jsonld", payload: { ...asset.payload, json: checkJsonLd(asset.payload.json) } };
	},
	"local-business": (asset) => ({ kind: "local-business", payload: { json: checkJsonLd(asset.payload.json) } }),
	faq: (asset, domain) => {
		onDomain(asset.payload.url, domain);
		if (asset.payload.items.length > MAX_FAQ_ITEMS) throw new AssetValidationError("too-large", "faq");
		asset.payload.items.forEach((item) => {
			tooLong(item.question, MAX_FAQ_QUESTION, "faq");
			tooLong(item.answer, MAX_FAQ_ANSWER, "faq");
		});
		return asset;
	},
	page: (asset) => {
		tooLong(asset.payload.markdown, MAX_MARKDOWN, "markdown");
		const jsonld = asset.payload.jsonld?.map((json) => checkJsonLd(json));
		return { kind: "page", payload: { ...asset.payload, jsonld } };
	},
	"page-update": (asset, domain) => {
		onDomain(asset.payload.url, domain);
		if (adviceOnly("page-update", asset.payload)) throw new AssetValidationError("invalid", "advice-only");
		tooLong(asset.payload.appendMarkdown, MAX_MARKDOWN, "markdown");
		return asset;
	},
	meta: (asset, domain) => {
		onDomain(asset.payload.url, domain);
		if (adviceOnly("meta", asset.payload)) throw new AssetValidationError("invalid", "advice-only");
		return asset;
	},
	"llms-txt": (asset) => {
		tooLong(asset.payload.content, MAX_LLMS_TXT, "llms.txt");
		return asset;
	},
	"robots-rules": (asset) => {
		const agents = [...asset.payload.allow, ...asset.payload.disallow].map((agent) => agent.trim());
		if (!agents.length || agents.length > MAX_ROBOTS_AGENTS) throw new AssetValidationError("bad-agent");
		const bad = agents.find((agent) => !AGENT.test(agent));
		if (bad !== undefined) throw new AssetValidationError("bad-agent", bad);
		const allow = asset.payload.allow.map((agent) => agent.trim());
		const disallow = asset.payload.disallow.map((agent) => agent.trim());
		return { kind: "robots-rules", payload: { allow, disallow } };
	},
	redirect: (asset, domain) => {
		const { from, to } = checkRedirect(asset.payload.from, asset.payload.to, domain);
		return { kind: "redirect", payload: { ...asset.payload, from, to } };
	},
	file: (asset) => {
		if (!SAFE_FILENAME.test(asset.payload.filename)) throw new AssetValidationError("bad-file", asset.payload.filename);
		if (Buffer.byteLength(asset.payload.content) > MAX_FILE_BYTES) throw new AssetValidationError("too-large", "file");
		return asset;
	},
	"product-feed": (asset) => asset,
};

function isKind(kind: string): kind is KitAssetKind {
	return Object.hasOwn(kitPayloads, kind);
}

/**
 * The asset's payload, checked against the kit's contract and our own limits.
 * `domain` is the brand's verified domain: every URL in the payload must be on it.
 */
export function validateAsset(kind: string, payload: unknown, domain: string): ValidAsset {
	if (!isKind(kind)) throw new AssetValidationError("unknown-kind", kind);
	if (Buffer.byteLength(JSON.stringify(payload ?? null)) > MAX_PAYLOAD_BYTES) {
		throw new AssetValidationError("too-large", "payload");
	}
	const parsed = kitPayloads[kind].safeParse(payload);
	if (!parsed.success) {
		throw new AssetValidationError("invalid", parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
	}
	// The schema for `kind` produced this payload, so the pair is that kind's asset; the Record keeps each checker on its own kind.
	const check = checkers[kind] as Checker<KitAssetKind>;
	return check({ kind, payload: parsed.data } as ValidAsset, domain);
}

/** Changes visitors read as content: saved as drafts unless publishing was explicitly allowed and asked for. */
export function isContentChange(asset: ValidAsset): boolean {
	if (asset.kind === "page" || asset.kind === "faq") return true;
	return asset.kind === "page-update" && Boolean(asset.payload.appendMarkdown?.trim());
}

const URL_OF: Partial<{ readonly [K in KitAssetKind]: (asset: AssetOf<K>) => string | null }> = {
	jsonld: (asset) => (asset.payload.scope === "page" ? (asset.payload.url ?? null) : null),
	faq: (asset) => asset.payload.url ?? null,
	"page-update": (asset) => asset.payload.url,
	meta: (asset) => asset.payload.url,
};

/** The page an asset is about, or null for a site-wide asset. */
export function assetUrl(asset: ValidAsset): string | null {
	// Same correlation as the checkers: each entry reads only its own kind.
	const read = URL_OF[asset.kind] as ((asset: ValidAsset) => string | null) | undefined;
	return read ? read(asset) : null;
}
