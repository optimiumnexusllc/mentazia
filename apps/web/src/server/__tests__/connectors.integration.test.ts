import { createHmac, randomUUID } from "node:crypto";
import type { HopRequest, HopResponse } from "@workspace/lib/apply";
import { db } from "@workspace/lib/db/db";
import { member, user } from "@workspace/lib/db/schema";
import { applyEvents } from "@workspace/lib/db/schema-apply";
import { brandConnectors, connectorEvents, connectorOauthStates } from "@workspace/lib/db/schema-cms";
import { geoKitAssets } from "@workspace/lib/db/schema-kit";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("BETTER_AUTH_SECRET", "integration-secret-for-sealing-0123456789");
vi.stubEnv("SHOPIFY_API_KEY", "app-key");
vi.stubEnv("SHOPIFY_API_SECRET", "app-secret");

const { createBrand, deleteBrand } = await import("@/test/integration/stats-fixtures");
const ownership = await import("@workspace/lib/search-engines/site-ownership");
const apply = await import("@workspace/lib/apply");
const connectors = await import("@workspace/lib/connectors");
const { shopifyWebhookResponse } = await import("@/server/shopify-routes");

const SITE = "https://www.acme.example";
const SHOP = "acme.myshopify.com";
const TOKEN = "shpat_integration_0123456789";
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const COST = { requestedQueryCost: 1, throttleStatus: { currentlyAvailable: 1000, restoreRate: 100 } } as const;
const HOUR_SECONDS = 3600;
const NOW_SECONDS = () => String(Math.floor(Date.now() / Number("1e3")));

interface Store {
	titleTag: string | null;
	primaryHost: string;
	pages: Map<string, { handle: string; isPublished: boolean }>;
	queries: string[];
}

/** A Shopify store answering the Admin GraphQL API, and its token endpoint. */
function fakeShopify(): { store: Store; transport: (url: URL, init: HopRequest) => Promise<HopResponse> } {
	const store: Store = { titleTag: "Ancien titre", primaryHost: "www.acme.example", pages: new Map(), queries: [] };
	const reply = (data: unknown): HopResponse => ({
		status: HTTP_OK,
		headers: new Headers(),
		body: JSON.stringify({ data, extensions: { cost: COST } }),
	});
	const routes: [string, (vars: Record<string, unknown>) => HopResponse][] = [
		[
			"currentAppInstallation",
			() =>
				reply({
					shop: { name: "Acme", primaryDomain: { host: store.primaryHost, url: `https://${store.primaryHost}` } },
					currentAppInstallation: {
						accessScopes: ["write_content", "write_products", "write_online_store_navigation"].map((handle) => ({
							handle,
						})),
					},
				}),
		],
		["blogs(first", () => reply({ blogs: { nodes: [{ id: "gid://shopify/Blog/1", title: "News", handle: "news" }] } })],
		[
			"shop {",
			() =>
				reply({
					shop: {
						id: "gid://shopify/Shop/1",
						name: "Acme",
						primaryDomain: { host: store.primaryHost, url: SITE },
						jsonld: null,
					},
				}),
		],
		[
			"products(first",
			() =>
				reply({
					items: {
						nodes: [
							{
								id: "gid://shopify/Product/1",
								handle: "chaussure",
								body: "<p>Chaussure</p>",
								titleTag: store.titleTag === null ? null : { value: store.titleTag, type: "single_line_text_field" },
								descriptionTag: null,
								jsonld: null,
							},
						],
					},
				}),
		],
		[
			"metafieldsSet",
			(vars) => {
				const field = (vars.metafields as Record<string, unknown>[])[0] ?? {};
				if (field.key === "title_tag") store.titleTag = String(field.value);
				return reply({ metafieldsSet: { metafields: [{ id: "m" }], userErrors: [] } });
			},
		],
		[
			"metafieldsDelete",
			() => {
				store.titleTag = null;
				return reply({ metafieldsDelete: { deletedMetafields: [], userErrors: [] } });
			},
		],
		[
			'metafield(namespace: "global", key: $key)',
			() => reply({ node: { metafield: store.titleTag === null ? null : { value: store.titleTag } } }),
		],
		[
			"pageCreate",
			(vars) => {
				const page = vars.page as { handle: string; isPublished: boolean };
				store.pages.set("gid://shopify/Page/7", page);
				return reply({ pageCreate: { page: { id: "gid://shopify/Page/7", handle: page.handle }, userErrors: [] } });
			},
		],
		[
			"pageDelete",
			(vars) => {
				store.pages.delete(String(vars.id));
				return reply({ pageDelete: { deletedPageId: vars.id, userErrors: [] } });
			},
		],
	];
	const transport = async (url: URL, init: HopRequest): Promise<HopResponse> => {
		if (url.hostname !== SHOP) throw new Error(`unexpected host ${url.hostname}`);
		if (url.pathname === "/admin/oauth/access_token") {
			return {
				status: HTTP_OK,
				headers: new Headers(),
				body: JSON.stringify({
					access_token: "oauth-access",
					refresh_token: "oauth-refresh",
					expires_in: HOUR_SECONDS,
					scope: "write_content,write_products,write_online_store_navigation",
				}),
			};
		}
		if (init.headers["x-shopify-access-token"] === "revoked")
			return { status: HTTP_UNAUTHORIZED, headers: new Headers(), body: "{}" };
		const body = JSON.parse(init.body ?? "{}") as { query: string; variables?: Record<string, unknown> };
		store.queries.push(body.query);
		const route = routes.find(([needle]) => body.query.includes(needle));
		if (!route) throw new Error(`unexpected query ${body.query}`);
		return route[1](body.variables ?? {});
	};
	return { store, transport };
}

let brandId: string;
let unverifiedBrand: string;
let admin: string;
let viewer: string;
const shop = fakeShopify();
const http = { transport: shop.transport, sleep: async () => undefined };
const deps = { transport: shop.transport, sleep: async () => undefined, verify: { fetchPage: async () => null } };

async function addMember(organizationId: string, role: string): Promise<string> {
	const id = `user-${randomUUID()}`;
	await db.insert(user).values({ id, name: id, email: `${id}@example.test` });
	await db.insert(member).values({ id: `m-${id}`, organizationId, userId: id, role, createdAt: new Date() });
	return id;
}

async function addAsset(brand: string, kind: string, payload: Record<string, unknown>): Promise<string> {
	const [row] = await db
		.insert(geoKitAssets)
		.values({ brandId: brand, recommendationKey: `rec-${kind}`, kind: kind as never, title: `Asset ${kind}`, payload })
		.returning({ id: geoKitAssets.id });
	if (!row) throw new Error("asset");
	return row.id;
}

async function connectorRowOf(brand: string) {
	const [row] = await db
		.select()
		.from(brandConnectors)
		.where(and(eq(brandConnectors.brandId, brand), eq(brandConnectors.platform, "shopify")));
	return row;
}

beforeAll(async () => {
	brandId = await createBrand({ name: "Acme", website: SITE });
	unverifiedBrand = await createBrand({ name: "Other", website: "https://other.example" });
	admin = await addMember(brandId, "admin");
	viewer = await addMember(brandId, "member");
	await db
		.insert(member)
		.values({
			id: `m2-${admin}`,
			organizationId: unverifiedBrand,
			userId: admin,
			role: "admin",
			createdAt: new Date(),
		});
	const { token } = await ownership.siteVerification(brandId);
	await ownership.verifySite(brandId, {
		resolveTxt: async () => [[`mentazia-site-verification=${token}`]],
		fetchPage: async () => null,
	});
});

afterAll(async () => {
	const brandIds = [brandId, unverifiedBrand];
	await db.delete(applyEvents).where(inArray(applyEvents.brandId, brandIds));
	await db.delete(geoKitAssets).where(inArray(geoKitAssets.brandId, brandIds));
	await db.delete(connectorEvents).where(inArray(connectorEvents.brandId, brandIds));
	await db.delete(connectorOauthStates).where(inArray(connectorOauthStates.brandId, brandIds));
	await db.delete(brandConnectors).where(inArray(brandConnectors.brandId, brandIds));
	await Promise.all(brandIds.map(deleteBrand));
	await db.delete(user).where(inArray(user.id, [admin, viewer]));
	vi.unstubAllEnvs();
});

const shopifyInput = {
	platform: "shopify" as const,
	settings: { shop: SHOP },
	credentials: { kind: "token", accessToken: TOKEN },
};

describe("connecting a platform", () => {
	it("is for admins of a brand whose site is verified", async () => {
		await expect(connectors.connectConnector(brandId, shopifyInput, viewer, http)).rejects.toMatchObject({
			code: "forbidden",
		});
		await expect(connectors.connectConnector(unverifiedBrand, shopifyInput, admin, http)).rejects.toMatchObject({
			code: "unverified",
		});
	});

	it("tests the token, then keeps it sealed with only a hint in clear", async () => {
		const { connector } = await connectors.connectConnector(brandId, shopifyInput, admin, http);
		expect(connector).toMatchObject({ status: "connected", auth: "token" });
		expect(connector.capabilities?.checks.every((check) => check.ok)).toBe(true);
		const row = await connectorRowOf(brandId);
		expect(row?.credentialsSealed).not.toContain(TOKEN);
		expect(row?.credentialsHint).not.toBe(TOKEN);
		const channels = await apply.channelFor(brandId);
		expect(channels.drivers).toContainEqual(
			expect.objectContaining({ id: "shopify", ready: true, publishAllowed: false }),
		);
	});

	it("keeps the old token when the new one is refused", async () => {
		await expect(
			connectors.rotateConnector(brandId, "shopify", { kind: "token", accessToken: "revoked" }, admin, http),
		).rejects.toMatchObject({ code: "connector-auth" });
		expect((await connectorRowOf(brandId))?.status).toBe("connected");
		const history = await connectors.connectorHistory(brandId);
		expect(history.map((event) => [event.action, event.outcome])).toContainEqual(["rotate", "failed"]);
	});
});

describe("applying through Shopify", () => {
	it("is offered for the asset, applies once, logs, and undoes", async () => {
		const id = await addAsset(brandId, "meta", { url: `${SITE}/products/chaussure`, title: "Chaussure de course" });
		const preview = await apply.previewAsset(brandId, id, { mode: "draft", actorUserId: admin }, deps);
		expect(preview.channel).toBe("shopify");
		expect(preview.channels).toEqual(["shopify", "manual"]);
		expect(preview.changes).toEqual([{ label: "Titre SEO", before: "Ancien titre", after: "Chaussure de course" }]);

		const first = await apply.applyAsset(brandId, id, { mode: "draft", actorUserId: admin }, deps);
		expect(first).toMatchObject({ outcome: "applied", channel: "shopify" });
		expect(shop.store.titleTag).toBe("Chaussure de course");
		const again = await apply.applyAsset(brandId, id, { mode: "draft", actorUserId: admin }, deps);
		expect(again.outcome).toBe("unchanged");

		await apply.revertAsset(brandId, id, { actorUserId: admin }, deps);
		expect(shop.store.titleTag).toBe("Ancien titre");
		const history = await apply.applyHistory(brandId, { assetId: id });
		expect(history.map((event) => [event.action, event.outcome, event.channel])).toEqual([
			["revert", "ok", "shopify"],
			["apply", "unchanged", "shopify"],
			["apply", "ok", "shopify"],
		]);
	});

	it("publishes content only when the admin allowed it and the person confirmed", async () => {
		const id = await addAsset(brandId, "page", { title: "Livraison", slug: "livraison", markdown: "Partout." });
		await expect(
			apply.applyAsset(brandId, id, { mode: "publish", confirmPublish: true, actorUserId: admin }, deps),
		).rejects.toMatchObject({ code: "publish-not-allowed" });
		await connectors.updateConnectorSettings(brandId, "shopify", { publishAllowed: true }, admin, http);
		await expect(apply.applyAsset(brandId, id, { mode: "publish", actorUserId: admin }, deps)).rejects.toMatchObject({
			code: "consent-required",
		});
		await apply.applyAsset(brandId, id, { mode: "publish", confirmPublish: true, actorUserId: admin }, deps);
		expect(shop.store.pages.get("gid://shopify/Page/7")).toMatchObject({ handle: "livraison", isPublished: true });
		await apply.revertAsset(brandId, id, { actorUserId: admin }, deps);
		expect(shop.store.pages.size).toBe(0);
	});

	it("stops writing once the store is no longer on the brand's domain", async () => {
		shop.store.primaryHost = "elsewhere.example";
		await connectors.testConnector(brandId, "shopify", admin, http);
		expect(await connectorRowOf(brandId)).toMatchObject({ status: "error", lastError: "domain-mismatch" });
		const id = await addAsset(brandId, "meta", { url: `${SITE}/products/chaussure`, title: "Autre" });
		await expect(
			apply.applyAsset(brandId, id, { mode: "draft", channel: "shopify", actorUserId: admin }, deps),
		).rejects.toMatchObject({ code: "not-connected" });
		shop.store.primaryHost = "www.acme.example";
		await connectors.testConnector(brandId, "shopify", admin, http);
	});
});

describe("Shopify OAuth", () => {
	const sign = (params: URLSearchParams) => {
		params.set("hmac", createHmac("sha256", "app-secret").update(connectors.shopifyHmacMessage(params)).digest("hex"));
		return params;
	};

	async function begin(): Promise<string> {
		const url = new URL(
			await connectors.startShopifyInstall({
				brandId,
				actorUserId: admin,
				shop: SHOP,
				returnPath: "/app/org/o/brand/b/applied",
			}),
		);
		expect(url.origin).toBe(`https://${SHOP}`);
		expect(url.searchParams.get("scope")).toBe("write_content,write_products,write_online_store_navigation");
		const state = url.searchParams.get("state") ?? "";
		const [stored] = await db.select().from(connectorOauthStates).where(eq(connectorOauthStates.brandId, brandId));
		expect(stored?.stateHash).not.toBe(state);
		return state;
	}

	it("finishes for the person who started it, once, with expiring tokens", async () => {
		const state = await begin();
		const params = sign(new URLSearchParams({ code: "c0de", shop: SHOP, state, timestamp: NOW_SECONDS() }));
		const grant = await connectors.finishShopifyInstall(params, admin, http);
		expect(grant).toMatchObject({ brandId, accessToken: "oauth-access", refreshToken: "oauth-refresh" });
		expect(grant.accessExpiresAt).toBeInstanceOf(Date);
		await expect(connectors.finishShopifyInstall(params, admin, http)).rejects.toMatchObject({ reason: "state" });
		const view = await connectors.saveShopifyGrant(grant, http);
		expect(view).toMatchObject({ auth: "oauth", status: "connected" });
	});

	it("refuses another signed-in person, a forged signature and another shop", async () => {
		const state = await begin();
		const params = sign(new URLSearchParams({ code: "c0de", shop: SHOP, state, timestamp: NOW_SECONDS() }));
		await expect(connectors.finishShopifyInstall(params, viewer, http)).rejects.toMatchObject({ reason: "user" });

		const forged = new URLSearchParams({
			code: "c0de",
			shop: SHOP,
			state: await begin(),
			timestamp: NOW_SECONDS(),
			hmac: "00",
		});
		await expect(connectors.finishShopifyInstall(forged, admin, http)).rejects.toMatchObject({ reason: "hmac" });

		const evil = sign(
			new URLSearchParams({
				code: "c0de",
				shop: "acme.myshopify.com.evil.test",
				state: await begin(),
				timestamp: NOW_SECONDS(),
			}),
		);
		await expect(connectors.finishShopifyInstall(evil, admin, http)).rejects.toMatchObject({ reason: "shop" });
	});

	it("forgets the store when Shopify says the app was uninstalled", async () => {
		const body = JSON.stringify({ domain: SHOP });
		const request = (signature: string) =>
			new Request("https://app.example/api/connectors/shopify/webhooks", {
				method: "POST",
				body,
				headers: {
					"x-shopify-hmac-sha256": signature,
					"x-shopify-topic": "app/uninstalled",
					"x-shopify-shop-domain": SHOP,
				},
			});
		expect((await shopifyWebhookResponse(request("forged"))).status).toBe(HTTP_UNAUTHORIZED);
		expect(await connectorRowOf(brandId)).toBeDefined();
		const signature = createHmac("sha256", "app-secret").update(body).digest("base64");
		expect((await shopifyWebhookResponse(request(signature))).status).toBe(HTTP_OK);
		expect(await connectorRowOf(brandId)).toBeUndefined();
	});
});
