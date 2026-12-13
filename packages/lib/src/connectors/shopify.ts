/**
 * Shopify through the Admin GraphQL API: pages and blog articles, SEO title and
 * description of products, collections, pages and articles (global.title_tag /
 * global.description_tag), sections added to a description or a page body,
 * redirects, and JSON-LD kept in `mentazia.jsonld` metafields that a one-time
 * Liquid snippet prints in the theme's <head> as static HTML.
 *
 * Every change keeps what it replaced; an undo puts it back only while the site
 * still shows our version, so an edit made since in Shopify is never lost.
 */

import { tl } from "@workspace/i18n";
import { z } from "zod";
import { ApplyError } from "../apply/errors";
import type { ChangeLine, DriverApplied, DriverContext } from "../apply/registry";
import type { ValidAsset } from "../apply/validate";
import { markdownToHtml } from "../content/markdown";
import type { ConnectorCapabilities } from "../db/schema-cms";
import { hostInDomain } from "../search-engines/site-verification";
import { maskSecret } from "../secret-box";
import { getCredential } from "../secrets";
import {
	faqHtml,
	faqSchema,
	faqTitle,
	pageHtml,
	pageJsonLd,
	pathOf,
	scriptSafe,
	slugify,
	withBlock,
	withoutBlock,
} from "./content";
import type { ConnectorDefinition, ConnectorSession } from "./core";
import {
	BACKOFF_BASE,
	HTTP,
	isOk,
	JSON_INDENT,
	list,
	MAX_WAIT_MS,
	realSleep,
	record,
	refusal,
	request,
	retryAfterMs,
	series,
	text,
} from "./http";

export const SHOPIFY_API_VERSION = "2026-10";
/** Pages and articles, product and collection SEO and descriptions, redirects. */
export const SHOPIFY_SCOPES = ["write_content", "write_products", "write_online_store_navigation"] as const;

// A store's own address, anchored at both ends as Shopify asks. Matches "acme.myshopify.com"; rejects "acme.myshopify.com.evil.test", "-x.myshopify.com".
// https://regex101.com/?flavor=javascript&regex=%5E%5Ba-zA-Z0-9%5D%5Ba-zA-Z0-9-%5D*%5C.myshopify%5C.com%24&flags=gm&testString=acme.myshopify.com%0Aacme.myshopify.com.evil.test%0A-x.myshopify.com
export const SHOP_DOMAIN = /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/;
// A store handle typed alone. Matches "acme", "acme-shop"; rejects "acme.com", "a b".
// https://regex101.com/?flavor=javascript&regex=%5E%5Ba-z0-9%5D%5Ba-z0-9-%5D*%24&flags=gm&testString=acme%0Aacme-shop%0Aacme.com%0Aa%20b
const SHOP_HANDLE = /^[a-z0-9][a-z0-9-]*$/;
// A storefront path to a resource, an optional locale first; captures the type and the handle.
// Matches "/products/shoe", "/fr/collections/summer", "/blogs/news/launch"; rejects "/", "/search".
// https://regex101.com/?flavor=javascript&regex=%5E(%3F%3A%5C%2F%5Ba-z%5D%7B2%7D(%3F%3A-%5Ba-z%5D%7B2%7D)%3F)%3F%5C%2F(products%7Ccollections%7Cpages%7Cblogs%5C%2F%5B%5E%2F%5D%2B)%5C%2F(%5B%5E%2F%5D%2B)%24&flags=gim&testString=%2Fproducts%2Fshoe%0A%2Ffr%2Fcollections%2Fsummer%0A%2Fblogs%2Fnews%2Flaunch%0A%2Fsearch
const RESOURCE_PATH = /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/(products|collections|pages|blogs\/[^/]+)\/([^/]+)$/i;
// A handle Shopify's search syntax takes as is. Matches "shoe-2027", "été"; rejects "a b", "x:y".
// https://regex101.com/?flavor=javascript&regex=%5E%5B%5Cp%7BL%7D%5Cp%7BN%7D_-%5D%2B%24&flags=gmu&testString=shoe-2027%0A%C3%A9t%C3%A9%0Aa%20b%0Ax%3Ay
const SAFE_HANDLE = /^[\p{L}\p{N}_-]+$/u;

const REFRESH_MARGIN_MS = 60_000;
const MS_PER_SECOND = 1000;
const MAX_ATTEMPTS = 4;
const DEFAULT_QUERY_COST = 10;
const MAX_HANDLE_CHARS = 255;

const settingsSchema = z.object({
	shop: z.string().regex(SHOP_DOMAIN),
	publishAllowed: z.boolean().default(false),
	blogId: z.string().optional(),
});
const credentialsSchema = z.object({
	kind: z.enum(["token", "client-credentials", "oauth"]),
	accessToken: z.string().optional(),
	clientId: z.string().optional(),
	clientSecret: z.string().optional(),
	refreshToken: z.string().optional(),
});

export type ShopifySettings = z.infer<typeof settingsSchema>;
export type ShopifyCredentials = z.infer<typeof credentialsSchema>;
type Session = ConnectorSession<ShopifySettings, ShopifyCredentials>;
type AssetOf<K extends ValidAsset["kind"]> = Extract<ValidAsset, { kind: K }>;

/** "acme", "acme.myshopify.com" or "https://acme.myshopify.com/admin" → "acme.myshopify.com"; null otherwise. */
export function normalizeShop(input: string): string | null {
	const trimmed = input.trim().toLowerCase();
	const host = URL.canParse(trimmed) ? new URL(trimmed).hostname : (trimmed.split("/")[0] ?? "");
	const full = SHOP_HANDLE.test(host) ? `${host}.myshopify.com` : host;
	return SHOP_DOMAIN.test(full) ? full : null;
}

/* ---------- Tokens ---------- */

interface TokenAnswer {
	readonly accessToken: string;
	readonly expiresIn: number | null;
	readonly refreshToken: string | null;
	/** The scopes granted, comma-separated: they can be fewer than asked. */
	readonly scope: string;
}

/** POSTs a form to the store's token endpoint (client credentials, code or refresh). */
export async function tokenRequest(
	shop: string,
	form: Record<string, string>,
	http: Session["http"],
): Promise<TokenAnswer> {
	const reply = await request(
		new URL(`https://${shop}/admin/oauth/access_token`),
		{
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
			body: new URLSearchParams(form).toString(),
		},
		http,
	);
	const json = record(reply.json);
	const token = text(json.access_token);
	if (!isOk(reply) || !token) {
		throw new ApplyError(reply.status === HTTP.tooMany ? "connector-throttled" : "connector-auth", {
			detail: text(json.error_description) || text(json.error) || undefined,
		});
	}
	const expiresIn = Number(json.expires_in);
	return {
		accessToken: token,
		expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : null,
		refreshToken: text(json.refresh_token) || null,
		scope: text(json.scope),
	};
}

function refreshForm(credentials: ShopifyCredentials): Record<string, string> | null {
	if (credentials.kind === "client-credentials" && credentials.clientId && credentials.clientSecret) {
		return {
			grant_type: "client_credentials",
			client_id: credentials.clientId,
			client_secret: credentials.clientSecret,
		};
	}
	const appKey = getCredential("SHOPIFY_API_KEY");
	const appSecret = getCredential("SHOPIFY_API_SECRET");
	if (credentials.kind === "oauth" && credentials.refreshToken && appKey && appSecret) {
		return {
			grant_type: "refresh_token",
			refresh_token: credentials.refreshToken,
			client_id: appKey,
			client_secret: appSecret,
		};
	}
	return null;
}

/** The access token, refreshed a minute before it expires (Dev Dashboard tokens last 24 h, OAuth ones an hour). */
async function accessToken(session: Session, force = false): Promise<string> {
	const { credentials } = session;
	const expiry = session.accessExpiresAt?.getTime();
	const fresh = expiry === undefined || expiry - REFRESH_MARGIN_MS > session.now();
	if (credentials.accessToken && fresh && !force) return credentials.accessToken;
	const form = refreshForm(credentials);
	if (!form) throw new ApplyError("connector-auth");
	const answer = await tokenRequest(session.settings.shop, form, session.http);
	const expiresAt = answer.expiresIn ? new Date(session.now() + answer.expiresIn * MS_PER_SECOND) : null;
	await session.saveCredentials(
		{ ...credentials, accessToken: answer.accessToken, refreshToken: answer.refreshToken ?? credentials.refreshToken },
		expiresAt,
	);
	return answer.accessToken;
}

/* ---------- GraphQL ---------- */

/** How long the cost bucket needs to refill enough for the throttled query. */
export function throttleWaitMs(extensions: unknown): number {
	const cost = record(record(extensions).cost);
	const status = record(cost.throttleStatus);
	const requested = Number(cost.requestedQueryCost) || DEFAULT_QUERY_COST;
	const available = Number(status.currentlyAvailable) || 0;
	const restoreRate = Math.max(1, Number(status.restoreRate) || 1);
	return Math.max(MS_PER_SECOND, Math.ceil(((requested - available) / restoreRate) * MS_PER_SECOND));
}

function errorCodes(errors: Record<string, unknown>[]): string[] {
	return errors.map((error) => text(record(error.extensions).code));
}

type Step = { done: Record<string, unknown> } | { waitMs: number } | { refresh: true };

function readReply(reply: Awaited<ReturnType<typeof request>>, attempt: number, now: number): Step {
	if (reply.status === HTTP.unauthorized && attempt === 0) return { refresh: true };
	if (reply.status === HTTP.tooMany || reply.status >= HTTP.serverError) {
		return { waitMs: retryAfterMs(reply.headers, MS_PER_SECOND * BACKOFF_BASE ** attempt, now) };
	}
	if (!isOk(reply)) throw refusal(reply);
	const body = record(reply.json);
	const errors = list(body.errors);
	const codes = errorCodes(errors);
	if (codes.includes("THROTTLED")) return { waitMs: throttleWaitMs(body.extensions) };
	if (errors.length) {
		const detail = errors.map((error) => text(error.message)).join("; ");
		throw new ApplyError(codes.includes("ACCESS_DENIED") ? "connector-scope" : "connector-refused", { detail });
	}
	return { done: record(body.data) };
}

/**
 * One GraphQL call. A throttled answer (HTTP 200 with a THROTTLED error) waits
 * for the cost bucket to refill, as extensions.cost says; a 401 refreshes an
 * expiring token once; a wait past ten seconds is reported instead of held.
 */
export function shopifyGraphql(
	session: Session,
	query: string,
	variables: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
	return graphqlAttempt(session, JSON.stringify({ query, variables }), 0, false);
}

async function graphqlAttempt(
	session: Session,
	body: string,
	attempt: number,
	force: boolean,
): Promise<Record<string, unknown>> {
	if (attempt >= MAX_ATTEMPTS) throw new ApplyError("connector-throttled");
	const url = new URL(`https://${session.settings.shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`);
	const token = await accessToken(session, force);
	const reply = await request(
		url,
		{
			method: "POST",
			headers: { "x-shopify-access-token": token, "content-type": "application/json", accept: "application/json" },
			body,
		},
		session.http,
	);
	const step = readReply(reply, attempt, session.now());
	if ("done" in step) return step.done;
	if ("refresh" in step) {
		if (session.credentials.kind === "token") throw new ApplyError("connector-auth");
		return graphqlAttempt(session, body, attempt + 1, true);
	}
	if (step.waitMs > MAX_WAIT_MS) throw new ApplyError("connector-throttled");
	await (session.http.sleep ?? realSleep)(step.waitMs);
	return graphqlAttempt(session, body, attempt + 1, false);
}

const CONFLICT_CODES = new Set(["TAKEN", "ALREADY_EXISTS"]);

/** A mutation's payload; its userErrors become a refusal with Shopify's own words. */
async function mutate(
	session: Session,
	query: string,
	variables: Record<string, unknown>,
	field: string,
): Promise<Record<string, unknown>> {
	const payload = record((await shopifyGraphql(session, query, variables))[field]);
	const errors = list(payload.userErrors);
	if (errors.length) {
		const detail = errors.map((error) => text(error.message)).join("; ");
		const conflict = errors.some((error) => CONFLICT_CODES.has(text(error.code)));
		throw new ApplyError(conflict ? "connector-conflict" : "connector-refused", { detail });
	}
	return payload;
}

/* ---------- Resources ---------- */

type ResourceType = "product" | "collection" | "page" | "article";

interface JsonLdEntry {
	readonly id: string;
	readonly json: unknown;
}

interface MetaValue {
	readonly value: string | null;
	readonly type: string | null;
}

interface Resource {
	readonly type: ResourceType;
	readonly id: string;
	readonly handle: string;
	readonly body: string;
	readonly titleTag: MetaValue;
	readonly descriptionTag: MetaValue;
	readonly jsonld: readonly JsonLdEntry[];
	readonly jsonldDigest: string | null;
}

export interface ResourceRef {
	readonly type: ResourceType;
	readonly handle: string;
	readonly blog: string | null;
}

const TYPE_OF_SEGMENT: Readonly<Record<string, ResourceType>> = {
	products: "product",
	collections: "collection",
	pages: "page",
};

/** The product, collection, page or article a storefront URL is about, or null (home page, search…). */
export function resourceRef(url: string): ResourceRef | null {
	const match = RESOURCE_PATH.exec(pathOf(url));
	const segment = match?.[1]?.toLowerCase() ?? "";
	const handle = decodeURIComponent(match?.[2] ?? "");
	if (!match || !SAFE_HANDLE.test(handle) || handle.length > MAX_HANDLE_CHARS) return null;
	if (segment.startsWith("blogs/")) return { type: "article", handle, blog: segment.slice("blogs/".length) };
	const type = TYPE_OF_SEGMENT[segment];
	return type ? { type, handle, blog: null } : null;
}

const META_FIELDS = `
	titleTag: metafield(namespace: "global", key: "title_tag") { value type }
	descriptionTag: metafield(namespace: "global", key: "description_tag") { value type }
	jsonld: metafield(namespace: "mentazia", key: "jsonld") { value compareDigest }`;

const RESOURCE_QUERIES: Readonly<Record<ResourceType, string>> = {
	product: `query($q: String!) { items: products(first: 1, query: $q) { nodes { id handle body: descriptionHtml ${META_FIELDS} } } }`,
	collection: `query($q: String!) { items: collections(first: 1, query: $q) { nodes { id handle body: descriptionHtml ${META_FIELDS} } } }`,
	page: `query($q: String!) { items: pages(first: 1, query: $q) { nodes { id handle body ${META_FIELDS} } } }`,
	article: `query($q: String!) { items: articles(first: 1, query: $q) { nodes { id handle body blog { handle } ${META_FIELDS} } } }`,
};

function metaValue(value: unknown): MetaValue {
	const field = record(value);
	return { value: typeof field.value === "string" ? field.value : null, type: text(field.type) || null };
}

function jsonLdEntries(value: unknown): JsonLdEntry[] {
	try {
		const parsed: unknown = JSON.parse(text(record(value).value) || "[]");
		return list(parsed)
			.filter((entry) => typeof entry.id === "string")
			.map((entry) => ({ id: String(entry.id), json: entry.json }));
	} catch {
		return [];
	}
}

async function findResource(session: Session, ref: ResourceRef): Promise<Resource> {
	const data = await shopifyGraphql(session, RESOURCE_QUERIES[ref.type], { q: `handle:${ref.handle}` });
	const node = list(record(data.items).nodes).find(
		(item) => item.handle === ref.handle && (!ref.blog || record(item.blog).handle === ref.blog),
	);
	if (!node) throw new ApplyError("not-found", { detail: `${ref.type} ${ref.handle}` });
	return {
		type: ref.type,
		id: text(node.id),
		handle: ref.handle,
		body: text(node.body),
		titleTag: metaValue(node.titleTag),
		descriptionTag: metaValue(node.descriptionTag),
		jsonld: jsonLdEntries(node.jsonld),
		jsonldDigest: text(record(node.jsonld).compareDigest) || null,
	};
}

interface ShopInfo {
	readonly id: string;
	readonly name: string;
	readonly host: string;
	readonly url: string;
	readonly jsonld: readonly JsonLdEntry[];
	readonly jsonldDigest: string | null;
}

async function shopInfo(session: Session): Promise<ShopInfo> {
	const data = await shopifyGraphql(
		session,
		`{ shop { id name primaryDomain { host url } jsonld: metafield(namespace: "mentazia", key: "jsonld") { value compareDigest } } }`,
	);
	const shop = record(data.shop);
	const domain = record(shop.primaryDomain);
	return {
		id: text(shop.id),
		name: text(shop.name),
		host: text(domain.host),
		url: text(domain.url),
		jsonld: jsonLdEntries(shop.jsonld),
		jsonldDigest: text(record(shop.jsonld).compareDigest) || null,
	};
}

/* ---------- Writes ---------- */

const SET_METAFIELDS = `mutation($metafields: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $metafields) { metafields { id } userErrors { field message code } } }`;
const DELETE_METAFIELDS = `mutation($metafields: [MetafieldIdentifierInput!]!) { metafieldsDelete(metafields: $metafields) { deletedMetafields { key } userErrors { field message } } }`;

async function setMetafield(
	session: Session,
	field: {
		ownerId: string;
		namespace: string;
		key: string;
		type: string;
		value: string;
		compareDigest?: string | null;
	},
): Promise<void> {
	await mutate(session, SET_METAFIELDS, { metafields: [field] }, "metafieldsSet");
}

async function deleteMetafield(session: Session, ownerId: string, namespace: string, key: string): Promise<void> {
	await mutate(session, DELETE_METAFIELDS, { metafields: [{ ownerId, namespace, key }] }, "metafieldsDelete");
}

async function writeJsonLd(
	session: Session,
	ownerId: string,
	entries: readonly JsonLdEntry[],
	digest: string | null,
): Promise<void> {
	if (!entries.length) {
		await deleteMetafield(session, ownerId, "mentazia", "jsonld");
		return;
	}
	await setMetafield(session, {
		ownerId,
		namespace: "mentazia",
		key: "jsonld",
		type: "json",
		value: JSON.stringify(entries),
		compareDigest: digest,
	});
}

const BODY_MUTATIONS: Readonly<
	Record<ResourceType, { query: string; field: string; vars: (id: string, html: string) => Record<string, unknown> }>
> = {
	product: {
		query: `mutation($product: ProductUpdateInput!) { productUpdate(product: $product) { product { id } userErrors { field message } } }`,
		field: "productUpdate",
		vars: (id, html) => ({ product: { id, descriptionHtml: html } }),
	},
	collection: {
		query: `mutation($input: CollectionInput!) { collectionUpdate(input: $input) { collection { id } userErrors { field message } } }`,
		field: "collectionUpdate",
		vars: (id, html) => ({ input: { id, descriptionHtml: html } }),
	},
	page: {
		query: `mutation($id: ID!, $page: PageUpdateInput!) { pageUpdate(id: $id, page: $page) { page { id } userErrors { field message code } } }`,
		field: "pageUpdate",
		vars: (id, html) => ({ id, page: { body: html } }),
	},
	article: {
		query: `mutation($id: ID!, $article: ArticleUpdateInput!) { articleUpdate(id: $id, article: $article) { article { id } userErrors { field message code } } }`,
		field: "articleUpdate",
		vars: (id, html) => ({ id, article: { body: html } }),
	},
};

async function writeBody(session: Session, type: ResourceType, id: string, html: string): Promise<void> {
	const mutation = BODY_MUTATIONS[type];
	await mutate(session, mutation.query, mutation.vars(id, html), mutation.field);
}

/* ---------- Plans: what changes, then how ---------- */

type UndoOp =
	| { op: "jsonld"; ownerId: string; previous: unknown }
	| { op: "seo"; ownerId: string; key: SeoKey; before: string | null; after: string; type: string }
	| { op: "block"; type: ResourceType; id: string }
	| { op: "draft"; ownerId: string; key: string }
	| { op: "delete"; type: "page" | "article"; id: string }
	| { op: "redirect"; id: string; before: string | null };

type SeoKey = "title_tag" | "description_tag";

interface Plan {
	readonly changes: ChangeLine[];
	readonly status: DriverApplied["status"];
	readonly note?: string;
	run(): Promise<{ undo: UndoOp[]; link: string | null }>;
}

const jsonLdLabel = (): string => tl("Données structurées (JSON-LD)", "Structured data (JSON-LD)");
const SEO_LABELS: Readonly<Record<SeoKey, () => string>> = {
	title_tag: () => tl("Titre SEO", "SEO title"),
	description_tag: () => tl("Description SEO", "SEO description"),
};
const SEO_TYPES: Readonly<Record<SeoKey, string>> = {
	title_tag: "single_line_text_field",
	description_tag: "multi_line_text_field",
};

const SNIPPET_NOTE = (): string =>
	tl(
		"Visible sur le site une fois l’extrait Liquid de Mentazia collé dans le thème (une seule fois).",
		"Shows on the site once Mentazia’s Liquid snippet is in the theme (one time only).",
	);

function jsonLdPlan(
	session: Session,
	owner: { id: string; jsonld: readonly JsonLdEntry[]; digest: string | null },
	assetId: string,
	json: unknown,
): { change: ChangeLine; run: () => Promise<UndoOp> } {
	const previous = owner.jsonld.find((entry) => entry.id === assetId)?.json ?? null;
	const safe = scriptSafe(json);
	const next = [...owner.jsonld.filter((entry) => entry.id !== assetId), { id: assetId, json: safe }];
	return {
		change: {
			label: jsonLdLabel(),
			before: previous === null ? null : JSON.stringify(previous, null, JSON_INDENT),
			after: JSON.stringify(safe, null, JSON_INDENT),
		},
		run: async () => {
			await writeJsonLd(session, owner.id, next, owner.digest);
			return { op: "jsonld", ownerId: owner.id, previous };
		},
	};
}

function seoPlans(
	session: Session,
	resource: Resource,
	fields: Partial<Record<SeoKey, string | undefined>>,
): { changes: ChangeLine[]; run: () => Promise<UndoOp[]> } {
	const entries = (Object.entries(fields) as [SeoKey, string | undefined][]).filter(
		(entry): entry is [SeoKey, string] => Boolean(entry[1]?.trim()),
	);
	const current = (key: SeoKey) => (key === "title_tag" ? resource.titleTag : resource.descriptionTag);
	return {
		changes: entries.map(([key, value]) => ({ label: SEO_LABELS[key](), before: current(key).value, after: value })),
		run: () =>
			series(entries, async ([key, value]): Promise<UndoOp> => {
				const type = current(key).type ?? SEO_TYPES[key];
				await setMetafield(session, { ownerId: resource.id, namespace: "global", key, type, value });
				return { op: "seo", ownerId: resource.id, key, before: current(key).value, after: value, type };
			}),
	};
}

function draftKey(assetId: string): string {
	return `draft_${assetId.replaceAll("-", "")}`;
}

function sectionPlan(
	session: Session,
	resource: Resource,
	assetId: string,
	html: string,
	mode: DriverContext["mode"],
): { change: ChangeLine; run: () => Promise<UndoOp> } {
	if (mode !== "publish") {
		const key = draftKey(assetId);
		return {
			change: { label: tl("Section en attente (brouillon)", "Pending section (draft)"), before: null, after: html },
			run: async () => {
				await setMetafield(session, {
					ownerId: resource.id,
					namespace: "mentazia",
					key,
					type: "multi_line_text_field",
					value: html,
				});
				return { op: "draft", ownerId: resource.id, key };
			},
		};
	}
	const after = withBlock(resource.body, assetId, html);
	return {
		change: { label: tl("Contenu de la page", "Page content"), before: resource.body, after },
		run: async () => {
			await writeBody(session, resource.type, resource.id, after);
			return { op: "block", type: resource.type, id: resource.id };
		},
	};
}

function refOrThrow(url: string): ResourceRef {
	const ref = resourceRef(url);
	if (!ref) throw new ApplyError("unsupported");
	return ref;
}

async function jsonLdAssetPlan(
	session: Session,
	asset: AssetOf<"jsonld"> | AssetOf<"local-business">,
	assetId: string,
): Promise<Plan> {
	const pageUrl = asset.kind === "jsonld" && asset.payload.scope === "page" ? asset.payload.url : undefined;
	const owner = pageUrl ? await findResource(session, refOrThrow(pageUrl)) : await shopInfo(session);
	const digest = "jsonldDigest" in owner ? owner.jsonldDigest : null;
	const plan = jsonLdPlan(session, { id: owner.id, jsonld: owner.jsonld, digest }, assetId, asset.payload.json);
	return {
		changes: [plan.change],
		status: "live",
		note: SNIPPET_NOTE(),
		run: async () => ({ undo: [await plan.run()], link: null }),
	};
}

async function existingFaqPlan(
	session: Session,
	asset: AssetOf<"faq">,
	url: string,
	ctx: DriverContext,
): Promise<Plan> {
	const resource = await findResource(session, refOrThrow(url));
	const section = sectionPlan(
		session,
		resource,
		ctx.assetId,
		faqHtml(asset.payload.items, asset.payload.heading),
		ctx.mode,
	);
	const schema =
		ctx.mode === "publish"
			? jsonLdPlan(
					session,
					{ id: resource.id, jsonld: resource.jsonld, digest: resource.jsonldDigest },
					ctx.assetId,
					faqSchema(asset),
				)
			: null;
	return {
		changes: [section.change, ...(schema ? [schema.change] : [])],
		status: ctx.mode === "publish" ? "live" : "draft",
		run: async () => ({ undo: [await section.run(), ...(schema ? [await schema.run()] : [])], link: url }),
	};
}

const CREATE_PAGE = `mutation($page: PageCreateInput!) { pageCreate(page: $page) { page { id handle } userErrors { code field message } } }`;
const CREATE_ARTICLE = `mutation($article: ArticleCreateInput!) { articleCreate(article: $article) { article { id handle blog { handle } } userErrors { code field message } } }`;

interface NewContent {
	readonly kind: "page" | "article";
	readonly title: string;
	readonly handle: string;
	readonly html: string;
	readonly description?: string;
	readonly jsonld: readonly Record<string, unknown>[];
}

async function blogFor(session: Session): Promise<{ id: string; handle: string }> {
	const data = await shopifyGraphql(session, `{ blogs(first: 20) { nodes { id handle } } }`);
	const blogs = list(record(data.blogs).nodes);
	const chosen = blogs.find((blog) => blog.id === session.settings.blogId) ?? blogs[0];
	if (!chosen) throw new ApplyError("connector-refused", { detail: "no blog" });
	return { id: text(chosen.id), handle: text(chosen.handle) };
}

async function createContent(
	session: Session,
	content: NewContent,
	publish: boolean,
): Promise<{ id: string; path: string }> {
	if (content.kind === "page") {
		const payload = await mutate(
			session,
			CREATE_PAGE,
			{ page: { title: content.title, handle: content.handle, body: content.html, isPublished: publish } },
			"pageCreate",
		);
		const page = record(payload.page);
		return { id: text(page.id), path: `/pages/${text(page.handle)}` };
	}
	const blog = await blogFor(session);
	const shop = await shopInfo(session);
	const payload = await mutate(
		session,
		CREATE_ARTICLE,
		{
			article: {
				blogId: blog.id,
				title: content.title,
				handle: content.handle,
				body: content.html,
				isPublished: publish,
				author: { name: shop.name || "Mentazia" },
			},
		},
		"articleCreate",
	);
	const article = record(payload.article);
	return { id: text(article.id), path: `/blogs/${blog.handle}/${text(article.handle)}` };
}

function newContentPlan(session: Session, content: NewContent, ctx: DriverContext): Plan {
	const publish = ctx.mode === "publish";
	const label = content.kind === "page" ? tl("Nouvelle page", "New page") : tl("Nouvel article", "New article");
	return {
		changes: [
			{ label, before: null, after: `${content.title}\n/${content.handle}\n\n${content.html}` },
			...(content.description
				? [{ label: SEO_LABELS.description_tag(), before: null, after: content.description }]
				: []),
			...content.jsonld.map((json) => ({
				label: jsonLdLabel(),
				before: null,
				after: JSON.stringify(json, null, JSON_INDENT),
			})),
		],
		status: publish ? "live" : "draft",
		run: async () => {
			const created = await createContent(session, content, publish);
			const undo: UndoOp[] = [{ op: "delete", type: content.kind, id: created.id }];
			if (content.description) {
				await setMetafield(session, {
					ownerId: created.id,
					namespace: "global",
					key: "description_tag",
					type: SEO_TYPES.description_tag,
					value: content.description,
				});
			}
			if (content.jsonld.length) {
				const entries = content.jsonld.map((json, index) => ({
					id: `${ctx.assetId}-${index}`,
					json: scriptSafe(json),
				}));
				await writeJsonLd(session, created.id, entries, null);
			}
			const shop = publish ? await shopInfo(session) : null;
			return { undo, link: shop?.url ? `${shop.url}${created.path}` : null };
		},
	};
}

async function updatePlan(
	session: Session,
	url: string,
	fields: { title?: string; description?: string; appendMarkdown?: string },
	ctx: DriverContext,
): Promise<Plan> {
	const resource = await findResource(session, refOrThrow(url));
	const seo = seoPlans(session, resource, { title_tag: fields.title, description_tag: fields.description });
	const section = fields.appendMarkdown?.trim()
		? sectionPlan(session, resource, ctx.assetId, markdownToHtml(fields.appendMarkdown), ctx.mode)
		: null;
	return {
		changes: [...seo.changes, ...(section ? [section.change] : [])],
		status: section && ctx.mode !== "publish" ? "draft" : "live",
		run: async () => ({ undo: [...(await seo.run()), ...(section ? [await section.run()] : [])], link: url }),
	};
}

async function redirectPlan(session: Session, asset: AssetOf<"redirect">): Promise<Plan> {
	const data = await shopifyGraphql(
		session,
		`query($q: String!) { urlRedirects(first: 5, query: $q) { nodes { id path target } } }`,
		{ q: `path:${asset.payload.from}` },
	);
	const existing = list(record(data.urlRedirects).nodes).find((node) => node.path === asset.payload.from);
	const before = existing ? text(existing.target) : null;
	return {
		changes: [{ label: `${tl("Redirection", "Redirect")} ${asset.payload.from}`, before, after: asset.payload.to }],
		status: "live",
		run: async () => {
			if (existing) {
				await mutate(
					session,
					`mutation($id: ID!, $urlRedirect: UrlRedirectInput!) { urlRedirectUpdate(id: $id, urlRedirect: $urlRedirect) { urlRedirect { id } userErrors { field message code } } }`,
					{ id: text(existing.id), urlRedirect: { path: asset.payload.from, target: asset.payload.to } },
					"urlRedirectUpdate",
				);
				return { undo: [{ op: "redirect", id: text(existing.id), before }], link: null };
			}
			const payload = await mutate(
				session,
				`mutation($urlRedirect: UrlRedirectInput!) { urlRedirectCreate(urlRedirect: $urlRedirect) { urlRedirect { id } userErrors { field message code } } }`,
				{ urlRedirect: { path: asset.payload.from, target: asset.payload.to } },
				"urlRedirectCreate",
			);
			return { undo: [{ op: "redirect", id: text(record(payload.urlRedirect).id), before: null }], link: null };
		},
	};
}

type Planner<K extends ValidAsset["kind"]> = (session: Session, asset: AssetOf<K>, ctx: DriverContext) => Promise<Plan>;

const PLANNERS: { readonly [K in ValidAsset["kind"]]?: Planner<K> } = {
	jsonld: (session, asset, ctx) => jsonLdAssetPlan(session, asset, ctx.assetId),
	"local-business": (session, asset, ctx) => jsonLdAssetPlan(session, asset, ctx.assetId),
	faq: async (session, asset, ctx) => {
		if (asset.payload.url) return existingFaqPlan(session, asset, asset.payload.url, ctx);
		const title = faqTitle(asset);
		const content = {
			kind: "page" as const,
			title,
			handle: slugify(title),
			html: faqHtml(asset.payload.items),
			jsonld: [faqSchema(asset)],
		};
		return newContentPlan(session, content, ctx);
	},
	page: async (session, asset, ctx) =>
		newContentPlan(
			session,
			{
				kind: asset.payload.postType === "post" ? "article" : "page",
				title: asset.payload.title,
				handle: slugify(asset.payload.slug),
				html: pageHtml(asset),
				description: asset.payload.metaDescription,
				jsonld: pageJsonLd(asset),
			},
			ctx,
		),
	"page-update": (session, asset, ctx) =>
		updatePlan(
			session,
			asset.payload.url,
			{
				title: asset.payload.title,
				description: asset.payload.metaDescription,
				appendMarkdown: asset.payload.appendMarkdown,
			},
			ctx,
		),
	meta: (session, asset, ctx) =>
		updatePlan(session, asset.payload.url, { title: asset.payload.title, description: asset.payload.description }, ctx),
	redirect: (session, asset) => redirectPlan(session, asset),
};

function plan(session: Session, asset: ValidAsset, ctx: DriverContext): Promise<Plan> {
	// Each planner reads only its own kind; the Record keeps them paired.
	const planner = PLANNERS[asset.kind] as Planner<ValidAsset["kind"]> | undefined;
	if (!planner) throw new ApplyError("unsupported");
	return planner(session, asset as never, ctx);
}

/* ---------- Undo ---------- */

const BODY_FRAGMENTS: Readonly<Record<ResourceType, string>> = {
	product: "... on Product { body: descriptionHtml }",
	collection: "... on Collection { body: descriptionHtml }",
	page: "... on Page { body }",
	article: "... on Article { body }",
};

async function bodyOf(session: Session, type: ResourceType, id: string): Promise<string> {
	const data = await shopifyGraphql(session, `query($id: ID!) { node(id: $id) { ${BODY_FRAGMENTS[type]} } }`, { id });
	return text(record(data.node).body);
}

async function ownerJsonLd(
	session: Session,
	ownerId: string,
): Promise<{ entries: JsonLdEntry[]; digest: string | null }> {
	const data = await shopifyGraphql(
		session,
		`query($id: ID!) { node(id: $id) { ... on HasMetafields { jsonld: metafield(namespace: "mentazia", key: "jsonld") { value compareDigest } } } }`,
		{ id: ownerId },
	);
	const field = record(record(data.node).jsonld);
	return { entries: jsonLdEntries(field), digest: text(field.compareDigest) || null };
}

async function currentSeo(session: Session, ownerId: string, key: SeoKey): Promise<string | null> {
	const data = await shopifyGraphql(
		session,
		`query($id: ID!, $key: String!) { node(id: $id) { ... on HasMetafields { metafield(namespace: "global", key: $key) { value } } } }`,
		{ id: ownerId, key },
	);
	const value = record(record(data.node).metafield).value;
	return typeof value === "string" ? value : null;
}

type Undoer<O extends UndoOp["op"]> = (
	session: Session,
	op: Extract<UndoOp, { op: O }>,
	assetId: string,
) => Promise<ChangeLine>;

const UNDOERS: { readonly [O in UndoOp["op"]]: Undoer<O> } = {
	jsonld: async (session, op, assetId) => {
		const { entries, digest } = await ownerJsonLd(session, op.ownerId);
		const kept = entries.filter((entry) => entry.id !== assetId && !entry.id.startsWith(`${assetId}-`));
		const next = op.previous === null ? kept : [...kept, { id: assetId, json: op.previous }];
		await writeJsonLd(session, op.ownerId, next, digest);
		return {
			label: jsonLdLabel(),
			before: tl("Ajoutées par Mentazia", "Added by Mentazia"),
			after: op.previous === null ? null : JSON.stringify(op.previous),
		};
	},
	seo: async (session, op) => {
		const now = await currentSeo(session, op.ownerId, op.key);
		if (now !== op.after) return { label: SEO_LABELS[op.key](), before: now, after: now };
		if (op.before === null) await deleteMetafield(session, op.ownerId, "global", op.key);
		else
			await setMetafield(session, {
				ownerId: op.ownerId,
				namespace: "global",
				key: op.key,
				type: op.type,
				value: op.before,
			});
		return { label: SEO_LABELS[op.key](), before: now, after: op.before };
	},
	block: async (session, op, assetId) => {
		const body = await bodyOf(session, op.type, op.id);
		const without = withoutBlock(body, assetId);
		if (without.found) await writeBody(session, op.type, op.id, without.text);
		return { label: tl("Contenu de la page", "Page content"), before: body, after: without.text };
	},
	draft: async (session, op) => {
		await deleteMetafield(session, op.ownerId, "mentazia", op.key);
		return { label: tl("Section en attente (brouillon)", "Pending section (draft)"), before: "…", after: null };
	},
	delete: async (session, op) => {
		const [query, field] =
			op.type === "page"
				? [
						`mutation($id: ID!) { pageDelete(id: $id) { deletedPageId userErrors { field message code } } }`,
						"pageDelete",
					]
				: [
						`mutation($id: ID!) { articleDelete(id: $id) { deletedArticleId userErrors { field message code } } }`,
						"articleDelete",
					];
		await mutate(session, query, { id: op.id }, field);
		return {
			label: op.type === "page" ? tl("Page supprimée", "Page deleted") : tl("Article supprimé", "Article deleted"),
			before: op.id,
			after: null,
		};
	},
	redirect: async (session, op) => {
		if (op.before === null) {
			await mutate(
				session,
				`mutation($id: ID!) { urlRedirectDelete(id: $id) { deletedUrlRedirectId userErrors { field message code } } }`,
				{ id: op.id },
				"urlRedirectDelete",
			);
		} else {
			await mutate(
				session,
				`mutation($id: ID!, $urlRedirect: UrlRedirectInput!) { urlRedirectUpdate(id: $id, urlRedirect: $urlRedirect) { urlRedirect { id } userErrors { field message code } } }`,
				{ id: op.id, urlRedirect: { target: op.before } },
				"urlRedirectUpdate",
			);
		}
		return { label: tl("Redirection", "Redirect"), before: null, after: op.before };
	},
};

function undoOps(value: unknown): UndoOp[] {
	return Array.isArray(value) ? (value.filter((op) => op && typeof op === "object" && "op" in op) as UndoOp[]) : [];
}

/* ---------- Test ---------- */

function hasScope(scopes: readonly string[], ...wanted: string[]): boolean {
	return wanted.some((scope) => scopes.includes(scope));
}

async function testShopify(session: Session): Promise<ConnectorCapabilities> {
	const data = await shopifyGraphql(
		session,
		`{ shop { name primaryDomain { host url } } currentAppInstallation { accessScopes { handle } } }`,
	);
	const shop = record(data.shop);
	const domain = record(shop.primaryDomain);
	const scopes = list(record(data.currentAppInstallation).accessScopes).map((scope) => text(scope.handle));
	const content = hasScope(scopes, "write_content");
	const blogs = content
		? list(record((await shopifyGraphql(session, `{ blogs(first: 20) { nodes { id title } } }`)).blogs).nodes)
		: [];
	return {
		name: text(shop.name),
		url: text(domain.url),
		scopes,
		checks: [
			{ key: "domain", ok: hostInDomain(text(domain.host), session.domain), detail: text(domain.host) },
			{ key: "pages", ok: hasScope(scopes, "write_content", "write_online_store_pages") },
			{ key: "articles", ok: content },
			{ key: "products", ok: hasScope(scopes, "write_products") },
			{ key: "redirects", ok: hasScope(scopes, "write_online_store_navigation") },
		],
		options: { blogs: blogs.map((blog) => ({ id: text(blog.id), name: text(blog.title) })) },
	};
}

/** What the merchant pastes once in theme.liquid, before </head>: our JSON-LD, printed as static HTML. */
export const SHOPIFY_LIQUID_SNIPPET = `{%- comment -%}Mentazia: structured data (JSON-LD){%- endcomment -%}
{%- for entry in shop.metafields.mentazia.jsonld.value -%}
<script type="application/ld+json">{{ entry.json | json }}</script>
{%- endfor -%}
{%- liquid
  assign mentazia_owner = nil
  case template.name
    when 'product'
      assign mentazia_owner = product
    when 'collection'
      assign mentazia_owner = collection
    when 'page'
      assign mentazia_owner = page
    when 'article'
      assign mentazia_owner = article
  endcase
-%}
{%- if mentazia_owner -%}
{%- for entry in mentazia_owner.metafields.mentazia.jsonld.value -%}
<script type="application/ld+json">{{ entry.json | json }}</script>
{%- endfor -%}
{%- endif -%}`;

const HTTP_MOVED_PERMANENTLY = 301;

const SUPPORTED: { readonly [K in ValidAsset["kind"]]?: (asset: AssetOf<K>) => boolean } = {
	jsonld: (asset) => asset.payload.scope === "site" || Boolean(asset.payload.url && resourceRef(asset.payload.url)),
	"local-business": () => true,
	page: () => true,
	faq: (asset) => !asset.payload.url || Boolean(resourceRef(asset.payload.url)),
	"page-update": (asset) => Boolean(resourceRef(asset.payload.url)),
	meta: (asset) => Boolean(resourceRef(asset.payload.url)),
	redirect: (asset) => asset.payload.status === HTTP_MOVED_PERMANENTLY,
};

function supportsShopify(asset: ValidAsset): boolean {
	const check = SUPPORTED[asset.kind] as ((asset: ValidAsset) => boolean) | undefined;
	return check ? check(asset) : false;
}

export const shopifyConnector: ConnectorDefinition<ShopifySettings, ShopifyCredentials> = {
	platform: "shopify",
	settingsSchema,
	credentialsSchema,
	publishable: true,
	hint: (credentials) =>
		maskSecret(
			credentials.kind === "client-credentials" ? (credentials.clientId ?? "") : (credentials.accessToken ?? ""),
		),
	test: testShopify,
	supports: supportsShopify,
	preview: async (session, asset, ctx) => (await plan(session, asset, ctx)).changes,
	apply: async (session, asset, ctx) => {
		const planned = await plan(session, asset, ctx);
		const done = await planned.run();
		return {
			status: planned.status,
			link: done.link,
			changes: planned.changes,
			note: planned.note,
			undo: { ops: done.undo },
		};
	},
	undo: (session, undo, ctx) =>
		series(undoOps(undo.ops).reverse(), (op) => (UNDOERS[op.op] as Undoer<UndoOp["op"]>)(session, op, ctx.assetId)),
	gone: async (session, applied) => {
		const created = applied.flatMap(({ assetId, undo }) =>
			undoOps(undo.ops)
				.filter((op): op is Extract<UndoOp, { op: "delete" }> => op.op === "delete")
				.map((op) => ({ assetId, id: op.id })),
		);
		if (!created.length) return [];
		const data = await shopifyGraphql(session, `query($ids: [ID!]!) { nodes(ids: $ids) { id } }`, {
			ids: created.map((item) => item.id),
		});
		const alive = new Set(list(data.nodes).map((node) => text(node.id)));
		return created.filter((item) => !alive.has(item.id)).map((item) => item.assetId);
	},
};
