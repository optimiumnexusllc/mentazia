import { createHmac, randomUUID } from "node:crypto";
import type { HopRequest, HopResponse } from "@workspace/lib/apply";
import { databasePoolMax, db } from "@workspace/lib/db/db";
import { member, user } from "@workspace/lib/db/schema";
import { applyEvents, brandHostedFiles } from "@workspace/lib/db/schema-apply";
import { brandConnectors, connectorEvents, connectorOauthStates } from "@workspace/lib/db/schema-cms";
import { geoKitAssets } from "@workspace/lib/db/schema-kit";
import { and, eq, inArray, sql } from "drizzle-orm";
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
const HTTP_UNAVAILABLE = 503;
const HTTP_CREATED = 201;
const HTTP_NO_CONTENT = 204;
const HTTP_NOT_FOUND = 404;
const HTTP_UNPROCESSABLE = 422;
const GIT_SHA_CHARS = 40;
const COST = { requestedQueryCost: 1, throttleStatus: { currentlyAvailable: 1000, restoreRate: 100 } } as const;
const HOUR_SECONDS = 3600;
const NOW_SECONDS = () => String(Math.floor(Date.now() / Number("1e3")));

interface Store {
	titleTag: string | null;
	primaryHost: string;
	pages: Map<string, { handle: string; isPublished: boolean }>;
	queries: string[];
	tokenCalls: number;
	refuseMetafields: boolean;
	failDeletes: boolean;
}

/** A Shopify store answering the Admin GraphQL API, and its token endpoint. */
function fakeShopify(): { store: Store; transport: (url: URL, init: HopRequest) => Promise<HopResponse> } {
	const store: Store = {
		titleTag: "Ancien titre",
		primaryHost: "www.acme.example",
		pages: new Map(),
		queries: [],
		tokenCalls: 0,
		refuseMetafields: false,
		failDeletes: false,
	};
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
			"pages(first",
			(vars) => {
				const handle = String(vars.q).replace("handle:", "");
				const nodes = [...store.pages.entries()]
					.filter(([, page]) => page.handle === handle)
					.map(([id, page]) => ({
						id,
						handle: page.handle,
						body: "",
						titleTag: null,
						descriptionTag: null,
						jsonld: null,
					}));
				return reply({ items: { nodes } });
			},
		],
		[
			"metafieldsSet",
			(vars) => {
				if (store.refuseMetafields) {
					return reply({ metafieldsSet: { metafields: [], userErrors: [{ field: ["value"], message: "Refused" }] } });
				}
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
				if (store.failDeletes) return { status: HTTP_UNAVAILABLE, headers: new Headers(), body: "{}" };
				store.pages.delete(String(vars.id));
				return reply({ pageDelete: { deletedPageId: vars.id, userErrors: [] } });
			},
		],
	];
	const transport = async (url: URL, init: HopRequest): Promise<HopResponse> => {
		if (url.hostname !== SHOP) throw new Error(`unexpected host ${url.hostname}`);
		if (url.pathname === "/admin/oauth/access_token") {
			store.tokenCalls += 1;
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

interface Pull {
	state: "open" | "closed";
	merged: boolean;
	head: string;
}

/** A GitHub repository answering the REST calls the connector makes: refs, trees, commits, pull requests. */
function fakeGitHub() {
	const repo = { refs: new Set(["heads/main"]), pulls: new Map<number, Pull>(), patches: 0 };
	const json = (status: number, body: unknown): HopResponse => ({
		status,
		headers: new Headers(),
		body: JSON.stringify(body),
	});
	const createRef = (body: Record<string, unknown>) => {
		const ref = String(body.ref).replace("refs/", "");
		if (body.sha === "0".repeat(GIT_SHA_CHARS) || repo.refs.has(ref)) return json(HTTP_UNPROCESSABLE, {});
		repo.refs.add(ref);
		return json(HTTP_CREATED, { ref: body.ref });
	};
	const createPull = (body: Record<string, unknown>) => {
		if (!repo.refs.has(`heads/${body.head}`)) return json(HTTP_UNPROCESSABLE, {});
		const number = repo.pulls.size + 1;
		repo.pulls.set(number, { state: "open", merged: false, head: String(body.head) });
		return json(HTTP_CREATED, { number, html_url: `https://github.com/acme/site/pull/${number}` });
	};
	const pull = (number: number, method: string, body: Record<string, unknown>) => {
		const found = repo.pulls.get(number);
		if (!found) return json(HTTP_NOT_FOUND, {});
		if (method === "PATCH") {
			repo.patches += 1;
			found.state = body.state === "closed" ? "closed" : found.state;
		}
		return json(HTTP_OK, { state: found.merged ? "closed" : found.state, merged: found.merged });
	};
	const routes: [string, RegExp, (body: Record<string, unknown>, match: RegExpExecArray) => HopResponse][] = [
		[
			"GET",
			/^$/,
			() =>
				json(HTTP_OK, {
					full_name: "acme/site",
					default_branch: "main",
					html_url: "https://github.com/acme/site",
					homepage: SITE,
				}),
		],
		["GET", /^\/branches\//, () => json(HTTP_OK, { name: "main" })],
		["GET", /^\/contents\//, () => json(HTTP_NOT_FOUND, {})],
		["GET", /^\/git\/ref\/heads\/main$/, () => json(HTTP_OK, { object: { sha: "c0" } })],
		["GET", /^\/git\/commits\//, () => json(HTTP_OK, { tree: { sha: "t0" } })],
		["POST", /^\/git\/trees$/, () => json(HTTP_CREATED, { sha: "t1" })],
		["POST", /^\/git\/commits$/, () => json(HTTP_CREATED, { sha: "c1" })],
		["POST", /^\/git\/refs$/, (body) => createRef(body)],
		["DELETE", /^\/git\/refs\//, () => json(HTTP_NO_CONTENT, {})],
		["POST", /^\/pulls$/, (body) => createPull(body)],
		["GET", /^\/pulls\/(\d+)$/, (body, match) => pull(Number(match[1]), "GET", body)],
		["PATCH", /^\/pulls\/(\d+)$/, (body, match) => pull(Number(match[1]), "PATCH", body)],
	];
	const transport = async (url: URL, init: HopRequest): Promise<HopResponse> => {
		const path = url.pathname.replace("/repos/acme/site", "");
		const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
		for (const [method, pattern, answer] of routes) {
			const match = pattern.exec(path);
			if (match && method === (init.method ?? "GET")) return answer(body, match);
		}
		throw new Error(`unexpected ${init.method} ${path}`);
	};
	return { repo, transport };
}

let brandId: string;
let unverifiedBrand: string;
let admin: string;
let viewer: string;
const shop = fakeShopify();
const git = fakeGitHub();
const route = (url: URL, init: HopRequest) =>
	url.hostname === "api.github.com" ? git.transport(url, init) : shop.transport(url, init);
const http = { transport: route, sleep: async () => undefined };
const deps = { transport: route, sleep: async () => undefined, verify: { fetchPage: async () => null } };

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
	await db.insert(member).values({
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

async function assetOf(id: string) {
	const [row] = await db.select().from(geoKitAssets).where(eq(geoKitAssets.id, id));
	return row;
}

describe("changing where the credentials go", () => {
	it("needs the credentials again: a settings change cannot move them to another store", async () => {
		await expect(
			connectors.updateConnectorSettings(brandId, "shopify", { shop: "evil.myshopify.com" }, admin, http),
		).rejects.toMatchObject({ code: "connector-reauth" });
		expect((await connectorRowOf(brandId))?.settings).toMatchObject({ shop: SHOP });
		await expect(
			connectors.rotateConnector(brandId, "shopify", shopifyInput.credentials, admin, http, { publishAllowed: true }),
		).rejects.toMatchObject({ code: "invalid" });
		const { connector } = await connectors.rotateConnector(brandId, "shopify", shopifyInput.credentials, admin, http, {
			shop: SHOP,
		});
		expect(connector.status).toBe("connected");
	});
});

describe("moving a change from one channel to another", () => {
	it("takes the hosted file down when the change goes through Shopify instead", async () => {
		const id = await addAsset(brandId, "jsonld", { scope: "site", json: { "@type": "Organization", name: "Acme" } });
		await apply.applyAsset(brandId, id, { mode: "draft", channel: "hosted", actorUserId: admin }, deps);
		const hosted = () => db.select().from(brandHostedFiles).where(eq(brandHostedFiles.brandId, brandId));
		expect((await hosted()).some((file) => file.assetId === id)).toBe(true);
		await apply.applyAsset(brandId, id, { mode: "draft", channel: "shopify", actorUserId: admin }, deps);
		expect((await hosted()).some((file) => file.assetId === id)).toBe(false);
		expect(await assetOf(id)).toMatchObject({ status: "applied", appliedVia: "shopify" });
	});

	it("no longer claims the old version once it was taken down and the new one failed", async () => {
		const id = await addAsset(brandId, "jsonld", { scope: "site", json: { "@type": "Organization", name: "Acme 2" } });
		await apply.applyAsset(brandId, id, { mode: "draft", channel: "hosted", actorUserId: admin }, deps);
		shop.store.refuseMetafields = true;
		await expect(
			apply.applyAsset(brandId, id, { mode: "draft", channel: "shopify", actorUserId: admin }, deps),
		).rejects.toMatchObject({ code: "connector-refused" });
		shop.store.refuseMetafields = false;
		expect(await assetOf(id)).toMatchObject({ status: "failed", revertData: null });
	});

	it("keeps track of a page it could not take back after a failed apply, so it can be undone", async () => {
		const id = await addAsset(brandId, "page", {
			title: "Retours",
			slug: "retours",
			markdown: "Sous 30 jours.",
			metaDescription: "Retours",
		});
		shop.store.refuseMetafields = true;
		shop.store.failDeletes = true;
		await expect(apply.applyAsset(brandId, id, { mode: "draft", actorUserId: admin }, deps)).rejects.toMatchObject({
			code: "connector-refused",
		});
		shop.store.refuseMetafields = false;
		shop.store.failDeletes = false;
		expect(await assetOf(id)).toMatchObject({ status: "applied", appliedVia: "shopify" });
		expect(shop.store.pages.size).toBe(1);
		await apply.revertAsset(brandId, id, { actorUserId: admin }, deps);
		expect(shop.store.pages.size).toBe(0);
		expect((await assetOf(id))?.status).toBe("reverted");
	});
});

describe("applying through GitHub", () => {
	const llms = (content: string) => ({ content });

	it("connects to a repository on the brand's domain", async () => {
		const { connector } = await connectors.connectConnector(
			brandId,
			{
				platform: "github",
				settings: { owner: "acme", repo: "site" },
				credentials: { token: "github_pat_0123456789abcdefghij" },
			},
			admin,
			http,
		);
		expect(connector.status).toBe("connected");
	});

	it("follows a merged pull request with a new one, without opening an undo first", async () => {
		const id = await addAsset(brandId, "llms-txt", llms("# Acme"));
		await apply.applyAsset(brandId, id, { mode: "draft", channel: "github", actorUserId: admin }, deps);
		const first = git.repo.pulls.size;
		const merged = git.repo.pulls.get(first);
		if (merged) merged.merged = true;
		await db
			.update(geoKitAssets)
			.set({ payload: llms("# Acme\n> Chaussures") })
			.where(eq(geoKitAssets.id, id));
		await apply.applyAsset(brandId, id, { mode: "draft", channel: "github", actorUserId: admin }, deps);
		expect(git.repo.pulls.size).toBe(first + 1);
		expect([...git.repo.pulls.values()].filter((pull) => pull.head.startsWith("mentazia/revert-"))).toHaveLength(0);
	});

	it("keeps a merged change as applied until its undo pull request is merged", async () => {
		const id = await addAsset(brandId, "llms-txt", llms("# Acme undo"));
		await apply.applyAsset(brandId, id, { mode: "draft", channel: "github", actorUserId: admin }, deps);
		const applied = git.repo.pulls.get(git.repo.pulls.size);
		if (applied) applied.merged = true;

		const undo = await apply.revertAsset(brandId, id, { actorUserId: admin }, deps);
		expect(undo).toMatchObject({ pending: true, link: `https://github.com/acme/site/pull/${git.repo.pulls.size}` });
		expect((await assetOf(id))?.status).toBe("applied");
		const again = await apply.revertAsset(brandId, id, { actorUserId: admin }, deps);
		expect(again.link).toBe(undo.link);
		expect(await apply.refreshDriver(brandId, "github", deps)).not.toContain(id);

		const revert = git.repo.pulls.get(git.repo.pulls.size);
		if (revert) revert.merged = true;
		expect(await apply.refreshDriver(brandId, "github", deps)).toContain(id);
		expect((await assetOf(id))?.status).toBe("reverted");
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

	it("refreshes an expired token once when two requests need it together", async () => {
		await db
			.update(brandConnectors)
			.set({ accessExpiresAt: new Date(Date.now() - HOUR_SECONDS * Number("1e3")) })
			.where(and(eq(brandConnectors.brandId, brandId), eq(brandConnectors.platform, "shopify")));
		shop.store.tokenCalls = 0;
		await Promise.all([
			connectors.testConnector(brandId, "shopify", admin, http),
			connectors.testConnector(brandId, "shopify", admin, http),
		]);
		expect(shop.store.tokenCalls).toBe(1);
		expect((await connectorRowOf(brandId))?.accessExpiresAt?.getTime()).toBeGreaterThan(Date.now());
	});

	it("refreshes outside any row lock, and a second process waits for the rotated pair", async () => {
		const where = and(eq(brandConnectors.brandId, brandId), eq(brandConnectors.platform, "shopify"));
		const seen: string[] = [];
		let release: () => void = () => undefined;
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		const first = connectors.refreshStored(connectors.shopifyConnector, brandId, async (latest) => {
			seen.push(latest.credentials.accessToken ?? "");
			await held;
			return { credentials: { ...latest.credentials, accessToken: "rotated-1" }, accessExpiresAt: null };
		});
		const second = connectors.refreshStored(connectors.shopifyConnector, brandId, async (latest) => {
			seen.push(latest.credentials.accessToken ?? "");
			return latest;
		});
		await vi.waitFor(() => expect(seen).toHaveLength(1));
		// While the provider is being asked, the row stays writable.
		await db.transaction(async (tx) => {
			await tx.execute(sql`set local lock_timeout = '2s'`);
			await tx
				.update(brandConnectors)
				.set({ settings: sql`${brandConnectors.settings}` })
				.where(where);
		});
		release();
		await Promise.all([first, second]);
		expect(seen).toEqual([seen[0], "rotated-1"]);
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

describe("refreshing credentials", () => {
	it("needs one pooled connection each, so as many refreshes as the pool holds all get through", async () => {
		const brandIds = Array.from({ length: databasePoolMax() }, () => `refresh-${randomUUID()}`);
		const outcomes = await Promise.allSettled(
			brandIds.map((id) => connectors.refreshStored(connectors.shopifyConnector, id, async (latest) => latest)),
		);
		expect(outcomes.map((outcome) => (outcome.status === "rejected" ? outcome.reason?.code : "fulfilled"))).toEqual(
			brandIds.map(() => "not-connected"),
		);
	}, 40_000);
});
