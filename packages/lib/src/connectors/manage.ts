/**
 * Connecting a brand's CMS or shop: credentials checked against the platform
 * before they are kept (sealed), a test that records which permissions really
 * work, rotation (the new credentials replace the old only once they work),
 * settings, revocation, and a log of each of these steps. Admins only.
 */

import { and, desc, eq, sql } from "drizzle-orm";
import { ApplyError } from "../apply/errors";
import { assertApplyAdmin } from "../apply/service";
import { db } from "../db/db";
import {
	type BrandConnector,
	brandConnectors,
	type ConnectorAuth,
	type ConnectorCapabilities,
	type ConnectorEvent,
	type ConnectorPlatform,
	connectorEvents,
} from "../db/schema-cms";
import { verifiedDomain } from "../search-engines/site-ownership";
import {
	type ConnectorDefinition,
	connectorRow,
	makeSession,
	openCredentials,
	openSession,
	readSettings,
	sealCredentials,
} from "./core";
import { ghostConnector } from "./ghost";
import { githubConnector } from "./github";
import type { HttpOptions } from "./http";
import { shopifyConnector } from "./shopify";
import type { ShopifyGrant } from "./shopify-oauth";
import { publishWebflow, webflowConnector } from "./webflow";
import { newWebhookSecret, webhookConnector } from "./webhook";

export const CONNECTOR_PLATFORMS = [
	"shopify",
	"webflow",
	"ghost",
	"github",
	"webhook",
] as const satisfies readonly ConnectorPlatform[];

// Each definition is typed by its own settings and credentials; this table only routes by platform.
export const CONNECTORS = {
	shopify: shopifyConnector,
	webflow: webflowConnector,
	ghost: ghostConnector,
	github: githubConnector,
	webhook: webhookConnector,
} as unknown as Readonly<
	Record<ConnectorPlatform, ConnectorDefinition<Record<string, unknown>, Record<string, unknown>>>
>;

const MAX_EVENTS = 100;
const MAX_DETAIL_CHARS = 500;

export interface ConnectorView {
	readonly platform: ConnectorPlatform;
	readonly auth: ConnectorAuth;
	readonly status: BrandConnector["status"];
	readonly hint: string;
	/** Never secret: store, site, repository, folders, direct publishing. */
	readonly settings: Record<string, string | boolean>;
	readonly capabilities: ConnectorCapabilities | null;
	readonly lastError: string | null;
	readonly checkedAt: string | null;
	readonly rotatedAt: string | null;
	readonly accessExpiresAt: string | null;
}

function viewOf(row: BrandConnector): ConnectorView {
	return {
		platform: row.platform,
		auth: row.auth,
		status: row.status,
		hint: row.credentialsHint,
		settings: Object.fromEntries(
			Object.entries(row.settings).filter(
				(entry): entry is [string, string | boolean] => typeof entry[1] === "string" || typeof entry[1] === "boolean",
			),
		),
		capabilities: row.capabilities,
		lastError: row.lastError,
		checkedAt: row.checkedAt?.toISOString() ?? null,
		rotatedAt: row.rotatedAt?.toISOString() ?? null,
		accessExpiresAt: row.accessExpiresAt?.toISOString() ?? null,
	};
}

export async function listConnectors(brandId: string): Promise<ConnectorView[]> {
	const rows = await db.select().from(brandConnectors).where(eq(brandConnectors.brandId, brandId));
	return rows.map(viewOf);
}

export async function logConnectorEvent(values: typeof connectorEvents.$inferInsert): Promise<void> {
	await db.insert(connectorEvents).values({ ...values, detail: values.detail?.slice(0, MAX_DETAIL_CHARS) ?? null });
}

export async function connectorHistory(brandId: string, limit = MAX_EVENTS): Promise<ConnectorEvent[]> {
	return db
		.select()
		.from(connectorEvents)
		.where(eq(connectorEvents.brandId, brandId))
		.orderBy(desc(connectorEvents.createdAt))
		.limit(Math.min(Math.max(1, limit), MAX_EVENTS));
}

function failureCode(error: unknown): string {
	return error instanceof ApplyError ? error.code : "connector-unreachable";
}

function domainOk(capabilities: ConnectorCapabilities): boolean {
	return capabilities.checks.find((check) => check.key === "domain")?.ok !== false;
}

async function requireDomain(brandId: string): Promise<string> {
	const domain = await verifiedDomain(brandId);
	if (!domain) throw new ApplyError("unverified");
	return domain;
}

interface Candidate {
	readonly settings: Record<string, unknown>;
	readonly credentials: Record<string, unknown>;
	readonly accessExpiresAt: Date | null;
}

/** Tests credentials that are not stored yet; returns what the platform said and the credentials as refreshed. */
async function trial(
	definition: ConnectorDefinition<Record<string, unknown>, Record<string, unknown>>,
	brandId: string,
	candidate: Candidate,
	http: HttpOptions,
): Promise<{
	capabilities: ConnectorCapabilities;
	credentials: Record<string, unknown>;
	accessExpiresAt: Date | null;
}> {
	const session = makeSession(definition, {
		brandId,
		domain: await requireDomain(brandId),
		settings: candidate.settings,
		credentials: candidate.credentials,
		accessExpiresAt: candidate.accessExpiresAt,
		http,
		persist: false,
	});
	const capabilities = await definition.test(session);
	return { capabilities, credentials: session.credentials, accessExpiresAt: session.accessExpiresAt };
}

function parseInput(
	definition: ConnectorDefinition<Record<string, unknown>, Record<string, unknown>>,
	settings: unknown,
	credentials: unknown,
): { settings: Record<string, unknown>; credentials: Record<string, unknown> } {
	const parsedSettings = definition.settingsSchema.safeParse(settings);
	if (!parsedSettings.success) throw new ApplyError("invalid", { detail: "settings" });
	const parsedCredentials = definition.credentialsSchema.safeParse(credentials);
	if (!parsedCredentials.success) throw new ApplyError("invalid", { detail: "credentials" });
	return { settings: parsedSettings.data, credentials: parsedCredentials.data };
}

async function store(
	brandId: string,
	platform: ConnectorPlatform,
	values: {
		auth: ConnectorAuth;
		settings: Record<string, unknown>;
		credentials: Record<string, unknown>;
		accessExpiresAt: Date | null;
		capabilities: ConnectorCapabilities;
		actorUserId: string;
		rotated: boolean;
	},
): Promise<ConnectorView> {
	const definition = CONNECTORS[platform];
	const now = new Date();
	const ok = domainOk(values.capabilities);
	const row = {
		auth: values.auth,
		status: ok ? ("connected" as const) : ("error" as const),
		credentialsSealed: sealCredentials(values.credentials),
		credentialsHint: definition.hint(values.credentials),
		accessExpiresAt: values.accessExpiresAt,
		settings: values.settings,
		capabilities: values.capabilities,
		lastError: ok ? null : "domain-mismatch",
		checkedAt: now,
		...(values.rotated ? { rotatedAt: now } : {}),
	};
	const [saved] = await db
		.insert(brandConnectors)
		.values({ brandId, platform, createdByUserId: values.actorUserId, ...row })
		.onConflictDoUpdate({ target: [brandConnectors.brandId, brandConnectors.platform], set: row })
		.returning();
	if (!saved) throw new ApplyError("not-found");
	return viewOf(saved);
}

export interface ConnectInput {
	readonly platform: ConnectorPlatform;
	readonly auth?: ConnectorAuth;
	readonly settings: Record<string, unknown>;
	readonly credentials: Record<string, unknown>;
}

/** Shown once: the webhook signing secret Mentazia made, which the receiver must keep. */
export interface ConnectResult {
	readonly connector: ConnectorView;
	readonly secret: string | null;
}

/**
 * Connects (or reconnects) a platform. Nothing is stored unless the platform
 * accepted the credentials; a store on another domain is kept but cannot write.
 */
export async function connectConnector(
	brandId: string,
	input: ConnectInput,
	actorUserId: string,
	http: HttpOptions = {},
): Promise<ConnectResult> {
	await assertApplyAdmin(actorUserId, brandId);
	const definition = CONNECTORS[input.platform];
	const secret = input.platform === "webhook" ? newWebhookSecret() : null;
	const parsed = parseInput(definition, input.settings, secret ? { secret } : input.credentials);
	const auth: ConnectorAuth = input.platform === "shopify" ? (parsed.credentials.kind as ConnectorAuth) : "token";
	try {
		const tried = await trial(definition, brandId, { ...parsed, accessExpiresAt: null }, http);
		const connector = await store(brandId, input.platform, {
			auth,
			settings: parsed.settings,
			credentials: tried.credentials,
			accessExpiresAt: tried.accessExpiresAt,
			capabilities: tried.capabilities,
			actorUserId,
			rotated: false,
		});
		await logConnectorEvent({
			brandId,
			platform: input.platform,
			action: "connect",
			outcome: "ok",
			actorUserId,
			detail: connector.lastError,
		});
		return { connector, secret };
	} catch (error) {
		await logConnectorEvent({
			brandId,
			platform: input.platform,
			action: "connect",
			outcome: "failed",
			actorUserId,
			detail: failureCode(error),
		});
		throw error;
	}
}

/** Keeps the store connected by our public Shopify app, after the OAuth callback was checked. */
export async function saveShopifyGrant(grant: ShopifyGrant, http: HttpOptions = {}): Promise<ConnectorView> {
	await assertApplyAdmin(grant.actorUserId, grant.brandId);
	const definition = CONNECTORS.shopify;
	const current = await connectorRow(grant.brandId, "shopify");
	const settings = { ...(current?.settings ?? {}), shop: grant.shop };
	const credentials = { kind: "oauth", accessToken: grant.accessToken, refreshToken: grant.refreshToken ?? undefined };
	const parsed = parseInput(definition, settings, credentials);
	try {
		const tried = await trial(definition, grant.brandId, { ...parsed, accessExpiresAt: grant.accessExpiresAt }, http);
		const connector = await store(grant.brandId, "shopify", {
			auth: "oauth",
			settings: parsed.settings,
			credentials: tried.credentials,
			accessExpiresAt: tried.accessExpiresAt,
			capabilities: tried.capabilities,
			actorUserId: grant.actorUserId,
			rotated: Boolean(current),
		});
		await logConnectorEvent({
			brandId: grant.brandId,
			platform: "shopify",
			action: "connect",
			outcome: "ok",
			actorUserId: grant.actorUserId,
			detail: "oauth",
		});
		return connector;
	} catch (error) {
		await logConnectorEvent({
			brandId: grant.brandId,
			platform: "shopify",
			action: "connect",
			outcome: "failed",
			actorUserId: grant.actorUserId,
			detail: failureCode(error),
		});
		throw error;
	}
}

async function existing(brandId: string, platform: ConnectorPlatform): Promise<BrandConnector> {
	const row = await connectorRow(brandId, platform);
	if (!row) throw new ApplyError("not-connected");
	return row;
}

/** Asks the platform again what the stored credentials can do; the result is what the page shows. */
export async function testConnector(
	brandId: string,
	platform: ConnectorPlatform,
	actorUserId: string,
	http: HttpOptions = {},
): Promise<ConnectorView> {
	await assertApplyAdmin(actorUserId, brandId);
	const row = await existing(brandId, platform);
	const definition = CONNECTORS[platform];
	try {
		const session = makeSession(definition, {
			brandId,
			domain: await requireDomain(brandId),
			settings: readSettings(definition, row.settings),
			credentials: openCredentials(definition, row.credentialsSealed),
			accessExpiresAt: row.accessExpiresAt,
			http,
			persist: true,
		});
		const capabilities = await definition.test(session);
		const ok = domainOk(capabilities);
		const [saved] = await db
			.update(brandConnectors)
			.set({
				status: ok ? "connected" : "error",
				capabilities,
				lastError: ok ? null : "domain-mismatch",
				checkedAt: new Date(),
			})
			.where(and(eq(brandConnectors.brandId, brandId), eq(brandConnectors.platform, platform)))
			.returning();
		await logConnectorEvent({
			brandId,
			platform,
			action: "test",
			outcome: ok ? "ok" : "failed",
			actorUserId,
			detail: ok ? null : "domain-mismatch",
		});
		return viewOf(saved ?? row);
	} catch (error) {
		await db
			.update(brandConnectors)
			.set({ status: "error", lastError: failureCode(error), checkedAt: new Date() })
			.where(and(eq(brandConnectors.brandId, brandId), eq(brandConnectors.platform, platform)));
		await logConnectorEvent({
			brandId,
			platform,
			action: "test",
			outcome: "failed",
			actorUserId,
			detail: failureCode(error),
		});
		throw error;
	}
}

/**
 * Replaces the credentials. The new ones must work first; for the webhook, a
 * new signing secret is made and shown once, and the old one stops at once.
 */
export async function rotateConnector(
	brandId: string,
	platform: ConnectorPlatform,
	credentials: Record<string, unknown>,
	actorUserId: string,
	http: HttpOptions = {},
	endpoint: Record<string, unknown> = {},
): Promise<ConnectResult> {
	await assertApplyAdmin(actorUserId, brandId);
	const row = await existing(brandId, platform);
	const definition = CONNECTORS[platform];
	const allowed = definition.endpointSettings ?? [];
	if (Object.keys(endpoint).some((key) => !allowed.includes(key)))
		throw new ApplyError("invalid", { detail: "settings" });
	const secret = platform === "webhook" ? newWebhookSecret() : null;
	const parsed = parseInput(definition, { ...row.settings, ...endpoint }, secret ? { secret } : credentials);
	try {
		const tried = secret
			? {
					capabilities: row.capabilities ?? { name: "", url: "", scopes: [], checks: [] },
					credentials: parsed.credentials,
					accessExpiresAt: null,
				}
			: await trial(definition, brandId, { ...parsed, accessExpiresAt: null }, http);
		const auth: ConnectorAuth = platform === "shopify" ? (parsed.credentials.kind as ConnectorAuth) : row.auth;
		const connector = await store(brandId, platform, {
			auth,
			settings: parsed.settings,
			credentials: tried.credentials,
			accessExpiresAt: tried.accessExpiresAt,
			capabilities: tried.capabilities,
			actorUserId,
			rotated: true,
		});
		await logConnectorEvent({ brandId, platform, action: "rotate", outcome: "ok", actorUserId });
		return { connector, secret };
	} catch (error) {
		await logConnectorEvent({
			brandId,
			platform,
			action: "rotate",
			outcome: "failed",
			actorUserId,
			detail: failureCode(error),
		});
		throw error;
	}
}

/**
 * Changes what is not secret (folders, collection, direct publishing), then
 * tests again. Where the credentials are sent (store, Ghost or webhook address)
 * changes only with the credentials typed again, through rotateConnector.
 */
export async function updateConnectorSettings(
	brandId: string,
	platform: ConnectorPlatform,
	patch: Record<string, unknown>,
	actorUserId: string,
	http: HttpOptions = {},
): Promise<ConnectorView> {
	await assertApplyAdmin(actorUserId, brandId);
	const row = await existing(brandId, platform);
	const definition = CONNECTORS[platform];
	const moved = (definition.endpointSettings ?? []).some((key) => key in patch && patch[key] !== row.settings[key]);
	if (moved) throw new ApplyError("connector-reauth");
	const settings = readSettings(definition, { ...row.settings, ...patch });
	await db
		.update(brandConnectors)
		.set({ settings })
		.where(and(eq(brandConnectors.brandId, brandId), eq(brandConnectors.platform, platform)));
	await logConnectorEvent({
		brandId,
		platform,
		action: "settings",
		outcome: "ok",
		actorUserId,
		detail: Object.keys(patch).join(","),
	});
	return testConnector(brandId, platform, actorUserId, http);
}

/**
 * Forgets the credentials. Changes already applied stay on the site; the token
 * itself must also be revoked on the platform, which the page explains.
 */
export async function revokeConnector(
	brandId: string,
	platform: ConnectorPlatform,
	actorUserId: string,
): Promise<void> {
	await assertApplyAdmin(actorUserId, brandId);
	await db
		.delete(brandConnectors)
		.where(and(eq(brandConnectors.brandId, brandId), eq(brandConnectors.platform, platform)));
	await logConnectorEvent({ brandId, platform, action: "revoke", outcome: "ok", actorUserId });
}

/** Publishes the Webflow site, only on an admin's explicit request. */
export async function publishWebflowSite(brandId: string, actorUserId: string, http: HttpOptions = {}): Promise<void> {
	await assertApplyAdmin(actorUserId, brandId);
	try {
		await publishWebflow(await openSession(webflowConnector, brandId, http));
		await logConnectorEvent({ brandId, platform: "webflow", action: "publish", outcome: "ok", actorUserId });
	} catch (error) {
		await logConnectorEvent({
			brandId,
			platform: "webflow",
			action: "publish",
			outcome: "failed",
			actorUserId,
			detail: failureCode(error),
		});
		throw error;
	}
}

/**
 * The store uninstalled our app or asked to be forgotten: every brand's link to
 * it goes (credentials included). Mentazia keeps no Shopify customer data.
 */
export async function forgetShop(shop: string, reason: string): Promise<number> {
	const rows = await db
		.delete(brandConnectors)
		.where(and(eq(brandConnectors.platform, "shopify"), sql`${brandConnectors.settings}->>'shop' = ${shop}`))
		.returning({ brandId: brandConnectors.brandId });
	await Promise.all(
		rows.map((row) =>
			logConnectorEvent({
				brandId: row.brandId,
				platform: "shopify",
				action: "revoke",
				outcome: "ok",
				actorUserId: null,
				detail: reason,
			}),
		),
	);
	return rows.length;
}
