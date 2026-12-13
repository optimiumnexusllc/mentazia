/**
 * "Agent Readiness Score": whether an AI agent (ChatGPT agent, Comet, Gemini's Google-Agent)
 * can find the brand's offers, read prices and conditions without running JavaScript, and
 * fill its forms; whether a CAPTCHA or bot challenge stops it; and whether the site announces
 * the machine-readable entry points agents look for (product feed, MCP, llms.txt, UCP).
 */

import { visibleWordCount } from "../site-audit/audit";
import { isAllowed, parseRobots, type Robots } from "../site-audit/robots";
import { type FetchedPage, normalizeAuditUrl, safeFetch } from "../site-audit/safe-fetch";
import type { Fetcher } from "./feed-sources";
import {
	type CaptchaKind,
	captchaMarkers,
	type FormInfo,
	isBlockingCaptcha,
	type KeyPageKind,
	keyPages,
	type PageLink,
	pageForms,
	pageLinks,
} from "./html-scan";
import { extractJsonLdProducts, type JsonLdProduct } from "./jsonld";

export type ReadinessStatus = "pass" | "warn" | "fail" | "skip";

export type ReadinessCheckId =
	| "product-feed"
	| "product-data"
	| "policies-readable"
	| "forms-accessible"
	| "captcha"
	| "agent-robots"
	| "llms-txt"
	| "agent-endpoints"
	| "web-bot-auth"
	| "ucp-profile";

export interface ReadinessCheck {
	id: ReadinessCheckId;
	status: ReadinessStatus;
	weight: number;
	details: Record<string, string | number | boolean | string[]>;
}

export type Platform = "shopify" | "woocommerce" | "other";

export interface ReadinessResult {
	url: string;
	finalUrl: string | null;
	auditedAt: string;
	score: number;
	grade: "A" | "B" | "C" | "D" | "E";
	ecommerce: boolean;
	platform: Platform;
	checks: ReadinessCheck[];
	pagesRead: string[];
}

export interface FeedSummary {
	total: number;
	valid: number;
	/** Product page URLs, the best pages to grade. */
	sampleUrls: string[];
}

export interface ReadinessInput {
	website: string;
	feed: FeedSummary | null;
	/** The brand switched on its Mentazia-hosted MCP endpoint. */
	hostedMcp: boolean;
	fetcher?: Fetcher;
}

const WEIGHTS: Record<ReadinessCheckId, number> = {
	"product-feed": 15,
	"product-data": 15,
	"policies-readable": 15,
	"forms-accessible": 10,
	captcha: 15,
	"agent-robots": 10,
	"llms-txt": 5,
	"agent-endpoints": 5,
	"web-bot-auth": 5,
	"ucp-profile": 5,
};

const FACTOR: Record<Exclude<ReadinessStatus, "skip">, number> = { pass: 1, warn: 0.5, fail: 0 };

const GRADES: Array<[number, ReadinessResult["grade"]]> = [
	[85, "A"],
	[70, "B"],
	[55, "C"],
	[40, "D"],
];

const PERCENT = 100;
const HTTP_OK = 200;
const HTTP_REDIRECT = 300;
const SNIFF_CHARS = 500;
const SMALL_FILE_BYTES = 200_000;
const MAX_LISTED = 10;
// An HTML document: matches "<html lang=fr>", which means a text file was answered with an error page.
const HTML_DOC = /<html/i;
const READABLE_WORDS = 150;
const GOOD_SHARE = 0.9;
const FAIR_SHARE = 0.5;
const GOOD_COMPLETENESS = 0.85;
const MAX_PRODUCT_PAGES = 3;
const TEXT_ACCEPT = "text/plain,text/markdown,*/*";
const JSON_ACCEPT = "application/json,*/*;q=0.5";

/** User-triggered agents, which act for one person and may not follow robots.txt, but read it as the owner's wish. */
export const AGENT_USER_AGENTS = ["ChatGPT-User", "Claude-User", "Perplexity-User", "Google-Agent"] as const;

export function scoreReadiness(checks: readonly ReadinessCheck[]): number {
	const counted = checks.filter((check) => check.status !== "skip");
	const total = counted.reduce((sum, check) => sum + check.weight, 0);
	if (total === 0) return 0;
	const earned = counted.reduce(
		(sum, check) => sum + check.weight * FACTOR[check.status as Exclude<ReadinessStatus, "skip">],
		0,
	);
	return Math.round((earned / total) * PERCENT);
}

export function readinessGrade(score: number): ReadinessResult["grade"] {
	return GRADES.find(([floor]) => score >= floor)?.[1] ?? "E";
}

function check(id: ReadinessCheckId, status: ReadinessStatus, details: ReadinessCheck["details"] = {}): ReadinessCheck {
	return { id, status, weight: WEIGHTS[id], details };
}

/** fail when the first holds, else warn when the second does, else pass. */
function statusFrom(failing: boolean, warning: boolean): ReadinessStatus {
	if (failing) return "fail";
	return warning ? "warn" : "pass";
}

function byShare(share: number, good = GOOD_SHARE): ReadinessStatus {
	if (share >= good) return "pass";
	return share >= FAIR_SHARE ? "warn" : "fail";
}

/* Detection --------------------------------------------------------------- */

// Shopify storefront markers: matches "cdn.shopify.com" or "Shopify.theme".
const SHOPIFY_MARK = /(cdn\.shopify\.com|Shopify\.theme|shopify-section)/i;
// WooCommerce markers: matches 'class="woocommerce"' or "wc-block-".
const WOO_MARK = /(woocommerce|wc-block-|\/wc\/store\/)/i;
// Cart or checkout links: matches "/cart", "/panier" or "/checkout".
const CART_PATH = /\/(cart|panier|checkout|commande|basket)(\/|$|\?)/i;

export function detectPlatform(html: string): Platform {
	if (SHOPIFY_MARK.test(html)) return "shopify";
	return WOO_MARK.test(html) ? "woocommerce" : "other";
}

export function looksLikeShop(html: string, links: readonly PageLink[], feed: FeedSummary | null): boolean {
	if ((feed?.total ?? 0) > 0) return true;
	if (detectPlatform(html) !== "other") return true;
	if (extractJsonLdProducts(html, "https://example.invalid/").length > 0) return true;
	return links.some((link) => CART_PATH.test(new URL(link.url).pathname));
}

/* Checks ------------------------------------------------------------------ */

export function feedCheck(feed: FeedSummary | null, ecommerce: boolean): ReadinessCheck {
	if (!ecommerce) return check("product-feed", "skip", { reason: "not-a-shop" });
	if (!feed || feed.total === 0) return check("product-feed", "fail", { total: 0, valid: 0 });
	return check("product-feed", byShare(feed.valid / feed.total), { total: feed.total, valid: feed.valid });
}

const PRODUCT_FIELDS: Array<[string, (product: JsonLdProduct) => boolean]> = [
	["price", (product) => product.offer?.price !== null && product.offer?.price !== undefined],
	["currency", (product) => Boolean(product.offer?.currency)],
	["availability", (product) => Boolean(product.offer?.availability)],
	["gtin", (product) => Boolean(product.gtin || product.mpn)],
	["image", (product) => product.images.length > 0],
	["brand", (product) => Boolean(product.brand)],
	["shipping", (product) => product.offer?.shippingPrice !== null && product.offer?.shippingPrice !== undefined],
	["returns", (product) => product.offer?.acceptsReturns !== null && product.offer?.acceptsReturns !== undefined],
];

/** Share of the eight fields an agent needs to quote and buy, averaged over the products found. */
export function productDataCheck(products: readonly JsonLdProduct[], ecommerce: boolean): ReadinessCheck {
	if (!ecommerce) return check("product-data", "skip", { reason: "not-a-shop" });
	if (products.length === 0) return check("product-data", "fail", { products: 0, missing: [] });
	const missing = PRODUCT_FIELDS.filter(([, has]) => products.some((product) => !has(product))).map(([name]) => name);
	const filled = products.reduce(
		(sum, product) => sum + PRODUCT_FIELDS.filter(([, has]) => has(product)).length / PRODUCT_FIELDS.length,
		0,
	);
	const completeness = filled / products.length;
	return check("product-data", byShare(completeness, GOOD_COMPLETENESS), {
		products: products.length,
		completeness: Math.round(completeness * PERCENT),
		missing,
	});
}

export interface PolicyPage {
	kind: KeyPageKind;
	url: string;
	words: number;
	status: number;
}

const SHOP_POLICIES: readonly KeyPageKind[] = ["terms", "returns", "shipping"];
const SERVICE_POLICIES: readonly KeyPageKind[] = ["terms", "pricing"];

export function policiesCheck(pages: readonly PolicyPage[], ecommerce: boolean): ReadinessCheck {
	const wanted = ecommerce ? SHOP_POLICIES : SERVICE_POLICIES;
	const readable = pages.filter((page) => page.status === HTTP_OK && page.words >= READABLE_WORDS);
	const readableKinds = wanted.filter((kind) => readable.some((page) => page.kind === kind));
	const unreadable = pages
		.filter((page) => wanted.includes(page.kind) && !readable.includes(page))
		.map((page) => page.url);
	const missing = wanted.filter((kind) => !pages.some((page) => page.kind === kind));
	return check("policies-readable", byShare(readableKinds.length / wanted.length, 1), {
		readable: readableKinds,
		missing,
		unreadable,
	});
}

export function formsCheck(forms: readonly FormInfo[]): ReadinessCheck {
	const fields = forms.flatMap((form) => form.fields);
	if (fields.length === 0) return check("forms-accessible", "skip", { forms: forms.length, fields: 0 });
	const labelled = fields.filter((field) => field.labelled).length / fields.length;
	const personal = fields.filter((field) => field.personal);
	const autocomplete =
		personal.length === 0 ? 1 : personal.filter((field) => field.autocomplete).length / personal.length;
	const unlabelled = fields.filter((field) => !field.labelled).map((field) => field.name || field.type);
	return check("forms-accessible", byShare(Math.min(labelled, autocomplete)), {
		forms: forms.length,
		fields: fields.length,
		labelled: Math.round(labelled * PERCENT),
		autocomplete: Math.round(autocomplete * PERCENT),
		unlabelled: [...new Set(unlabelled)].slice(0, MAX_LISTED),
	});
}

export function captchaCheck(found: ReadonlyArray<{ url: string; kinds: CaptchaKind[] }>): ReadinessCheck {
	const pages = found.filter((page) => page.kinds.length > 0);
	const kinds = [...new Set(pages.flatMap((page) => page.kinds))];
	const challenged = kinds.includes("challenge-page");
	const blocking = kinds.some(isBlockingCaptcha);
	const status = statusFrom(challenged, blocking);
	return check("captcha", status, { kinds, pages: pages.map((page) => page.url) });
}

export function robotsCheck(robots: Robots | null, keyPaths: readonly string[]): ReadinessCheck {
	if (!robots) return check("agent-robots", "pass", { blocked: [], blockedPaths: [] });
	const blocked = AGENT_USER_AGENTS.filter((agent) => !isAllowed(robots, agent, "/"));
	const blockedPaths = keyPaths.filter((path) => AGENT_USER_AGENTS.some((agent) => !isAllowed(robots, agent, path)));
	const status = statusFrom(blocked.length === AGENT_USER_AGENTS.length, blocked.length + blockedPaths.length > 0);
	return check("agent-robots", status, { blocked: [...blocked], blockedPaths: [...blockedPaths] });
}

// A Markdown link: matches "[Tarifs](https://ex.com/tarifs)".
const MARKDOWN_LINK = /\[[^\]]+\]\([^)]+\)/;
// A first-level title on the first line: matches "# Acme", not "## Acme".
const H1_LINE = /^﻿?#\s+\S/;

export function llmsTxtCheck(body: string | null): ReadinessCheck {
	if (body === null) return check("llms-txt", "warn", { found: false });
	const firstLine = body.split("\n").find((line) => line.trim()) ?? "";
	const wellFormed = H1_LINE.test(firstLine) && MARKDOWN_LINK.test(body);
	return check("llms-txt", wellFormed ? "pass" : "warn", { found: true, wellFormed });
}

// An MCP or NLWeb endpoint named in llms.txt: matches "/mcp", "MCP server" or "/ask".
const AGENT_ENDPOINT_MENTION = /(\bmcp\b|model context protocol|nlweb|\/ask\b)/i;

export interface EndpointSignals {
	aiCatalog: boolean;
	llmsMentionsEndpoint: boolean;
	hostedMcp: boolean;
}

export function endpointsCheck(signals: EndpointSignals): ReadinessCheck {
	const announced = signals.aiCatalog || signals.llmsMentionsEndpoint;
	return check("agent-endpoints", announced ? "pass" : "warn", { ...signals });
}

const PROTECTION_HEADERS: Array<[string, (headers: Headers) => boolean]> = [
	["Cloudflare", (headers) => headers.has("cf-ray") || headers.get("server")?.toLowerCase() === "cloudflare"],
	["Akamai", (headers) => (headers.get("server") ?? "").toLowerCase().includes("akamai") || headers.has("akamai-grn")],
	["Vercel", (headers) => headers.has("x-vercel-id")],
	["DataDome", (headers) => headers.has("x-datadome") || headers.has("x-dd-b")],
	["Imperva", (headers) => headers.has("x-iinfo") || (headers.get("x-cdn") ?? "").toLowerCase().includes("imperva")],
];

/**
 * Web Bot Auth is checked by the site's CDN or bot manager, not by the page: what can be read
 * from outside is which protection sits in front and whether it asks for signatures.
 */
export function webBotAuthCheck(home: FetchedPage | null, challenged: boolean): ReadinessCheck {
	if (!home) return check("web-bot-auth", "skip", { reason: "unreachable" });
	const protection = PROTECTION_HEADERS.filter(([, matches]) => matches(home.headers)).map(([name]) => name);
	const acceptsSignatures = home.headers.has("accept-signature");
	const status = statusFrom(challenged, protection.length > 0 && !acceptsSignatures);
	return check("web-bot-auth", status, { protection, acceptsSignatures });
}

export function ucpCheck(manifest: unknown, ecommerce: boolean): ReadinessCheck {
	if (!ecommerce) return check("ucp-profile", "skip", { reason: "not-a-shop" });
	const ucp = manifest && typeof manifest === "object" ? (manifest as Record<string, unknown>).ucp : undefined;
	const version = ucp && typeof ucp === "object" ? (ucp as Record<string, unknown>).version : undefined;
	return check("ucp-profile", typeof version === "string" ? "pass" : "warn", {
		found: Boolean(ucp),
		version: typeof version === "string" ? version : "",
	});
}

/* Orchestration ----------------------------------------------------------- */

function isTextFile(page: FetchedPage | null): page is FetchedPage {
	return Boolean(page && page.status === HTTP_OK && !HTML_DOC.test(page.body.slice(0, SNIFF_CHARS)));
}

function json(page: FetchedPage | null): unknown {
	if (!page || page.status !== HTTP_OK) return null;
	try {
		return JSON.parse(page.body);
	} catch {
		return null;
	}
}

function hasCatalogEntries(catalog: unknown): boolean {
	const entries = catalog && typeof catalog === "object" ? (catalog as Record<string, unknown>).entries : undefined;
	return Array.isArray(entries) && entries.length > 0;
}

const POLICY_KINDS: readonly KeyPageKind[] = ["terms", "returns", "shipping", "pricing"];
const FORM_KINDS: readonly KeyPageKind[] = ["contact", "booking"];

interface Fetched {
	kind: KeyPageKind | "product" | "home";
	url: string;
	page: FetchedPage | null;
}

async function fetchKeyPages(
	fetcher: Fetcher,
	pages: Partial<Record<KeyPageKind, string>>,
	productUrls: readonly string[],
): Promise<Fetched[]> {
	const targets: Array<{ kind: Fetched["kind"]; url: string }> = [
		...[...POLICY_KINDS, ...FORM_KINDS].flatMap((kind) => (pages[kind] ? [{ kind, url: pages[kind] as string }] : [])),
		...productUrls.slice(0, MAX_PRODUCT_PAGES).map((url) => ({ kind: "product" as const, url })),
	];
	return Promise.all(
		targets.map(async (target) => ({
			...target,
			page: await fetcher(new URL(target.url)).catch(() => null),
		})),
	);
}

function productUrlsFrom(feed: FeedSummary | null, links: readonly PageLink[]): string[] {
	if (feed && feed.sampleUrls.length > 0) return feed.sampleUrls;
	// Product-looking paths: matches "/products/blue-shirt" or "/produit/sac".
	const productPath = /\/(products?|produits?|boutique|shop|p|item)\/[^/]+/i;
	return links.filter((link) => productPath.test(new URL(link.url).pathname)).map((link) => link.url);
}

function keyPathsFrom(pages: Partial<Record<KeyPageKind, string>>, productUrls: readonly string[]): string[] {
	const urls = [pages.booking, pages.pricing, productUrls[0]].filter((url): url is string => Boolean(url));
	return [...new Set(urls.map((url) => new URL(url).pathname))];
}

async function readSiteFiles(fetcher: Fetcher, origin: string) {
	const [robots, llms, ucp, catalog] = await Promise.all([
		fetcher(new URL("/robots.txt", origin), { accept: "text/plain,*/*" }).catch(() => null),
		fetcher(new URL("/llms.txt", origin), { accept: TEXT_ACCEPT, maxBytes: SMALL_FILE_BYTES }).catch(() => null),
		fetcher(new URL("/.well-known/ucp", origin), { accept: JSON_ACCEPT, maxBytes: SMALL_FILE_BYTES }).catch(() => null),
		fetcher(new URL("/.well-known/ai-catalog.json", origin), { accept: JSON_ACCEPT, maxBytes: SMALL_FILE_BYTES }).catch(
			() => null,
		),
	]);
	return {
		robots: isTextFile(robots) ? parseRobots(robots.body) : null,
		llms: isTextFile(llms) ? llms.body : null,
		ucp: json(ucp),
		catalog: json(catalog),
	};
}

function liveHome(home: FetchedPage | null): FetchedPage | null {
	return home && home.status >= HTTP_OK && home.status < HTTP_REDIRECT ? home : null;
}

export async function auditAgentReadiness(input: ReadinessInput): Promise<ReadinessResult> {
	const fetcher = input.fetcher ?? safeFetch;
	const start = normalizeAuditUrl(input.website);
	const home = await fetcher(start).catch(() => null);
	const origin = new URL(home?.url ?? start.toString()).origin;
	const live = liveHome(home);
	const html = live?.body ?? "";
	const links = live ? pageLinks(html, live.url) : [];
	const pages = keyPages(links);
	const productUrls = productUrlsFrom(input.feed, links);
	const [files, fetched] = await Promise.all([
		readSiteFiles(fetcher, origin),
		fetchKeyPages(fetcher, pages, productUrls),
	]);
	const all: Fetched[] = [{ kind: "home", url: start.toString(), page: home }, ...fetched];
	const ecommerce = looksLikeShop(html, links, input.feed);

	const products = all
		.filter((item) => item.kind === "product" || item.kind === "home")
		.flatMap((item) => (item.page?.status === HTTP_OK ? extractJsonLdProducts(item.page.body, item.page.url) : []));
	const policyPages: PolicyPage[] = fetched
		.filter((item) => (POLICY_KINDS as readonly string[]).includes(item.kind))
		.map((item) => ({
			kind: item.kind as KeyPageKind,
			url: item.url,
			status: item.page?.status ?? 0,
			words: item.page ? visibleWordCount(item.page.body) : 0,
		}));
	const forms = all
		.filter((item) => item.kind !== "home" || !pages.contact)
		.flatMap((item) => (item.page?.status === HTTP_OK ? pageForms(item.page.body, item.page.url) : []));
	const captchas = all.map((item) => ({ url: item.url, kinds: item.page ? captchaMarkers(item.page) : [] }));
	const challenged = captchas.some((item) => item.kinds.includes("challenge-page"));

	const checks = [
		feedCheck(input.feed, ecommerce),
		productDataCheck(products, ecommerce),
		policiesCheck(policyPages, ecommerce),
		formsCheck(forms),
		captchaCheck(captchas),
		robotsCheck(files.robots, keyPathsFrom(pages, productUrls)),
		llmsTxtCheck(files.llms),
		endpointsCheck({
			aiCatalog: hasCatalogEntries(files.catalog),
			llmsMentionsEndpoint: Boolean(files.llms && AGENT_ENDPOINT_MENTION.test(files.llms)),
			hostedMcp: input.hostedMcp,
		}),
		webBotAuthCheck(home, challenged),
		ucpCheck(files.ucp, ecommerce),
	];
	const score = scoreReadiness(checks);
	return {
		url: start.toString(),
		finalUrl: home?.url ?? null,
		auditedAt: new Date().toISOString(),
		score,
		grade: readinessGrade(score),
		ecommerce,
		platform: detectPlatform(html),
		checks,
		pagesRead: all.filter((item) => item.page).map((item) => item.url),
	};
}
