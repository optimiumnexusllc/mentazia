/**
 * The hosted channel, for sites that are not on WordPress: Mentazia serves a
 * brand's llms.txt, JSON-LD and files at a stable address
 * (APP_URL/api/hosted/<token>/<path>). JSON-LD reaches the page through a
 * one-line script, which Google runs but most AI crawlers do not, so pasting
 * the static block stays the first advice.
 */

import { randomBytes } from "node:crypto";
import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { and, eq, like } from "drizzle-orm";
import { db } from "../db/db";
import { type BrandHostedFile, brandHostedFiles, brandHostedSites } from "../db/schema-apply";
import { ApplyError } from "./errors";
import { HOSTED_FILE_TYPES, type ValidAsset } from "./validate";

export interface HostedServe {
	readonly contentType: string;
	readonly body: string;
}

export interface HostedWrite {
	readonly path: string;
	readonly contentType: string;
	readonly body: string;
}

const TOKEN_BYTES = 18;
const JSONLD_PREFIX = "jsonld/";
const FILES_PREFIX = "files/";
export const LLMS_PATH = "llms.txt";
export const SCHEMA_SCRIPT = "schema.js";
const JSONLD_TYPE = "application/ld+json; charset=utf-8";
const SCRIPT_TYPE = "text/javascript; charset=utf-8";
const TEXT_TYPE = "text/plain; charset=utf-8";
// Trailing slashes of APP_URL: "https://app.test//" → "https://app.test"; "https://app.test" is unchanged.
// https://regex101.com/?flavor=javascript&regex=%5C%2F%2B%24&flags=gm&testString=https%3A%2F%2Fapp.test%2F%2F%0Ahttps%3A%2F%2Fapp.test
const TRAILING_SLASHES = /\/+$/;
// Characters that would end or confuse an inline JSON literal in a script: "<", U+2028, U+2029. Matches "</script>"; leaves "abc" alone.
// https://regex101.com/?flavor=javascript&regex=%5B%3C%5Cu2028%5Cu2029%5D&flags=g&testString=%3C%2Fscript%3E%0Aabc
const SCRIPT_UNSAFE = /[<\u2028\u2029]/g;
const HEX_RADIX = 16;
const UNICODE_ESCAPE_WIDTH = 4;

export function appUrl(): string {
	return (process.env.APP_URL || DEFAULT_APP_URL).replace(TRAILING_SLASHES, "");
}

export function hostedUrl(token: string, path: string): string {
	return `${appUrl()}/api/hosted/${encodeURIComponent(token)}/${path}`;
}

export async function hostedToken(brandId: string): Promise<string> {
	await db
		.insert(brandHostedSites)
		.values({ brandId, token: randomBytes(TOKEN_BYTES).toString("base64url") })
		.onConflictDoNothing({ target: brandHostedSites.brandId });
	const [row] = await db
		.select({ token: brandHostedSites.token })
		.from(brandHostedSites)
		.where(eq(brandHostedSites.brandId, brandId));
	if (!row) throw new ApplyError("not-found");
	return row.token;
}

/** The one line a site adds to its <head> so the hosted JSON-LD reaches its pages. */
export function schemaSnippet(token: string): string {
	return `<script src="${hostedUrl(token, SCHEMA_SCRIPT)}" async></script>`;
}

function pathOnly(url: string | undefined | null): string | null {
	if (!url) return null;
	const path = new URL(url).pathname.replace(TRAILING_SLASHES, "");
	return path || "/";
}

type HostedBuilder<K extends ValidAsset["kind"]> = (
	asset: Extract<ValidAsset, { kind: K }>,
	assetId: string,
) => HostedWrite;

function jsonLdFile(assetId: string, url: string | null, json: Record<string, unknown>): HostedWrite {
	return {
		path: `${JSONLD_PREFIX}${assetId}.json`,
		contentType: JSONLD_TYPE,
		body: JSON.stringify({ path: url, json }),
	};
}

const HOSTED: { readonly [K in ValidAsset["kind"]]?: HostedBuilder<K> } = {
	"llms-txt": (asset) => ({ path: LLMS_PATH, contentType: TEXT_TYPE, body: asset.payload.content }),
	jsonld: (asset, id) =>
		jsonLdFile(id, asset.payload.scope === "page" ? pathOnly(asset.payload.url) : null, asset.payload.json),
	"local-business": (asset, id) => jsonLdFile(id, "/", asset.payload.json),
	faq: (asset, id) =>
		jsonLdFile(id, pathOnly(asset.payload.url), {
			"@context": "https://schema.org",
			"@type": "FAQPage",
			mainEntity: asset.payload.items.map((item) => ({
				"@type": "Question",
				name: item.question,
				acceptedAnswer: { "@type": "Answer", text: item.answer },
			})),
		}),
	file: (asset) => ({
		path: `${FILES_PREFIX}${asset.payload.filename}`,
		contentType: `${asset.payload.mimeType}; charset=utf-8`,
		body: asset.payload.content,
	}),
};

/** Files of other types (HTML among them) are never served from Mentazia's domain. */
export function hostedSupports(asset: ValidAsset): boolean {
	if (!HOSTED[asset.kind]) return false;
	return asset.kind !== "file" || HOSTED_FILE_TYPES.has(asset.payload.mimeType);
}

export function hostedWrite(asset: ValidAsset, assetId: string): HostedWrite {
	// Each builder reads only its own kind's payload; the Record keeps them paired.
	const build = HOSTED[asset.kind] as HostedBuilder<ValidAsset["kind"]> | undefined;
	if (!build || !hostedSupports(asset)) throw new ApplyError("unsupported");
	return build(asset, assetId);
}

export async function hostedFile(brandId: string, path: string): Promise<BrandHostedFile | null> {
	const [row] = await db
		.select()
		.from(brandHostedFiles)
		.where(and(eq(brandHostedFiles.brandId, brandId), eq(brandHostedFiles.path, path)))
		.limit(1);
	return row ?? null;
}

export async function putHostedFile(brandId: string, assetId: string | null, file: HostedWrite): Promise<void> {
	const values = { contentType: file.contentType, body: file.body, assetId };
	await db
		.insert(brandHostedFiles)
		.values({ brandId, path: file.path, ...values })
		.onConflictDoUpdate({ target: [brandHostedFiles.brandId, brandHostedFiles.path], set: values });
}

export async function removeHostedFile(brandId: string, path: string): Promise<void> {
	await db.delete(brandHostedFiles).where(and(eq(brandHostedFiles.brandId, brandId), eq(brandHostedFiles.path, path)));
}

function scriptSafe(json: string): string {
	return json.replace(
		SCRIPT_UNSAFE,
		(char) => `\\u${char.charCodeAt(0).toString(HEX_RADIX).padStart(UNICODE_ESCAPE_WIDTH, "0")}`,
	);
}

/** The script behind the snippet: adds the blocks meant for the current page (or every page) to <head>. */
export function schemaScript(entries: readonly { path: string | null; json: unknown }[]): string {
	const data = scriptSafe(JSON.stringify(entries.map((entry) => ({ p: entry.path, j: entry.json }))));
	return [
		"(function(){",
		`var d=${data};`,
		'var p=location.pathname.replace(/\\/+$/,"")||"/";',
		"d.forEach(function(e){if(e.p!==null&&e.p!==p)return;",
		'var s=document.createElement("script");s.type="application/ld+json";s.text=JSON.stringify(e.j);document.head.appendChild(s);});',
		"})();",
	].join("");
}

function parseEntry(body: string): { path: string | null; json: unknown } | null {
	try {
		const value: unknown = JSON.parse(body);
		if (!value || typeof value !== "object" || !("json" in value)) return null;
		const path = "path" in value && typeof value.path === "string" ? value.path : null;
		return { path, json: value.json };
	} catch {
		return null;
	}
}

/** What the public route answers for a token and a path, or null. Never anything of another brand. */
export async function serveHosted(token: string, path: string): Promise<HostedServe | null> {
	const [site] = await db
		.select({ brandId: brandHostedSites.brandId })
		.from(brandHostedSites)
		.where(eq(brandHostedSites.token, token))
		.limit(1);
	if (!site) return null;
	if (path === SCHEMA_SCRIPT) {
		const rows = await db
			.select({ body: brandHostedFiles.body })
			.from(brandHostedFiles)
			.where(and(eq(brandHostedFiles.brandId, site.brandId), like(brandHostedFiles.path, `${JSONLD_PREFIX}%`)))
			.orderBy(brandHostedFiles.path);
		const entries = rows.map((row) => parseEntry(row.body)).filter((entry) => entry !== null);
		return { contentType: SCRIPT_TYPE, body: schemaScript(entries) };
	}
	const file = await hostedFile(site.brandId, path);
	return file ? { contentType: file.contentType, body: file.body } : null;
}
