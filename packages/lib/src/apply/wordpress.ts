/**
 * The WordPress channel: Mentazia talks to the Mentazia GEO extension over its
 * own REST routes, with signed requests (see signature.ts). Nothing is sent
 * unless the brand proved it owns the site, and only to that site's address.
 */

import { eq } from "drizzle-orm";
import { faqJsonLd, markdownToHtml } from "../content/markdown";
import { normalizeSiteUrl, WordPressError } from "../content/wordpress";
import { db } from "../db/db";
import { brands } from "../db/schema";
import { type BrandWordPressLink, brandWordPressLinks, type WordPressCapabilities } from "../db/schema-apply";
import { SEALED } from "../sealed-contexts";
import { verifiedDomain } from "../search-engines/site-ownership";
import { hostInDomain } from "../search-engines/site-verification";
import { maskSecret, openSecret, sealSecret } from "../secret-box";
import { assertPublicUrl, type HopRequest, type HopResponse, pinnedRequest } from "../site-audit/safe-fetch";
import { ApplyError } from "./errors";
import { newPairingSecret, signRequest, verifyResponse } from "./signature";
import type { ValidAsset } from "./validate";

export type WordPressRoute = "status" | "apply" | "revert";
export type ApplyMode = "draft" | "publish";

export interface WordPressDeps {
	/** One request to the site; tests replace it, production pins the connection to a checked public address. */
	readonly send?: (url: URL, init: HopRequest) => Promise<HopResponse>;
	readonly now?: () => number;
}

export interface WordPressAnswer {
	readonly ok: boolean;
	readonly code?: string;
	readonly message?: string;
	readonly [key: string]: unknown;
}

const NAMESPACE = "/mentazia-geo/v1/";
const TIMEOUT_MS = 20_000;
const MAX_ANSWER_BYTES = 400_000;
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const HTTP_REDIRECT_MIN = 300;
const HTTP_REDIRECT_MAX = 399;
const REST_BASES = ["/wp-json", "/?rest_route="] as const;
const MAX_VERSION_CHARS = 20;
const MAX_URL_CHARS = 300;
const STATUS_BY_HTTP: Readonly<Record<string, ApplyError["code"]>> = {
	"401": "wp-signature",
	"403": "wp-disabled",
	"409": "wp-replay",
	"413": "too-large",
	"422": "wp-invalid",
	"429": "rate-limited",
};

async function defaultSend(url: URL, init: HopRequest): Promise<HopResponse> {
	await assertPublicUrl(url);
	return pinnedRequest(url, init);
}

export async function wordPressLink(brandId: string): Promise<BrandWordPressLink | null> {
	const [row] = await db.select().from(brandWordPressLinks).where(eq(brandWordPressLinks.brandId, brandId)).limit(1);
	return row ?? null;
}

/** A new code replaces any earlier pairing: the old secret stops working at once. */
export async function createPairing(brandId: string, actorUserId: string): Promise<{ code: string }> {
	const { secret, code } = newPairingSecret();
	const values = {
		secretSealed: sealSecret(secret, SEALED.wordpressLinkSecret),
		secretHint: maskSecret(code),
		status: "pending",
		capabilities: null,
		restBase: null,
		lastError: null,
		checkedAt: null,
		createdByUserId: actorUserId,
	};
	await db
		.insert(brandWordPressLinks)
		.values({ brandId, ...values })
		.onConflictDoUpdate({ target: brandWordPressLinks.brandId, set: values });
	return { code };
}

export async function forgetPairing(brandId: string): Promise<void> {
	await db.delete(brandWordPressLinks).where(eq(brandWordPressLinks.brandId, brandId));
}

/** The site's address, refused unless the brand proved it owns that domain. */
async function ownedSite(brandId: string): Promise<{ site: string; domain: string }> {
	const domain = await verifiedDomain(brandId);
	if (!domain) throw new ApplyError("unverified");
	const [brand] = await db.select({ website: brands.website }).from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!brand) throw new ApplyError("not-found");
	let site: string;
	try {
		site = normalizeSiteUrl(brand.website);
	} catch (error) {
		throw new ApplyError(error instanceof WordPressError ? "https-required" : "unverified");
	}
	if (!hostInDomain(new URL(site).hostname, domain)) throw new ApplyError("domain-mismatch");
	return { site, domain };
}

function restUrl(site: string, base: string, route: WordPressRoute): URL {
	return new URL(`${site}${base}${NAMESPACE}${route}`);
}

function parseAnswer(body: string): WordPressAnswer | null {
	try {
		const json: unknown = JSON.parse(body);
		if (!json || typeof json !== "object" || Array.isArray(json)) return null;
		const answer = json as Record<string, unknown>;
		return typeof answer.ok === "boolean" ? (answer as WordPressAnswer) : null;
	} catch {
		return null;
	}
}

interface Attempt {
	readonly status: number;
	readonly answer: WordPressAnswer | null;
	readonly signed: boolean;
}

async function attempt(
	url: URL,
	secret: string,
	route: WordPressRoute,
	body: string,
	deps: WordPressDeps,
): Promise<Attempt> {
	const headers = signRequest(secret, "POST", `${NAMESPACE}${route}`, body, (deps.now ?? Date.now)());
	let response: HopResponse;
	try {
		response = await (deps.send ?? defaultSend)(url, {
			method: "POST",
			body,
			timeoutMs: TIMEOUT_MS,
			maxBytes: MAX_ANSWER_BYTES,
			headers: {
				...headers,
				"content-type": "application/json",
				accept: "application/json",
				"user-agent": "Mentazia/1.0",
			},
		});
	} catch (error) {
		throw new ApplyError("network", { cause: error });
	}
	const signed = verifyResponse(
		secret,
		headers["x-mentazia-nonce"],
		response.body,
		response.headers.get("x-mentazia-signature"),
	);
	return { status: response.status, answer: parseAnswer(response.body), signed };
}

function failure(result: Attempt): ApplyError {
	if (result.status >= HTTP_REDIRECT_MIN && result.status <= HTTP_REDIRECT_MAX) return new ApplyError("wp-redirect");
	const fallback = result.answer?.code ? "wp-refused" : "wp-unreachable";
	return new ApplyError(STATUS_BY_HTTP[String(result.status)] ?? fallback, { detail: result.answer?.message });
}

/**
 * One signed call. The REST base that answered last time is tried first; a
 * site without pretty permalinks only answers on ?rest_route=.
 */
export async function callWordPress(
	brandId: string,
	route: WordPressRoute,
	payload: Record<string, unknown>,
	deps: WordPressDeps = {},
): Promise<WordPressAnswer> {
	const link = await wordPressLink(brandId);
	if (!link) throw new ApplyError("not-paired");
	const secret = openSecret(link.secretSealed, SEALED.wordpressLinkSecret);
	if (!secret) throw new ApplyError("not-paired");
	const { site } = await ownedSite(brandId);
	const body = JSON.stringify(payload);
	const bases = link.restBase
		? [link.restBase, ...REST_BASES.filter((base) => base !== link.restBase)]
		: [...REST_BASES];
	const tried = await bases.reduce<Promise<{ base: string; result: Attempt } | null>>(async (previous, base) => {
		const found = await previous;
		if (found && !(found.result.status === HTTP_NOT_FOUND && !found.result.answer)) return found;
		return { base, result: await attempt(restUrl(site, base, route), secret, route, body, deps) };
	}, Promise.resolve(null));
	const last = tried?.result;
	if (tried && last?.answer && tried.base !== link.restBase) {
		await db.update(brandWordPressLinks).set({ restBase: tried.base }).where(eq(brandWordPressLinks.brandId, brandId));
	}
	if (!last?.answer) throw new ApplyError("wp-unreachable");
	if (!last.signed) throw new ApplyError("wp-signature");
	if (last.status !== HTTP_OK || !last.answer.ok) throw failure(last);
	return last.answer;
}

function capabilitiesFrom(answer: WordPressAnswer): WordPressCapabilities {
	const flag = (key: string) => answer[key] === true;
	return {
		pluginVersion: typeof answer.version === "string" ? answer.version.slice(0, MAX_VERSION_CHARS) : "",
		homeUrl: typeof answer.home_url === "string" ? answer.home_url.slice(0, MAX_URL_CHARS) : "",
		yoast: flag("yoast"),
		rankMath: flag("rank_math"),
		woocommerce: flag("woocommerce"),
		applyEnabled: flag("apply_enabled"),
		publishAllowed: flag("publish_allowed"),
	};
}

export interface WordPressStatus {
	readonly capabilities: WordPressCapabilities;
	/** The ids of the changes the site still has, so undos made in WordPress show in Mentazia. */
	readonly activeChanges: readonly string[];
}

function activeChangesFrom(answer: WordPressAnswer): string[] {
	return Array.isArray(answer.changes) ? answer.changes.filter((id): id is string => typeof id === "string") : [];
}

/** Asks the extension what it can do; records the answer, or why there was none. */
export async function checkWordPress(brandId: string, deps: WordPressDeps = {}): Promise<WordPressStatus> {
	const now = new Date((deps.now ?? Date.now)());
	try {
		const answer = await callWordPress(brandId, "status", {}, deps);
		const capabilities = capabilitiesFrom(answer);
		const { domain } = await ownedSite(brandId);
		const home = URL.canParse(capabilities.homeUrl) ? new URL(capabilities.homeUrl).hostname : "";
		if (!hostInDomain(home, domain)) throw new ApplyError("domain-mismatch");
		await db
			.update(brandWordPressLinks)
			.set({ status: "connected", capabilities, lastError: null, checkedAt: now })
			.where(eq(brandWordPressLinks.brandId, brandId));
		return { capabilities, activeChanges: activeChangesFrom(answer) };
	} catch (error) {
		const code = error instanceof ApplyError ? error.code : "wp-unreachable";
		await db
			.update(brandWordPressLinks)
			.set({ status: "error", lastError: code, checkedAt: now })
			.where(eq(brandWordPressLinks.brandId, brandId));
		throw error;
	}
}

type WireBuilder<K extends ValidAsset["kind"]> = (
	payload: Extract<ValidAsset, { kind: K }>["payload"],
) => Record<string, unknown>;

const WIRE: { readonly [K in ValidAsset["kind"]]: WireBuilder<K> | null } = {
	jsonld: (payload) => ({ scope: payload.scope, url: payload.url ?? null, json: payload.json }),
	"local-business": (payload) => ({ scope: "site", url: null, json: payload.json }),
	faq: (payload) => ({
		url: payload.url ?? null,
		heading: payload.heading ?? "",
		items: payload.items,
		jsonld: faqJsonLd(payload.items),
	}),
	page: (payload) => ({
		title: payload.title,
		slug: payload.slug,
		html: markdownToHtml(payload.markdown),
		meta_description: payload.metaDescription ?? "",
		jsonld: payload.jsonld ?? [],
		post_type: payload.postType,
	}),
	"page-update": (payload) => ({
		url: payload.url,
		title: payload.title ?? "",
		meta_description: payload.metaDescription ?? "",
		append_html: payload.appendMarkdown ? markdownToHtml(payload.appendMarkdown) : "",
	}),
	meta: (payload) => ({ url: payload.url, title: payload.title ?? "", meta_description: payload.description ?? "" }),
	"llms-txt": (payload) => ({ content: payload.content }),
	"robots-rules": (payload) => ({ allow: payload.allow, disallow: payload.disallow }),
	redirect: (payload) => ({ from: payload.from, to: payload.to, status: payload.status }),
	"product-feed": (payload) => ({ format: payload.format }),
	file: null,
};

export function wordPressSupports(kind: ValidAsset["kind"]): boolean {
	return WIRE[kind] !== null;
}

/** What the extension receives for an asset: Markdown already turned into safe HTML, which WordPress filters again. */
export function wordPressPayload(asset: ValidAsset): Record<string, unknown> {
	// Each builder reads only its own kind's payload; the Record keeps them paired.
	const build = WIRE[asset.kind] as WireBuilder<ValidAsset["kind"]> | null;
	if (!build) throw new ApplyError("unsupported");
	return build(asset.payload as never);
}
