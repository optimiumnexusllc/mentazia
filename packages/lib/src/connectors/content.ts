/**
 * The HTML, Markdown and JSON-LD the connectors write, built from a validated
 * kit asset. Blocks added to an existing page are wrapped in markers carrying
 * the asset id, so an undo removes exactly them and keeps later edits.
 */

import type { ValidAsset } from "../apply/validate";
import { escapeHtml, type FaqEntry, faqJsonLd, markdownToHtml } from "../content/markdown";

type AssetOf<K extends ValidAsset["kind"]> = Extract<ValidAsset, { kind: K }>;

// Characters that become text again when a template re-serializes JSON without escaping them.
// Matches "<", ">", U+2028, U+2029; leaves "Café & Co" alone.
// https://regex101.com/?flavor=javascript&regex=%5B%3C%3E%5Cu2028%5Cu2029%5D&flags=g&testString=%3C%2Fscript%3E%20Caf%C3%A9%20%26%20Co
const SCRIPT_BREAKING = /[<>\u2028\u2029]/g;
const REPLACEMENTS: Readonly<Record<string, string>> = { "<": "‹", ">": "›", "\u2028": " ", "\u2029": " " };
// Anything but lowercase letters, digits and hyphens, for a slug. Matches " ", "é", "/"; leaves "faq-2027".
// https://regex101.com/?flavor=javascript&regex=%5B%5Ea-z0-9-%5D%2B&flags=g&testString=Questions%20fr%C3%A9quentes%2F2027
const NOT_SLUG = /[^a-z0-9-]+/g;
// Runs of hyphens and hyphens at the ends. Matches "--", "-" at start or end.
// https://regex101.com/?flavor=javascript&regex=-%7B2%2C%7D%7C%5E-%7C-%24&flags=g&testString=-faq--2027-
const EXTRA_HYPHENS = /-{2,}|^-|-$/g;
// Combining accents left once a string is NFD-normalized: "é" → "e" + U+0301.
const ACCENTS = /\p{M}/gu;
const MAX_SLUG = 80;
// Slashes ending a path. Matches the "/" of "/pages/faq/" and "//" of "/a//"; leaves "/pages/faq".
// https://regex101.com/?flavor=javascript&regex=%5C%2F%2B%24&flags=gm&testString=%2Fpages%2Ffaq%2F%0A%2Fpages%2Ffaq
const TRAILING_SLASHES = /\/+$/;

/** A copy of the JSON-LD whose texts cannot end a script block, whatever prints it. */
export function scriptSafe(value: unknown): unknown {
	if (typeof value === "string") return value.replace(SCRIPT_BREAKING, (char) => REPLACEMENTS[char] ?? " ");
	if (Array.isArray(value)) return value.map(scriptSafe);
	if (value && typeof value === "object") {
		return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scriptSafe(item)]));
	}
	return value;
}

export function jsonLdTag(json: Record<string, unknown>): string {
	return `<script type="application/ld+json">${JSON.stringify(scriptSafe(json))}</script>`;
}

export function slugify(text: string): string {
	return (
		text
			.normalize("NFD")
			.replace(ACCENTS, "")
			.toLowerCase()
			.replace(NOT_SLUG, "-")
			.replace(EXTRA_HYPHENS, "")
			.slice(0, MAX_SLUG) || "page"
	);
}

export function faqHtml(items: readonly FaqEntry[], heading?: string): string {
	const title = heading?.trim() ? `<h2>${escapeHtml(heading.trim())}</h2>\n` : "";
	const entries = items.map((item) => `<h3>${escapeHtml(item.question)}</h3>\n${markdownToHtml(item.answer)}`);
	return `<section class="mentazia-faq">\n${title}${entries.join("\n")}\n</section>`;
}

function startMarker(assetId: string): string {
	return `<!-- mentazia:${assetId} -->`;
}

function endMarker(assetId: string): string {
	return `<!-- /mentazia:${assetId} -->`;
}

export function markedBlock(assetId: string, html: string): string {
	return `${startMarker(assetId)}\n${html}\n${endMarker(assetId)}`;
}

/** Appends the asset's block, replacing an earlier copy of it. */
export function withBlock(body: string, assetId: string, html: string): string {
	const base = withoutBlock(body, assetId).text;
	return base.trim() ? `${base.trimEnd()}\n${markedBlock(assetId, html)}` : markedBlock(assetId, html);
}

/** The text without the asset's block; `found` is false when someone removed it already. */
export function withoutBlock(body: string, assetId: string): { text: string; found: boolean } {
	const start = body.indexOf(startMarker(assetId));
	const end = body.indexOf(endMarker(assetId));
	if (start === -1 || end < start) return { text: body, found: false };
	const before = body.slice(0, start).trimEnd();
	const after = body.slice(end + endMarker(assetId).length).trimStart();
	return { text: [before, after].filter(Boolean).join("\n"), found: true };
}

/** The new page's HTML: its Markdown, nothing else (its JSON-LD goes where the platform keeps it). */
export function pageHtml(asset: AssetOf<"page">): string {
	return markdownToHtml(asset.payload.markdown);
}

export function pageJsonLd(asset: AssetOf<"page">): Record<string, unknown>[] {
	return asset.payload.jsonld ?? [];
}

export function faqSchema(asset: AssetOf<"faq">): Record<string, unknown> {
	return faqJsonLd(asset.payload.items) ?? {};
}

export function faqTitle(asset: AssetOf<"faq">): string {
	return asset.payload.heading?.trim() || "FAQ";
}

/** The JSON-LD an asset carries, for the kinds that are only that. */
export function assetJsonLd(asset: ValidAsset): Record<string, unknown> | null {
	if (asset.kind === "jsonld" || asset.kind === "local-business") return asset.payload.json;
	return null;
}

/** The asset's page path ("/products/shoe") from its URL, without query or trailing slash. */
export function pathOf(url: string): string {
	const path = new URL(url).pathname.replace(TRAILING_SLASHES, "");
	return path || "/";
}
