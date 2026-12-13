/**
 * "Connexions du site": Shopify, Webflow, Ghost, GitHub and the signed webhook.
 * Reading is for brand members; connecting, testing, rotating, settings,
 * revoking and publishing are for org admins, and checked again in the library.
 */

import { createServerFn } from "@tanstack/react-start";
import { ApplyError, refreshDriver } from "@workspace/lib/apply";
import {
	CONNECTOR_PLATFORMS,
	type ConnectorView,
	connectConnector,
	connectorHistory,
	listConnectors,
	normalizeShop,
	publishWebflowSite,
	revokeConnector,
	rotateConnector,
	SHOPIFY_LIQUID_SNIPPET,
	shopifyApp,
	startShopifyInstall,
	testConnector,
	updateConnectorSettings,
	WEBHOOK_VERSION,
} from "@workspace/lib/connectors";
import { verifiedDomain } from "@workspace/lib/search-engines/site-ownership";
import { z } from "zod";
import { canManageBrand } from "@/lib/auth/brand-admin";
import { requireBrandAdmin, requireBrandSession } from "@/lib/auth/helpers";
import { takeManualSlot } from "@/lib/manual-slot";

export interface ConnectorEventView {
	readonly id: string;
	readonly platform: string;
	readonly action: string;
	readonly outcome: string;
	readonly detail: string | null;
	readonly createdAt: string;
}

export interface ConnectorsView {
	readonly verified: boolean;
	readonly canManage: boolean;
	readonly connectors: readonly ConnectorView[];
	readonly shopifyOauth: boolean;
	readonly liquidSnippet: string;
	readonly webhookVersion: string;
	readonly history: readonly ConnectorEventView[];
}

const brandInput = z.object({ brandId: z.string().min(1) });
const platformInput = brandInput.extend({ platform: z.enum(CONNECTOR_PLATFORMS) });
const MAX_FIELD = 4_000;
const MAX_KEY = 64;
const MAX_SHOP_INPUT = 200;
const record = z.record(z.string().max(MAX_KEY), z.union([z.string().max(MAX_FIELD), z.boolean()]));
const TEST_GAP_MS = 10_000;
const CONNECT_GAP_MS = 5_000;
const PUBLISH_GAP_MS = 60_000;
const HISTORY_SHOWN = 30;

export const getConnectorsFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<ConnectorsView> => {
		const session = await requireBrandSession(data.brandId);
		const [connectors, canManage, domain, history] = await Promise.all([
			listConnectors(data.brandId),
			canManageBrand(session.user.id, data.brandId),
			verifiedDomain(data.brandId),
			connectorHistory(data.brandId, HISTORY_SHOWN),
		]);
		return {
			verified: Boolean(domain),
			canManage,
			connectors,
			shopifyOauth: shopifyApp() !== null,
			liquidSnippet: SHOPIFY_LIQUID_SNIPPET,
			webhookVersion: WEBHOOK_VERSION,
			history: history.map((event) => ({
				id: event.id,
				platform: event.platform,
				action: event.action,
				outcome: event.outcome,
				detail: event.detail,
				createdAt: event.createdAt.toISOString(),
			})),
		};
	});

export const connectConnectorFn = createServerFn({ method: "POST" })
	.validator(platformInput.extend({ settings: record, credentials: record }))
	.handler(async ({ data }) => {
		const session = await requireBrandAdmin(data.brandId);
		takeManualSlot(`connector-connect:${data.brandId}:${data.platform}`, CONNECT_GAP_MS);
		const settings =
			data.platform === "shopify"
				? { ...data.settings, shop: normalizeShop(String(data.settings.shop ?? "")) ?? "" }
				: data.settings;
		return connectConnector(
			data.brandId,
			{ platform: data.platform, settings, credentials: data.credentials },
			session.user.id,
		);
	});

export const testConnectorFn = createServerFn({ method: "POST" })
	.validator(platformInput)
	.handler(async ({ data }): Promise<{ connector: ConnectorView; undoneOnSite: number }> => {
		const session = await requireBrandAdmin(data.brandId);
		takeManualSlot(`connector-test:${data.brandId}:${data.platform}`, TEST_GAP_MS);
		const connector = await testConnector(data.brandId, data.platform, session.user.id);
		const gone = connector.status === "connected" ? await refreshDriver(data.brandId, data.platform) : [];
		return { connector, undoneOnSite: gone.length };
	});

/** Where the credentials go may change only here, with the credentials typed again. */
export const rotateConnectorFn = createServerFn({ method: "POST" })
	.validator(platformInput.extend({ credentials: record, settings: record.optional() }))
	.handler(async ({ data }) => {
		const session = await requireBrandAdmin(data.brandId);
		takeManualSlot(`connector-connect:${data.brandId}:${data.platform}`, CONNECT_GAP_MS);
		const endpoint = data.settings ?? {};
		const shop =
			data.platform === "shopify" && endpoint.shop !== undefined ? normalizeShop(String(endpoint.shop)) : null;
		return rotateConnector(
			data.brandId,
			data.platform,
			data.credentials,
			session.user.id,
			{},
			shop === null ? endpoint : { ...endpoint, shop },
		);
	});

export const updateConnectorSettingsFn = createServerFn({ method: "POST" })
	.validator(platformInput.extend({ settings: record }))
	.handler(async ({ data }) => {
		const session = await requireBrandAdmin(data.brandId);
		takeManualSlot(`connector-test:${data.brandId}:${data.platform}`, CONNECT_GAP_MS);
		return updateConnectorSettings(data.brandId, data.platform, data.settings, session.user.id);
	});

export const revokeConnectorFn = createServerFn({ method: "POST" })
	.validator(platformInput)
	.handler(async ({ data }) => {
		const session = await requireBrandAdmin(data.brandId);
		await revokeConnector(data.brandId, data.platform, session.user.id);
		return { ok: true };
	});

export const publishWebflowFn = createServerFn({ method: "POST" })
	.validator(brandInput.extend({ confirm: z.literal(true) }))
	.handler(async ({ data }) => {
		const session = await requireBrandAdmin(data.brandId);
		takeManualSlot(`webflow-publish:${data.brandId}`, PUBLISH_GAP_MS);
		await publishWebflowSite(data.brandId, session.user.id);
		return { ok: true };
	});

// The page to come back to after Shopify; only an in-app path, so the callback cannot redirect elsewhere.
// Matches "/app/org/acme/brand/b1/applied"; rejects "//evil.test", "https://evil.test".
// https://regex101.com/?flavor=javascript&regex=%5E%5C%2Fapp%5C%2F%5BA-Za-z0-9%2F_-%5D%7B1%2C200%7D%24&flags=gm&testString=%2Fapp%2Forg%2Facme%2Fbrand%2Fb1%2Fapplied%0A%2F%2Fevil.test
const RETURN_PATH = /^\/app\/[A-Za-z0-9/_-]{1,200}$/;

export const startShopifyOauthFn = createServerFn({ method: "POST" })
	.validator(brandInput.extend({ shop: z.string().max(MAX_SHOP_INPUT), returnPath: z.string().regex(RETURN_PATH) }))
	.handler(async ({ data }): Promise<{ url: string }> => {
		const session = await requireBrandAdmin(data.brandId);
		if (!(await verifiedDomain(data.brandId))) throw new ApplyError("unverified");
		const shop = normalizeShop(data.shop);
		if (!shop) throw new ApplyError("invalid", { detail: "shop" });
		takeManualSlot(`shopify-oauth:${data.brandId}`, CONNECT_GAP_MS);
		const url = await startShopifyInstall({
			brandId: data.brandId,
			actorUserId: session.user.id,
			shop,
			returnPath: data.returnPath,
		});
		return { url };
	});
