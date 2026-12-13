/**
 * One-click Shopify connection through Mentazia's public app (authorization
 * code grant with expiring offline tokens). The callback is trusted only when
 * Shopify's HMAC is right, the shop is a *.myshopify.com host, and the state is
 * the single-use, ten-minute one we gave to that very person for that brand.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, lt } from "drizzle-orm";
import { ApplyError } from "../apply/errors";
import { appUrl } from "../apply/hosted";
import { db } from "../db/db";
import { connectorOauthStates } from "../db/schema-cms";
import { getCredential } from "../secrets";
import type { HttpOptions } from "./http";
import { SHOP_DOMAIN, SHOPIFY_SCOPES, tokenRequest } from "./shopify";

const STATE_BYTES = 32;
const STATE_TTL_MS = 600_000;
const MAX_CALLBACK_AGE_SECONDS = 86_400;
const MS_PER_SECOND = 1000;
export const SHOPIFY_CALLBACK_PATH = "/api/connectors/shopify/callback";

export type OauthRefusal = "not-configured" | "hmac" | "shop" | "state" | "expired" | "user" | "scope";

export class OauthError extends Error {
	constructor(public readonly reason: OauthRefusal) {
		super(reason);
	}
}

export function shopifyApp(): { key: string; secret: string } | null {
	const key = getCredential("SHOPIFY_API_KEY");
	const secret = getCredential("SHOPIFY_API_SECRET");
	return key && secret ? { key, secret } : null;
}

function hashState(state: string): string {
	return createHash("sha256").update(state).digest("hex");
}

/** Shopify's message: every parameter but hmac, sorted, joined as key=value with "&". */
export function shopifyHmacMessage(params: URLSearchParams): string {
	return [...params.entries()]
		.filter(([key]) => key !== "hmac")
		.sort(([a], [b]) => (a < b ? -1 : Number(a > b)))
		.map(([key, value]) => `${key}=${value}`)
		.join("&");
}

export function verifyShopifyHmac(params: URLSearchParams, secret: string): boolean {
	const given = params.get("hmac") ?? "";
	const expected = createHmac("sha256", secret).update(shopifyHmacMessage(params)).digest("hex");
	const left = Buffer.from(given, "utf8");
	const right = Buffer.from(expected, "utf8");
	return left.length === right.length && timingSafeEqual(left, right);
}

export function redirectUri(): string {
	return `${appUrl()}${SHOPIFY_CALLBACK_PATH}`;
}

/** Where to send the merchant to approve the app; the state is stored hashed, for this person and brand only. */
export async function startShopifyInstall(input: {
	brandId: string;
	actorUserId: string;
	shop: string;
	returnPath: string;
	now?: number;
}): Promise<string> {
	const app = shopifyApp();
	if (!app) throw new OauthError("not-configured");
	if (!SHOP_DOMAIN.test(input.shop)) throw new OauthError("shop");
	const now = input.now ?? Date.now();
	const state = randomBytes(STATE_BYTES).toString("base64url");
	await db.delete(connectorOauthStates).where(lt(connectorOauthStates.expiresAt, new Date(now)));
	await db.insert(connectorOauthStates).values({
		stateHash: hashState(state),
		brandId: input.brandId,
		platform: "shopify",
		shop: input.shop,
		actorUserId: input.actorUserId,
		returnPath: input.returnPath,
		expiresAt: new Date(now + STATE_TTL_MS),
	});
	const url = new URL(`https://${input.shop}/admin/oauth/authorize`);
	url.searchParams.set("client_id", app.key);
	url.searchParams.set("scope", SHOPIFY_SCOPES.join(","));
	url.searchParams.set("redirect_uri", redirectUri());
	url.searchParams.set("state", state);
	return url.toString();
}

export interface ShopifyGrant {
	readonly brandId: string;
	readonly actorUserId: string;
	readonly shop: string;
	readonly returnPath: string;
	readonly accessToken: string;
	readonly refreshToken: string | null;
	readonly accessExpiresAt: Date | null;
	readonly scopes: string[];
}

function grantedScopes(scope: string): string[] {
	return scope
		.split(",")
		.map((item) => item.trim())
		.filter(Boolean);
}

/** A write scope covers its read scope; anything less than what we asked for is refused. */
export function missingScopes(granted: readonly string[]): string[] {
	return SHOPIFY_SCOPES.filter((scope) => !granted.includes(scope));
}

/** The shop, once the callback's HMAC, shop host and timestamp are right. */
function checkedCallback(params: URLSearchParams, secret: string, now: number): string {
	if (!verifyShopifyHmac(params, secret)) throw new OauthError("hmac");
	const shop = params.get("shop") ?? "";
	if (!SHOP_DOMAIN.test(shop)) throw new OauthError("shop");
	const timestamp = Number(params.get("timestamp"));
	if (!Number.isFinite(timestamp) || Math.abs(now / MS_PER_SECOND - timestamp) > MAX_CALLBACK_AGE_SECONDS) {
		throw new OauthError("expired");
	}
	return shop;
}

async function takeState(state: string): Promise<typeof connectorOauthStates.$inferSelect | null> {
	const [row] = await db
		.delete(connectorOauthStates)
		.where(and(eq(connectorOauthStates.stateHash, hashState(state)), eq(connectorOauthStates.platform, "shopify")))
		.returning();
	return row ?? null;
}

/**
 * Checks the callback, then trades the code for an expiring offline token.
 * `sessionUserId` is whoever is signed in on this browser: it must be the person
 * who started the install, so a link sent by someone else cannot attach a store.
 */
export async function finishShopifyInstall(
	params: URLSearchParams,
	sessionUserId: string | null,
	http: HttpOptions = {},
): Promise<ShopifyGrant> {
	const app = shopifyApp();
	if (!app) throw new OauthError("not-configured");
	const now = (http.now ?? Date.now)();
	const shop = checkedCallback(params, app.secret, now);
	const row = await takeState(params.get("state") ?? "");
	if (!row || row.shop !== shop) throw new OauthError("state");
	if (row.expiresAt.getTime() < now) throw new OauthError("expired");
	if (row.actorUserId !== sessionUserId) throw new OauthError("user");
	const code = params.get("code") ?? "";
	if (!code) throw new OauthError("state");
	const answer = await tokenExchange(shop, app, code, http);
	if (missingScopes(answer.scopes).length) throw new OauthError("scope");
	return {
		brandId: row.brandId,
		actorUserId: row.actorUserId,
		shop,
		returnPath: row.returnPath,
		accessToken: answer.accessToken,
		refreshToken: answer.refreshToken,
		accessExpiresAt: answer.expiresIn ? new Date(now + answer.expiresIn * MS_PER_SECOND) : null,
		scopes: answer.scopes,
	};
}

async function tokenExchange(
	shop: string,
	app: { key: string; secret: string },
	code: string,
	http: HttpOptions,
): Promise<{ accessToken: string; refreshToken: string | null; expiresIn: number | null; scopes: string[] }> {
	try {
		const answer = await tokenRequest(
			shop,
			{ client_id: app.key, client_secret: app.secret, code, expiring: "1" },
			{ ...http },
		);
		return { ...answer, scopes: grantedScopes(answer.scope) };
	} catch (error) {
		if (error instanceof ApplyError) throw error;
		throw new ApplyError("connector-auth", { cause: error });
	}
}

/** Shopify's webhook signature: base64 HMAC-SHA256 of the raw body with the app's secret. */
export function verifyShopifyWebhook(rawBody: string, signature: string | null, secret: string): boolean {
	const expected = Buffer.from(createHmac("sha256", secret).update(rawBody, "utf8").digest("base64"), "utf8");
	const given = Buffer.from(signature ?? "", "utf8");
	return expected.length === given.length && timingSafeEqual(expected, given);
}

/** The topics our public app subscribes to: uninstall, and the three privacy ones every public app must answer. */
export const SHOPIFY_WEBHOOK_TOPICS = [
	"app/uninstalled",
	"customers/data_request",
	"customers/redact",
	"shop/redact",
] as const;
