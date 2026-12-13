/**
 * What the interceptor needs to serve a brand's site, in one compact document
 * it caches: the pages with an approved AI version (and their ETag), the
 * JSON-LD blocks, titles, descriptions and FAQ sections to add, redirects,
 * robots.txt rules and whether llms.txt is managed. Every kit element is
 * validated again here (contract, domain, anti-XSS JSON-LD check), so nothing
 * unchecked reaches a page. Pure: the database reads are in service.ts.
 */

import { createHash } from "node:crypto";
import { AssetValidationError, type ValidAsset, validateAsset } from "../apply/validate";
import { escapeHtml, faqJsonLd } from "../content/markdown";
import type { KitAssetKind } from "../db/schema-kit";
import { markdownAgentTokens } from "./agents";
import { normalizePath, pathOfUrl } from "./paths";

export const MANIFEST_VERSION = 1;
/** How long the interceptor may keep the manifest before asking again. */
export const MANIFEST_TTL_SECONDS = 60;
/** Site-wide entries of `ld`. */
export const ALL_PAGES = "*";

export interface EdgeManifest {
	readonly v: number;
	readonly enabled: boolean;
	readonly etag: string;
	readonly ttl: number;
	/** The verified domain: the interceptor acts only on this host and its subdomains. */
	readonly domain: string | null;
	/** Path → ETag of its approved Markdown. */
	readonly md: Readonly<Record<string, string>>;
	/** Path (or "*") → JSON-LD objects to add in <head>. */
	readonly ld: Readonly<Record<string, readonly Record<string, unknown>[]>>;
	readonly title: Readonly<Record<string, string>>;
	readonly desc: Readonly<Record<string, string>>;
	/** Path → ready, escaped HTML (a visible FAQ and its FAQPage JSON-LD) added at the end of <main>. */
	readonly body: Readonly<Record<string, string>>;
	/** From path → [to path, status]. */
	readonly redirects: Readonly<Record<string, readonly [string, number]>>;
	/** ETag of the managed llms.txt, or null when the site keeps its own. */
	readonly llms: string | null;
	/** [crawler, "allow" | "disallow"], added to robots.txt for crawlers it does not name. */
	readonly robots: readonly (readonly [string, "allow" | "disallow"])[];
	/** User-agent substrings that get the Markdown: lets a catalog update reach installed interceptors. */
	readonly agents: readonly string[];
}

export interface ManifestAsset {
	readonly id: string;
	readonly kind: KitAssetKind | string;
	readonly payload: unknown;
}

export interface ManifestInput {
	readonly enabled: boolean;
	readonly markdownEnabled: boolean;
	readonly domain: string | null;
	readonly pages: readonly { readonly path: string; readonly contentHash: string }[];
	readonly assets: readonly ManifestAsset[];
}

interface Draft {
	md: Record<string, string>;
	ld: Record<string, Record<string, unknown>[]>;
	title: Record<string, string>;
	desc: Record<string, string>;
	body: Record<string, string>;
	redirects: Record<string, readonly [string, number]>;
	llms: string | null;
	robots: (readonly [string, "allow" | "disallow"])[];
}

const ETAG_CHARS = 24;
const DEFAULT_FAQ_HEADING = "FAQ";
// Characters that could end a script element or a JS string, written as \u escapes in inline JSON.
// Matches "</script>", U+2028; leaves "Café & Co" alone.
// https://regex101.com/?flavor=javascript&regex=%5B%3C%3E%5Cu2028%5Cu2029%5D&flags=g&testString=%3C%2Fscript%3E%0ACaf%C3%A9%20%26%20Co
const SCRIPT_UNSAFE = /[<>\u2028\u2029]/g;
// Two or more line breaks: where one paragraph of an answer ends. Matches "a\n\nb"; leaves "a\nb" alone.
// https://regex101.com/?flavor=javascript&regex=%5Cn%7B2%2C%7D&flags=g&testString=a%0A%0Ab%0Aa%0Ab
const PARAGRAPH_BREAK = /\n{2,}/;
const HEX = 16;
const ESCAPE_WIDTH = 4;

export function shortHash(text: string): string {
	return createHash("sha256").update(text).digest("hex").slice(0, ETAG_CHARS);
}

/** A JSON-LD block as an inline script that no text inside can break out of. */
export function jsonLdTag(json: Record<string, unknown>): string {
	const body = JSON.stringify(json).replace(
		SCRIPT_UNSAFE,
		(char) => `\\u${char.charCodeAt(0).toString(HEX).padStart(ESCAPE_WIDTH, "0")}`,
	);
	return `<script type="application/ld+json" data-mentazia="ld">${body}</script>`;
}

function paragraphs(text: string): string {
	return text
		.split(PARAGRAPH_BREAK)
		.map((part) => part.trim())
		.filter(Boolean)
		.map((part) => `<p>${escapeHtml(part).replaceAll("\n", "<br>")}</p>`)
		.join("");
}

/** The FAQ people see on the page, and its FAQPage markup, together: never one without the other. */
export function faqSection(
	heading: string | undefined,
	items: readonly { question: string; answer: string }[],
): string {
	const title = escapeHtml(heading?.trim() || DEFAULT_FAQ_HEADING);
	const entries = items
		.map((item) => `<dt>${escapeHtml(item.question.trim())}</dt><dd>${paragraphs(item.answer)}</dd>`)
		.join("");
	const schema = faqJsonLd(items);
	return [
		'<section data-mentazia="faq" aria-labelledby="mentazia-faq">',
		`<h2 id="mentazia-faq">${title}</h2>`,
		`<dl>${entries}</dl>`,
		schema ? jsonLdTag(schema) : "",
		"</section>",
	].join("");
}

function pageKey(url: string | undefined | null): string {
	return url ? pathOfUrl(url) : "/";
}

function addLd(draft: Draft, path: string, json: Record<string, unknown>): void {
	draft.ld[path] = [...(draft.ld[path] ?? []), json];
}

function setMeta(draft: Draft, url: string, title?: string, description?: string): void {
	const path = pathOfUrl(url);
	if (title?.trim()) draft.title[path] = title.trim();
	if (description?.trim()) draft.desc[path] = description.trim();
}

type Placer<K extends ValidAsset["kind"]> = (draft: Draft, asset: Extract<ValidAsset, { kind: K }>, id: string) => void;

const PLACERS: { readonly [K in ValidAsset["kind"]]?: Placer<K> } = {
	jsonld: (draft, asset) =>
		addLd(draft, asset.payload.scope === "page" ? pageKey(asset.payload.url) : ALL_PAGES, asset.payload.json),
	"local-business": (draft, asset) => addLd(draft, "/", asset.payload.json),
	faq: (draft, asset) => {
		draft.body[pageKey(asset.payload.url)] = faqSection(asset.payload.heading, asset.payload.items);
	},
	meta: (draft, asset) => setMeta(draft, asset.payload.url, asset.payload.title, asset.payload.description),
	"page-update": (draft, asset) =>
		setMeta(draft, asset.payload.url, asset.payload.title, asset.payload.metaDescription),
	"llms-txt": (draft, asset, id) => {
		draft.llms = shortHash(`${id}\n${asset.payload.content}`);
	},
	"robots-rules": (draft, asset) => {
		draft.robots.push(
			...asset.payload.allow.map((agent) => [agent, "allow"] as const),
			...asset.payload.disallow.map((agent) => [agent, "disallow"] as const),
		);
	},
	redirect: (draft, asset) => {
		draft.redirects[normalizePath(asset.payload.from)] = [asset.payload.to, asset.payload.status];
	},
};

/** What the edge channel can apply: the kinds it can place, and a page update only when it changes no text. */
export function edgeSupports(asset: ValidAsset): boolean {
	if (!PLACERS[asset.kind]) return false;
	return asset.kind !== "page-update" || !asset.payload.appendMarkdown?.trim();
}

function place(draft: Draft, asset: ManifestAsset, domain: string): void {
	let valid: ValidAsset;
	try {
		valid = validateAsset(String(asset.kind), asset.payload, domain);
	} catch (error) {
		if (error instanceof AssetValidationError) return;
		throw error;
	}
	if (!edgeSupports(valid)) return;
	// Each placer reads only its own kind; the Record keeps them paired.
	(PLACERS[valid.kind] as Placer<ValidAsset["kind"]>)(draft, valid as never, asset.id);
}

const EMPTY: Omit<EdgeManifest, "etag" | "enabled" | "domain"> = {
	v: MANIFEST_VERSION,
	ttl: MANIFEST_TTL_SECONDS,
	md: {},
	ld: {},
	title: {},
	desc: {},
	body: {},
	redirects: {},
	llms: null,
	robots: [],
	agents: [],
};

function sealed(manifest: Omit<EdgeManifest, "etag">): EdgeManifest {
	return { ...manifest, etag: shortHash(JSON.stringify(manifest)) };
}

export function buildManifest(input: ManifestInput): EdgeManifest {
	if (!input.enabled || !input.domain) {
		return sealed({ ...EMPTY, enabled: false, domain: input.domain });
	}
	const draft: Draft = { md: {}, ld: {}, title: {}, desc: {}, body: {}, redirects: {}, llms: null, robots: [] };
	if (input.markdownEnabled) {
		input.pages.forEach((page) => {
			draft.md[normalizePath(page.path)] = page.contentHash.slice(0, ETAG_CHARS);
		});
	}
	const domain = input.domain;
	input.assets.forEach((asset) => {
		place(draft, asset, domain);
	});
	return sealed({ ...EMPTY, ...draft, enabled: true, domain, agents: markdownAgentTokens() });
}
