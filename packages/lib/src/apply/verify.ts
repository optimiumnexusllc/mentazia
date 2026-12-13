/**
 * After an apply: reads the public page the way a crawler does (no login, no
 * JavaScript) and says whether the change is really there.
 */

import { tl } from "@workspace/i18n";
import { faqJsonLd, plainText } from "../content/markdown";
import { metaContent } from "../site-audit/audit";
import { decodeEntities } from "../site-audit/html";
import { isAllowed, parseRobots } from "../site-audit/robots";
import { type FetchedPage, safeFetch } from "../site-audit/safe-fetch";
import { LLMS_PATH, SCHEMA_SCRIPT } from "./hosted";
import { jsonLdTypes, type ValidAsset } from "./validate";

export type VerificationStatus = "ok" | "partial" | "missing" | "unreachable" | "skipped";

export interface VerificationCheck {
	readonly label: string;
	readonly ok: boolean;
}

export interface Verification {
	readonly status: VerificationStatus;
	readonly url: string | null;
	readonly checks: readonly VerificationCheck[];
	readonly note: string | null;
	readonly checkedAt: string;
}

export interface VerifyContext {
	/** The site's origin, e.g. https://www.example.com */
	readonly origin: string;
	/** wordpress, hosted, manual, or a registered driver's id. */
	readonly channel: string;
	readonly mode: "draft" | "publish" | null;
	/** What the extension answered when applying (link of a new page, feed address…). */
	readonly answer: Readonly<Record<string, unknown>> | null;
	readonly hostedToken: string | null;
}

export interface VerifyDeps {
	readonly fetchPage?: (url: URL) => Promise<Pick<FetchedPage, "url" | "status" | "body"> | null>;
	readonly now?: () => Date;
}

type Probe = { url: string; checks: VerificationCheck[]; note?: string } | { skipped: string };

const HTTP_OK = 200;
const HTTP_REDIRECT_MIN = 300;
const SNIPPET_PREFIX = 40;
// Every JSON-LD script block, its body captured. Matches '<script type="application/ld+json">{…}</script>' → "{…}"; rejects '<script src="a.js"></script>'.
// https://regex101.com/?flavor=javascript&regex=%3Cscript%5B%5E%3E%5D*type%5Cs*%3D%5Cs*%5B%22%27%5Dapplication%5C%2Fld%5C%2Bjson%5B%22%27%5D%5B%5E%3E%5D*%3E(%5B%5Cs%5CS%5D*%3F)%3C%5C%2Fscript%3E&flags=gi&testString=%3Cscript%20type%3D%22application%2Fld%2Bjson%22%3E%7B%7D%3C%2Fscript%3E%0A%3Cscript%20src%3D%22a.js%22%3E%3C%2Fscript%3E
const JSONLD_BLOCK = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
// The document title, captured. Matches "<title>Acme</title>" → "Acme"; rejects "<h1>Acme</h1>".
// https://regex101.com/?flavor=javascript&regex=%3Ctitle%5B%5E%3E%5D*%3E(%5B%5Cs%5CS%5D*%3F)%3C%5C%2Ftitle%3E&flags=i&testString=%3Ctitle%3EAcme%3C%2Ftitle%3E%0A%3Ch1%3EAcme%3C%2Fh1%3E
const TITLE = /<title[^>]*>([\s\S]*?)<\/title>/i;
// Scripts, styles and tags, removed to keep the visible text: "<p>Hi<script>x</script></p>" → " Hi  ".
// https://regex101.com/?flavor=javascript&regex=%3C(script%7Cstyle)%5B%5Cs%5CS%5D*%3F%3C%5C%2F%5C1%3E%7C%3C%5B%5E%3E%5D%2B%3E&flags=gi&testString=%3Cp%3EHi%3Cscript%3Ex%3C%2Fscript%3E%3C%2Fp%3E
const MARKUP = /<(script|style)[\s\S]*?<\/\1>|<[^>]+>/gi;
// Runs of whitespace, collapsed to one space: "a \n\t b" → "a b".
// https://regex101.com/?flavor=javascript&regex=%5Cs%2B&flags=g&testString=a%20%0A%09%20b
const SPACES = /\s+/g;

function normalize(text: string): string {
	return decodeEntities(text).replace(SPACES, " ").trim().toLowerCase();
}

export function visibleText(html: string): string {
	return normalize(html.replace(MARKUP, " "));
}

function nodes(value: unknown): Record<string, unknown>[] {
	if (Array.isArray(value)) return value.flatMap(nodes);
	if (!value || typeof value !== "object") return [];
	const record = value as Record<string, unknown>;
	return [record, ...nodes(record["@graph"])];
}

/** Every JSON-LD node on the page, @graph members included; broken blocks are ignored. */
export function pageJsonLd(html: string): Record<string, unknown>[] {
	return [...html.matchAll(JSONLD_BLOCK)].flatMap((match) => {
		try {
			return nodes(JSON.parse(match[1] ?? ""));
		} catch {
			return [];
		}
	});
}

function nodeTypes(node: Record<string, unknown>): string[] {
	const type = node["@type"];
	return (Array.isArray(type) ? type : [type]).filter((item): item is string => typeof item === "string");
}

/** The page has a node of each expected type, with the same name when the expected one has one. */
export function hasJsonLd(html: string, expected: Record<string, unknown>, matchName = true): boolean {
	const found = pageJsonLd(html);
	const wanted = nodes(expected).filter((node) => nodeTypes(node).length);
	return wanted.every((want) => {
		const types = nodeTypes(want);
		return found.some(
			(node) =>
				nodeTypes(node).some((type) => types.includes(type)) &&
				(!matchName || typeof want.name !== "string" || normalize(String(node.name ?? "")) === normalize(want.name)),
		);
	});
}

function pageTitle(html: string): string {
	return normalize(html.match(TITLE)?.[1] ?? "");
}

function check(label: string, ok: boolean): VerificationCheck {
	return { label, ok };
}

function pageOf(ctx: VerifyContext, url: string | null | undefined): string {
	return url ?? `${ctx.origin}/`;
}

const DRAFT_NOTE = (): string =>
	tl(
		"Enregistré en brouillon : seuls les éditeurs connectés le voient, rien à vérifier côté public.",
		"Saved as a draft: only signed-in editors see it, nothing to check publicly.",
	);

function jsonLdProbe(ctx: VerifyContext, url: string | null, json: Record<string, unknown>): Probe {
	const page = pageOf(ctx, url);
	if (ctx.channel === "hosted") {
		return {
			url: page,
			checks: [],
			note: tl(
				"Données ajoutées par JavaScript : Google les lit, la plupart des robots des IA non. Collez le bloc statique pour être lu partout.",
				"Data added by JavaScript: Google reads it, most AI crawlers do not. Paste the static block to be read everywhere.",
			),
		};
	}
	return { url: page, checks: [check(`JSON-LD ${jsonLdTypes(json).join(", ")}`, false)] };
}

type ProbeBuilder<K extends ValidAsset["kind"]> = (
	asset: Extract<ValidAsset, { kind: K }>,
	ctx: VerifyContext,
) => Probe;

const titleLabel = (): string => tl("Titre", "Title");
const descriptionLabel = (): string => tl("Description", "Description");

const PROBES: { readonly [K in ValidAsset["kind"]]: ProbeBuilder<K> } = {
	jsonld: (asset, ctx) =>
		jsonLdProbe(ctx, asset.payload.scope === "page" ? (asset.payload.url ?? null) : null, asset.payload.json),
	"local-business": (asset, ctx) => jsonLdProbe(ctx, null, asset.payload.json),
	faq: (asset, ctx) => {
		if (ctx.mode === "draft") return { skipped: DRAFT_NOTE() };
		if (ctx.channel === "hosted")
			return jsonLdProbe(ctx, asset.payload.url ?? null, faqJsonLd(asset.payload.items) ?? {});
		return {
			url: pageOf(ctx, asset.payload.url),
			checks: [
				...asset.payload.items.map((item) => check(item.question, false)),
				...(ctx.answer?.jsonld_skipped ? [] : [check("JSON-LD FAQPage", false)]),
			],
		};
	},
	page: (asset, ctx) => {
		const link = typeof ctx.answer?.link === "string" ? ctx.answer.link : null;
		if (ctx.mode !== "publish" || !link) return { skipped: DRAFT_NOTE() };
		return { url: link, checks: [check(asset.payload.title, false)] };
	},
	"page-update": (asset, ctx) => ({
		url: asset.payload.url,
		checks: [
			...(asset.payload.title ? [check(titleLabel(), false)] : []),
			...(asset.payload.metaDescription ? [check(descriptionLabel(), false)] : []),
			...(asset.payload.appendMarkdown && ctx.mode === "publish"
				? [check(tl("Section ajoutée", "Added section"), false)]
				: []),
		],
	}),
	meta: (asset) => ({
		url: asset.payload.url,
		checks: [
			...(asset.payload.title ? [check(titleLabel(), false)] : []),
			...(asset.payload.description ? [check(descriptionLabel(), false)] : []),
		],
	}),
	"llms-txt": (_asset, ctx) => ({ url: `${ctx.origin}/${LLMS_PATH}`, checks: [check("llms.txt", false)] }),
	"robots-rules": (asset, ctx) => ({
		url: `${ctx.origin}/robots.txt`,
		checks: [...asset.payload.allow, ...asset.payload.disallow].map((agent) => check(agent, false)),
	}),
	redirect: (asset, ctx) => ({ url: `${ctx.origin}${asset.payload.from}`, checks: [check(asset.payload.to, false)] }),
	"product-feed": (_asset, ctx) => {
		const feed = typeof ctx.answer?.feed_url === "string" ? ctx.answer.feed_url : null;
		return feed ? { url: feed, checks: [check(tl("Flux produits", "Product feed"), false)] } : { skipped: "" };
	},
	file: () => ({ skipped: "" }),
};

type Judge<K extends ValidAsset["kind"]> = (
	asset: Extract<ValidAsset, { kind: K }>,
	page: Pick<FetchedPage, "url" | "status" | "body">,
	ctx: VerifyContext,
) => boolean[];

function sameText(a: string, b: string): boolean {
	return normalize(a) === normalize(b);
}

function judgeMeta(page: Pick<FetchedPage, "body">, title?: string, description?: string): boolean[] {
	return [
		...(title ? [pageTitle(page.body).includes(normalize(title))] : []),
		...(description ? [sameText(metaContent(page.body, "name", "description") ?? "", description)] : []),
	];
}

/** Merged into Yoast's or Rank Math's node, the SEO plugin's own values (its name) win, so only the type is checked. */
function mergedIntoSeoPlugin(ctx: VerifyContext): boolean {
	return Boolean(ctx.answer?.merged_with);
}

function hostedSnippetPresent(page: Pick<FetchedPage, "body">, ctx: VerifyContext): boolean {
	return Boolean(ctx.hostedToken) && page.body.includes(`/${ctx.hostedToken}/${SCHEMA_SCRIPT}`);
}

const JUDGES: { readonly [K in ValidAsset["kind"]]: Judge<K> } = {
	jsonld: (asset, page, ctx) => [hasJsonLd(page.body, asset.payload.json, !mergedIntoSeoPlugin(ctx))],
	"local-business": (asset, page, ctx) => [hasJsonLd(page.body, asset.payload.json, !mergedIntoSeoPlugin(ctx))],
	faq: (asset, page, ctx) => {
		const text = visibleText(page.body);
		const schema = faqJsonLd(asset.payload.items);
		return [
			...asset.payload.items.map((item) => text.includes(normalize(item.question))),
			...(ctx.answer?.jsonld_skipped || !schema ? [] : [hasJsonLd(page.body, schema)]),
		];
	},
	page: (asset, page) => [
		pageTitle(page.body).includes(normalize(asset.payload.title)) ||
			visibleText(page.body).includes(normalize(asset.payload.title)),
	],
	"page-update": (asset, page, ctx) => [
		...judgeMeta(page, asset.payload.title, asset.payload.metaDescription),
		...(asset.payload.appendMarkdown && ctx.mode === "publish"
			? [visibleText(page.body).includes(normalize(plainText(asset.payload.appendMarkdown)).slice(0, SNIPPET_PREFIX))]
			: []),
	],
	meta: (asset, page) => judgeMeta(page, asset.payload.title, asset.payload.description),
	"llms-txt": (asset, page) => [sameText(page.body, asset.payload.content)],
	"robots-rules": (asset, page) => {
		const robots = parseRobots(page.body);
		return [
			...asset.payload.allow.map((agent) => isAllowed(robots, agent, "/")),
			...asset.payload.disallow.map((agent) => !isAllowed(robots, agent, "/")),
		];
	},
	redirect: (asset, page, ctx) => [new URL(page.url).pathname === new URL(asset.payload.to, ctx.origin).pathname],
	"product-feed": (_asset, page) => [page.status === HTTP_OK && Boolean(page.body.trim())],
	file: () => [],
};

async function defaultFetch(url: URL): Promise<Pick<FetchedPage, "url" | "status" | "body"> | null> {
	return safeFetch(url, { accept: "text/html,text/plain,application/json,*/*;q=0.5" });
}

/** A query parameter that page caches treat as a new page, so the check sees the change, not a stale copy. */
function cacheBusted(url: string, now: Date): URL {
	const busted = new URL(url);
	busted.searchParams.set("mentazia_check", String(now.getTime()));
	return busted;
}

function statusOf(checks: readonly VerificationCheck[]): VerificationStatus {
	const passed = checks.filter((item) => item.ok).length;
	if (passed === checks.length) return "ok";
	return passed ? "partial" : "missing";
}

export async function verifyAsset(asset: ValidAsset, ctx: VerifyContext, deps: VerifyDeps = {}): Promise<Verification> {
	const now = (deps.now ?? (() => new Date()))();
	const checkedAt = now.toISOString();
	// Each probe and judge reads only its own kind; the Records keep them paired.
	const probe = (PROBES[asset.kind] as ProbeBuilder<ValidAsset["kind"]>)(asset as never, ctx);
	if ("skipped" in probe) return { status: "skipped", url: null, checks: [], note: probe.skipped || null, checkedAt };
	const keepsPath = asset.kind === "llms-txt" || asset.kind === "robots-rules" || asset.kind === "redirect";
	const target = keepsPath ? new URL(probe.url) : cacheBusted(probe.url, now);
	const page = await (deps.fetchPage ?? defaultFetch)(target).catch(() => null);
	if (!page || page.status >= HTTP_REDIRECT_MIN) {
		return { status: "unreachable", url: probe.url, checks: probe.checks, note: probe.note ?? null, checkedAt };
	}
	if (ctx.channel === "hosted" && !probe.checks.length) {
		const present = hostedSnippetPresent(page, ctx);
		const checks = [check(tl("Script Mentazia présent", "Mentazia script present"), present)];
		return { status: present ? "ok" : "missing", url: probe.url, checks, note: probe.note ?? null, checkedAt };
	}
	const results = (JUDGES[asset.kind] as Judge<ValidAsset["kind"]>)(asset as never, page, ctx);
	const checks = probe.checks.map((item, index) => ({ label: item.label, ok: results[index] ?? false }));
	return { status: statusOf(checks), url: probe.url, checks, note: probe.note ?? null, checkedAt };
}
