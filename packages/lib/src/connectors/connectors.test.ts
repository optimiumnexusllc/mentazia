import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApplyError } from "../apply/errors";
import type { DriverContext, Transport } from "../apply/registry";
import { validateAsset } from "../apply/validate";
import { verifyWebhookSignature } from "../lab/alerts/messages";
import type { HopRequest } from "../site-audit/safe-fetch";
import { slugify, withBlock, withoutBlock } from "./content";
import { type ConnectorDefinition, makeSession } from "./core";
import { ghostApiBase, ghostConnector, ghostToken } from "./ghost";
import { githubConnector, rateLimitWait } from "./github";
import {
	normalizeShop,
	resourceRef,
	safeRedirectTarget,
	shopifyConnector,
	shopifyGraphql,
	throttleWaitMs,
} from "./shopify";
import { missingScopes, shopifyHmacMessage, verifyShopifyHmac } from "./shopify-oauth";
import { webflowCall, webflowConnector } from "./webflow";
import { webhookBody, webhookConnector } from "./webhook";

const DOMAIN = "acme.example";
const SITE = "https://www.acme.example";
const NOW = Date.parse("2026-12-13T12:00:00Z");
const ASSET_ID = "6f1c2a7e-0000-4000-8000-000000000001";
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_NO_CONTENT = 204;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_UNPROCESSABLE = 422;
const HTTP_TOO_MANY = 429;
const HTTP_UNAVAILABLE = 503;
const HTTP_BAD_REQUEST = 400;
const ONE_SECOND = 1000;
const TWO_SECONDS = 2000;
const TOKEN_LIFETIME = 300;
const WEBFLOW_SITE = "580e63e98c9a982ac9b8b741";
const WEBFLOW_COLLECTION = "580e63fc8c9a982ac9b8b745";
const SECRET_REPEATS = 8;
const GHOST_KEY = `64899b2d1a2b3c4d5e6f7a8b:${"a1b2c3d4".repeat(SECRET_REPEATS)}`;
const COST = {
	requestedQueryCost: 10,
	actualQueryCost: 10,
	throttleStatus: { maximumAvailable: 2000, currentlyAvailable: 1990, restoreRate: 100 },
} as const;
/** 202 points asked, 2 left, 100 restored a second: two seconds to wait. */
const THROTTLED_COST = {
	requestedQueryCost: 202,
	throttleStatus: { maximumAvailable: 2000, currentlyAvailable: 2, restoreRate: 100 },
} as const;
const DAY_SECONDS = 86_399;
const SHA_CHARS = 40;
const ZERO_SHA = "0".repeat(SHA_CHARS);
// A pull request path, its number captured. Matches "/pulls/12"; rejects "/pulls".
// https://regex101.com/?flavor=javascript&regex=%5E%5C%2Fpulls%5C%2F(%5Cd%2B)%24&flags=gm&testString=%2Fpulls%2F12%0A%2Fpulls
const PULL_PATH = /^\/pulls\/(\d+)$/;
const TWO_PULLS = 2;

interface Sent {
	readonly url: URL;
	readonly init: HopRequest;
	readonly json: Record<string, unknown> | null;
}

type Handler = (sent: Sent) => [number, unknown, Record<string, string>?];

function fakeTransport(handler: Handler): { transport: Transport; sent: Sent[] } {
	const sent: Sent[] = [];
	const transport: Transport = async (url, init) => {
		const json = init.body?.startsWith("{") ? (JSON.parse(init.body) as Record<string, unknown>) : null;
		const call = { url, init, json };
		sent.push(call);
		const [status, body, headers] = handler(call);
		return { status, body: body === undefined ? "" : JSON.stringify(body), headers: new Headers(headers ?? {}) };
	};
	return { transport, sent };
}

type Reply = [number, unknown, Record<string, string>?];
type Route = readonly [method: string, test: (path: string) => boolean, reply: (sent: Sent, path: string) => Reply];

/** A fake API as a table: the first route whose method and path match answers. */
function router(prefix: string, routes: readonly Route[]): { transport: Transport; sent: Sent[] } {
	return fakeTransport((sent) => {
		const path = sent.url.pathname.replace(prefix, "");
		const method = sent.init.method ?? "GET";
		const route = routes.find(([verb, test]) => (verb === "*" || verb === method) && test(path));
		if (!route) throw new Error(`${method} ${path}`);
		return route[2](sent, path);
	});
}

const is = (expected: string) => (path: string) => path === expected;
const starts = (prefix: string) => (path: string) => path.startsWith(prefix);
const ends = (suffix: string) => (path: string) => path.endsWith(suffix);

function sessionFor<S, C>(
	definition: ConnectorDefinition<S, C>,
	settings: unknown,
	credentials: C,
	transport: Transport,
	extra: { sleep?: (ms: number) => Promise<void>; accessExpiresAt?: Date | null } = {},
) {
	return makeSession(definition, {
		brandId: "brand-1",
		domain: DOMAIN,
		settings: definition.settingsSchema.parse(settings),
		credentials,
		accessExpiresAt: extra.accessExpiresAt ?? null,
		http: { transport, sleep: extra.sleep ?? (async () => undefined), now: () => NOW },
		persist: false,
	});
}

function ctx(mode: DriverContext["mode"] = null): DriverContext {
	return { brandId: "brand-1", assetId: ASSET_ID, mode, actorUserId: "user-1", now: () => NOW };
}

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("content blocks", () => {
	it("adds a marked block and removes only it, keeping later edits", () => {
		const body = withBlock("<p>Intro</p>", ASSET_ID, "<h3>Q</h3>");
		const edited = `${body}\n<p>Ajouté ensuite</p>`;
		expect(withoutBlock(edited, ASSET_ID)).toEqual({ text: "<p>Intro</p>\n<p>Ajouté ensuite</p>", found: true });
		expect(withoutBlock("<p>Intro</p>", ASSET_ID).found).toBe(false);
	});

	it("makes plain slugs", () => {
		expect(slugify("Questions fréquentes / 2027")).toBe("questions-frequentes-2027");
	});
});

/* ---------- Shopify ---------- */

const shopifySettings = { shop: "acme.myshopify.com" };
const tokenCredentials = { kind: "token" as const, accessToken: "shpat_0123456789abcdef" };

function gql(data: unknown, extra: Record<string, unknown> = {}): [number, unknown] {
	return [HTTP_OK, { data, extensions: { cost: COST }, ...extra }];
}

/** A store with one product, as the Admin GraphQL API answers it. */
function fakeShopify() {
	const state = {
		titleTag: "Ancien titre" as string | null,
		description: "<p>Chaussure</p>",
		pages: new Map<string, { handle: string; isPublished: boolean }>(),
		redirects: new Map<string, { path: string; target: string }>(),
		metafields: [] as Record<string, unknown>[],
	};
	const product = () => ({
		id: "gid://shopify/Product/1",
		handle: "chaussure",
		body: state.description,
		titleTag: state.titleTag === null ? null : { value: state.titleTag, type: "single_line_text_field" },
		descriptionTag: null,
		jsonld: null,
	});
	const routes: [string, (vars: Record<string, unknown>) => [number, unknown]][] = [
		[
			"shop {",
			() =>
				gql({
					shop: {
						id: "gid://shopify/Shop/1",
						name: "Acme",
						primaryDomain: { host: "www.acme.example", url: SITE },
						jsonld: null,
					},
					currentAppInstallation: { accessScopes: [{ handle: "write_content" }, { handle: "write_products" }] },
				}),
		],
		["products(first", () => gql({ items: { nodes: [product()] } })],
		[
			"pages(first",
			(vars) => {
				const handle = String(vars.q).replace("handle:", "");
				const nodes = [...state.pages.entries()]
					.filter(([, page]) => page.handle === handle)
					.map(([id, page]) => ({
						id,
						handle: page.handle,
						body: "",
						titleTag: null,
						descriptionTag: null,
						jsonld: null,
					}));
				return gql({ items: { nodes } });
			},
		],
		[
			"metafieldsSet",
			(vars) => {
				const fields = vars.metafields as Record<string, unknown>[];
				state.metafields.push(...fields);
				fields
					.filter((field) => field.key === "title_tag")
					.forEach((field) => {
						state.titleTag = String(field.value);
					});
				return gql({ metafieldsSet: { metafields: [{ id: "gid://shopify/Metafield/9" }], userErrors: [] } });
			},
		],
		[
			"metafieldsDelete",
			(vars) => {
				if ((vars.metafields as Record<string, unknown>[]).some((field) => field.key === "title_tag"))
					state.titleTag = null;
				return gql({ metafieldsDelete: { deletedMetafields: [{ key: "title_tag" }], userErrors: [] } });
			},
		],
		[
			'metafield(namespace: "global", key: $key)',
			() => gql({ node: { metafield: state.titleTag === null ? null : { value: state.titleTag } } }),
		],
		[
			"pageCreate",
			(vars) => {
				const page = vars.page as { handle: string; isPublished: boolean };
				if ([...state.pages.values()].some((item) => item.handle === page.handle)) {
					return gql({
						pageCreate: {
							page: null,
							userErrors: [{ code: "TAKEN", field: ["handle"], message: "Handle has already been taken" }],
						},
					});
				}
				state.pages.set("gid://shopify/Page/7", page);
				return gql({ pageCreate: { page: { id: "gid://shopify/Page/7", handle: page.handle }, userErrors: [] } });
			},
		],
		[
			"pageDelete",
			(vars) => {
				state.pages.delete(String(vars.id));
				return gql({ pageDelete: { deletedPageId: vars.id, userErrors: [] } });
			},
		],
		[
			"urlRedirects(first",
			() => gql({ urlRedirects: { nodes: [...state.redirects.entries()].map(([id, item]) => ({ id, ...item })) } }),
		],
		[
			"urlRedirectCreate",
			(vars) => {
				const input = vars.urlRedirect as { path: string; target: string };
				state.redirects.set("gid://shopify/UrlRedirect/3", input);
				return gql({ urlRedirectCreate: { urlRedirect: { id: "gid://shopify/UrlRedirect/3" }, userErrors: [] } });
			},
		],
		[
			"urlRedirectDelete",
			(vars) => {
				state.redirects.delete(String(vars.id));
				return gql({ urlRedirectDelete: { deletedUrlRedirectId: vars.id, userErrors: [] } });
			},
		],
	];
	const { transport, sent } = fakeTransport(({ json }) => {
		const query = String(json?.query ?? "");
		const route = routes.find(([needle]) => query.includes(needle));
		if (!route) throw new Error(`unexpected query ${query}`);
		return route[1]((json?.variables ?? {}) as Record<string, unknown>);
	});
	return { state, transport, sent };
}

type Twist = (query: string) => "answer-then-fail" | Reply | null;

/** Puts a failure in front of a fake API: an answer of its own, or a 503 after the API did the work. */
function twisted(base: Transport, twist: Twist): Transport {
	return async (url, init) => {
		const query = init.body?.startsWith("{") ? String((JSON.parse(init.body) as { query?: unknown }).query) : "";
		const how = twist(query);
		if (how === "answer-then-fail") {
			await base(url, init);
			return { status: HTTP_UNAVAILABLE, body: "{}", headers: new Headers() };
		}
		if (how) return { status: how[0], body: JSON.stringify(how[1]), headers: new Headers(how[2] ?? {}) };
		return base(url, init);
	};
}

const pageAsset = () =>
	validateAsset(
		"page",
		{ title: "Livraison", slug: "livraison", markdown: "# Livraison\n\nPartout.", metaDescription: "Délais" },
		DOMAIN,
	);

const countOf = (sent: readonly Sent[], needle: string) =>
	sent.filter((call) => String(call.json?.query ?? "").includes(needle)).length;

describe("Shopify", () => {
	it("accepts only *.myshopify.com stores", () => {
		expect(normalizeShop("Acme")).toBe("acme.myshopify.com");
		expect(normalizeShop("https://acme.myshopify.com/admin")).toBe("acme.myshopify.com");
		expect(normalizeShop("acme.myshopify.com.evil.test")).toBeNull();
		expect(normalizeShop("evil.test")).toBeNull();
	});

	it("maps storefront URLs to resources, locale prefix included", () => {
		expect(resourceRef(`${SITE}/fr/products/chaussure`)).toEqual({ type: "product", handle: "chaussure", blog: null });
		expect(resourceRef(`${SITE}/blogs/news/lancement`)).toEqual({ type: "article", handle: "lancement", blog: "news" });
		expect(resourceRef(`${SITE}/`)).toBeNull();
		expect(resourceRef(`${SITE}/products/a%20b`)).toBeNull();
		expect(resourceRef(`${SITE}/products/%E0%A4%A`)).toBeNull();
	});

	it("never redirects visitors off the store or the brand's domain", async () => {
		for (const target of ["//evil.example/x", "/\\evil.example", "/\t/evil.example", "https://evil.example/x"]) {
			expect(safeRedirectTarget(target, DOMAIN)).toBe(false);
		}
		expect(safeRedirectTarget("/nouvelle", DOMAIN)).toBe(true);
		expect(safeRedirectTarget(`${SITE}/nouvelle`, DOMAIN)).toBe(true);

		const store = fakeShopify();
		const session = sessionFor(shopifyConnector, shopifySettings, tokenCredentials, store.transport);
		const asset = { kind: "redirect", payload: { from: "/ancienne", to: "//evil.example/x", status: 301 } } as never;
		await expect(shopifyConnector.apply(session, asset, ctx())).rejects.toMatchObject({ code: "domain-mismatch" });
		expect(store.sent).toHaveLength(0);
	});

	it("sends a page create once: after a 503 it finds the page it made instead of making another", async () => {
		const store = fakeShopify();
		const transport = twisted(store.transport, (query) => (query.includes("pageCreate") ? "answer-then-fail" : null));
		const session = sessionFor(shopifyConnector, shopifySettings, tokenCredentials, transport);
		const done = await shopifyConnector.apply(session, pageAsset(), ctx("draft"));
		expect(countOf(store.sent, "pageCreate")).toBe(1);
		expect(store.state.pages.size).toBe(1);
		await shopifyConnector.undo(session, done.undo, ctx("draft"));
		expect(store.state.pages.size).toBe(0);

		const lost = fakeShopify();
		const down = twisted(lost.transport, (query) => (query.includes("pageCreate") ? [HTTP_UNAVAILABLE, {}] : null));
		const failing = sessionFor(shopifyConnector, shopifySettings, tokenCredentials, down);
		await expect(shopifyConnector.apply(failing, pageAsset(), ctx("draft"))).rejects.toMatchObject({
			code: "connector-unreachable",
		});
		expect(lost.state.pages.size).toBe(0);
	});

	it("takes back a page it created when a later step fails, or hands back what it could not", async () => {
		const refused = gql({
			metafieldsSet: { metafields: [], userErrors: [{ field: ["value"], message: "Too long", code: "INVALID" }] },
		});
		const store = fakeShopify();
		const transport = twisted(store.transport, (query) => (query.includes("metafieldsSet") ? refused : null));
		const session = sessionFor(shopifyConnector, shopifySettings, tokenCredentials, transport);
		await expect(shopifyConnector.apply(session, pageAsset(), ctx("draft"))).rejects.toMatchObject({
			code: "connector-refused",
			leftover: undefined,
		});
		expect(store.state.pages.size).toBe(0);

		const stuck = fakeShopify();
		const blocked = twisted(stuck.transport, (query) => {
			if (query.includes("metafieldsSet")) return refused;
			return query.includes("pageDelete") ? [HTTP_UNAVAILABLE, {}] : null;
		});
		const stuckSession = sessionFor(shopifyConnector, shopifySettings, tokenCredentials, blocked);
		const failure = await shopifyConnector.apply(stuckSession, pageAsset(), ctx("draft")).catch((error) => error);
		expect(failure).toBeInstanceOf(ApplyError);
		expect(failure.leftover).toEqual({ ops: [{ op: "delete", type: "page", id: "gid://shopify/Page/7" }] });
	});

	it("refreshes an expiring token once for calls made together, and keeps the new refresh token", async () => {
		vi.stubEnv("SHOPIFY_API_KEY", "app-key");
		vi.stubEnv("SHOPIFY_API_SECRET", "app-secret");
		let refreshes = 0;
		const { transport, sent } = fakeTransport(({ url }) => {
			if (url.pathname !== "/admin/oauth/access_token") return gql({ shop: { name: "Acme" } });
			refreshes += 1;
			return [
				HTTP_OK,
				{ access_token: `access-${refreshes}`, refresh_token: `refresh-${refreshes}`, expires_in: 3600 },
			];
		});
		const session = sessionFor(
			shopifyConnector,
			shopifySettings,
			{ kind: "oauth" as const, accessToken: "expired", refreshToken: "refresh-0" },
			transport,
			{ accessExpiresAt: new Date(NOW - ONE_SECOND) },
		);
		await Promise.all([shopifyGraphql(session, "{ a }"), shopifyGraphql(session, "{ b }")]);
		expect(refreshes).toBe(1);
		expect(new URLSearchParams(sent[0]?.init.body).get("refresh_token")).toBe("refresh-0");
		expect(session.credentials).toMatchObject({ accessToken: "access-1", refreshToken: "refresh-1" });
		expect(sent.filter((call) => call.init.headers["x-shopify-access-token"] === "access-1")).toHaveLength(2);
	});

	it("waits for the cost bucket when throttled, then retries", async () => {
		const sleep = vi.fn(async () => undefined);
		let calls = 0;
		const { transport } = fakeTransport(() => {
			calls += 1;
			if (calls === 1) {
				return [
					HTTP_OK,
					{
						errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }],
						extensions: { cost: THROTTLED_COST },
					},
				];
			}
			return gql({ shop: { name: "Acme" } });
		});
		const session = sessionFor(shopifyConnector, shopifySettings, tokenCredentials, transport, { sleep });
		expect(await shopifyGraphql(session, "{ shop { name } }")).toEqual({ shop: { name: "Acme" } });
		expect(sleep).toHaveBeenCalledWith(TWO_SECONDS);
		expect(throttleWaitMs({})).toBeGreaterThanOrEqual(ONE_SECOND);
	});

	it("turns access errors and userErrors into refusals with Shopify's words", async () => {
		const denied = fakeTransport(() => [
			HTTP_OK,
			{ errors: [{ message: "Access denied for pageCreate", extensions: { code: "ACCESS_DENIED" } }] },
		]);
		const session = sessionFor(shopifyConnector, shopifySettings, tokenCredentials, denied.transport);
		await expect(shopifyGraphql(session, "{ x }")).rejects.toMatchObject({ code: "connector-scope" });

		const store = fakeShopify();
		const shop = sessionFor(shopifyConnector, shopifySettings, tokenCredentials, store.transport);
		const asset = validateAsset(
			"faq",
			{ heading: "FAQ", items: [{ question: "Livrez-vous ?", answer: "Oui, partout." }] },
			DOMAIN,
		);
		await shopifyConnector.apply(shop, asset, ctx("draft"));
		await expect(shopifyConnector.apply(shop, asset, ctx("draft"))).rejects.toMatchObject({
			code: "connector-conflict",
		});
	});

	it("gets a Dev Dashboard token by client credentials and renews it before it expires", async () => {
		const { transport, sent } = fakeTransport(({ url }) => {
			if (url.pathname === "/admin/oauth/access_token")
				return [HTTP_OK, { access_token: "fresh-token", scope: "write_content", expires_in: DAY_SECONDS }];
			return gql({ shop: { name: "Acme" } });
		});
		const session = sessionFor(
			shopifyConnector,
			shopifySettings,
			{ kind: "client-credentials" as const, clientId: "client-id", clientSecret: "client-secret", accessToken: "old" },
			transport,
			{ accessExpiresAt: new Date(NOW + ONE_SECOND) },
		);
		await shopifyGraphql(session, "{ shop { name } }");
		expect(new URLSearchParams(sent[0]?.init.body).get("grant_type")).toBe("client_credentials");
		expect(sent[1]?.init.headers["x-shopify-access-token"]).toBe("fresh-token");
		expect(session.credentials.accessToken).toBe("fresh-token");
	});

	it("sets a product's SEO title, and puts the old one back on undo unless edited since", async () => {
		const store = fakeShopify();
		const session = sessionFor(shopifyConnector, shopifySettings, tokenCredentials, store.transport);
		const asset = validateAsset("meta", { url: `${SITE}/products/chaussure`, title: "Chaussure de course" }, DOMAIN);
		const preview = await shopifyConnector.preview(session, asset, ctx());
		expect(preview).toEqual([{ label: "Titre SEO", before: "Ancien titre", after: "Chaussure de course" }]);
		expect(store.state.titleTag).toBe("Ancien titre");

		const done = await shopifyConnector.apply(session, asset, ctx());
		expect(store.state.titleTag).toBe("Chaussure de course");
		await shopifyConnector.undo(session, done.undo, ctx());
		expect(store.state.titleTag).toBe("Ancien titre");

		const again = await shopifyConnector.apply(session, asset, ctx());
		store.state.titleTag = "Retouché à la main";
		await shopifyConnector.undo(session, again.undo, ctx());
		expect(store.state.titleTag).toBe("Retouché à la main");
	});

	it("creates a page as a draft unless publishing, and deletes it on undo", async () => {
		const store = fakeShopify();
		const session = sessionFor(shopifyConnector, shopifySettings, tokenCredentials, store.transport);
		const asset = validateAsset(
			"page",
			{ title: "Livraison", slug: "livraison", markdown: "# Livraison\n\nPartout.", metaDescription: "Délais" },
			DOMAIN,
		);
		const draft = await shopifyConnector.apply(session, asset, ctx("draft"));
		expect(draft.status).toBe("draft");
		expect(store.state.pages.get("gid://shopify/Page/7")).toMatchObject({ handle: "livraison", isPublished: false });
		expect(store.state.metafields).toContainEqual(expect.objectContaining({ key: "description_tag", value: "Délais" }));
		await shopifyConnector.undo(session, draft.undo, ctx("draft"));
		expect(store.state.pages.size).toBe(0);
	});

	it("creates a redirect and removes it on undo", async () => {
		const store = fakeShopify();
		const session = sessionFor(shopifyConnector, shopifySettings, tokenCredentials, store.transport);
		const asset = validateAsset("redirect", { from: "/ancienne", to: "/nouvelle" }, DOMAIN);
		const done = await shopifyConnector.apply(session, asset, ctx());
		expect([...store.state.redirects.values()]).toEqual([{ path: "/ancienne", target: "/nouvelle" }]);
		await shopifyConnector.undo(session, done.undo, ctx());
		expect(store.state.redirects.size).toBe(0);
	});

	it("reports a store whose domain is not the brand's", async () => {
		const { transport } = fakeTransport(() =>
			gql({
				shop: { name: "Other", primaryDomain: { host: "other.example", url: "https://other.example" } },
				currentAppInstallation: { accessScopes: [] },
			}),
		);
		const capabilities = await shopifyConnector.test(
			sessionFor(shopifyConnector, shopifySettings, tokenCredentials, transport),
		);
		expect(capabilities.checks.find((check) => check.key === "domain")).toMatchObject({
			ok: false,
			detail: "other.example",
		});
		expect(capabilities.checks.find((check) => check.key === "products")?.ok).toBe(false);
	});
});

describe("Shopify OAuth callback", () => {
	const secret = "hush";
	const signed = (params: Record<string, string>) => {
		const query = new URLSearchParams(params);
		query.set("hmac", createHmac("sha256", secret).update(shopifyHmacMessage(query)).digest("hex"));
		return query;
	};

	it("signs the sorted parameters without hmac, as Shopify documents", () => {
		const query = new URLSearchParams("shop=acme.myshopify.com&code=0907a61c&timestamp=1337178173&state=s&hmac=x");
		expect(shopifyHmacMessage(query)).toBe("code=0907a61c&shop=acme.myshopify.com&state=s&timestamp=1337178173");
	});

	it("accepts the right HMAC and refuses a tampered callback", () => {
		const query = signed({ code: "abc", shop: "acme.myshopify.com", state: "s", timestamp: "1700000000" });
		expect(verifyShopifyHmac(query, secret)).toBe(true);
		query.set("shop", "evil.myshopify.com");
		expect(verifyShopifyHmac(query, secret)).toBe(false);
		expect(verifyShopifyHmac(signed({ shop: "acme.myshopify.com" }), "other")).toBe(false);
	});

	it("needs every scope it asked for", () => {
		expect(missingScopes(["write_content", "write_products"])).toEqual(["write_online_store_navigation"]);
		expect(missingScopes(["write_content", "write_products", "write_online_store_navigation"])).toEqual([]);
	});
});

/* ---------- Ghost ---------- */

describe("Ghost", () => {
	it("signs a five-minute HS256 token with the hex-decoded secret", () => {
		const token = ghostToken(GHOST_KEY, NOW);
		const [header = "", payload = "", signature = ""] = token.split(".");
		const decode = (part: string) =>
			JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
		expect(decode(header)).toEqual({ alg: "HS256", typ: "JWT", kid: "64899b2d1a2b3c4d5e6f7a8b" });
		const claims = decode(payload);
		expect(claims.aud).toBe("/admin/");
		expect(Number(claims.exp) - Number(claims.iat)).toBe(TOKEN_LIFETIME);
		const secret = Buffer.from(GHOST_KEY.split(":")[1] ?? "", "hex");
		expect(createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url")).toBe(signature);
	});

	it("finds the Admin API from the admin address", () => {
		expect(ghostApiBase("https://acme.ghost.io/ghost/#/dashboard")).toBe("https://acme.ghost.io/ghost/api/admin/");
		expect(ghostApiBase("https://www.acme.example/blog/ghost/")).toBe("https://www.acme.example/blog/ghost/api/admin/");
	});

	it("updates the SEO fields with updated_at, and restores them on undo", async () => {
		const post = {
			id: "p1",
			url: `${SITE}/tarifs/`,
			updated_at: "2026-12-01T00:00:00.000Z",
			meta_title: null as string | null,
			meta_description: "Vieux" as string | null,
			codeinjection_head: null,
		};
		const put = ({ json }: Sent): Reply => {
			const update = (json?.posts as Record<string, unknown>[] | undefined)?.[0] ?? {};
			if (update.updated_at !== post.updated_at) {
				return [HTTP_CONFLICT, { errors: [{ message: "Saving failed", type: "UpdateCollisionError" }] }];
			}
			Object.assign(post, update, { updated_at: "2026-12-13T12:00:00.000Z" });
			return [HTTP_OK, { posts: [post] }];
		};
		const { transport, sent } = router("/ghost/api/admin", [
			["GET", ends("/posts/slug/tarifs/"), () => [HTTP_OK, { posts: [post] }]],
			[
				"GET",
				ends("/pages/slug/tarifs/"),
				() => [HTTP_NOT_FOUND, { errors: [{ message: "Resource not found", type: "NotFoundError" }] }],
			],
			["PUT", is("/posts/p1/"), put],
			["GET", is("/posts/p1/"), () => [HTTP_OK, { posts: [post] }]],
		]);
		const session = sessionFor(ghostConnector, { adminUrl: "https://acme.ghost.io" }, { key: GHOST_KEY }, transport);
		const asset = validateAsset("meta", { url: `${SITE}/tarifs`, description: "Nos tarifs 2027" }, DOMAIN);
		const done = await ghostConnector.apply(session, asset, ctx());
		expect(post.meta_description).toBe("Nos tarifs 2027");
		expect(sent.every((call) => call.init.headers.authorization?.startsWith("Ghost "))).toBe(true);
		expect(sent[0]?.init.headers["accept-version"]).toBe("v5.0");
		await ghostConnector.undo(session, done.undo, ctx());
		expect(post.meta_description).toBe("Vieux");
	});
});

const HTTP_CONFLICT = 409;

/* ---------- Webflow ---------- */

const webflowSettings = { siteId: WEBFLOW_SITE, collectionId: WEBFLOW_COLLECTION };
const webflowToken = { token: "wf-site-token-0123456789" };

describe("Webflow", () => {
	it("waits out a short Retry-After and reports a long one", async () => {
		const sleep = vi.fn(async () => undefined);
		let calls = 0;
		const short = fakeTransport(() => {
			calls += 1;
			return calls === 1
				? [HTTP_TOO_MANY, { message: "Too Many Requests" }, { "retry-after": "2" }]
				: [HTTP_OK, { ok: true }];
		});
		const session = sessionFor(webflowConnector, webflowSettings, { token: "wf-short-0123456789" }, short.transport, {
			sleep,
		});
		expect(await webflowCall(session, "GET", "/sites")).toEqual({ ok: true });
		expect(sleep).toHaveBeenCalledWith(TWO_SECONDS);

		const long = fakeTransport(() => [HTTP_TOO_MANY, { message: "Too Many Requests" }, { "retry-after": "60" }]);
		const slow = sessionFor(webflowConnector, webflowSettings, { token: "wf-long-0123456789" }, long.transport);
		await expect(webflowCall(slow, "GET", "/sites")).rejects.toMatchObject({ code: "connector-throttled" });
	});

	it("paces calls of one token to 60 a minute", async () => {
		const sleep = vi.fn(async () => undefined);
		const { transport } = fakeTransport(() => [HTTP_OK, {}]);
		const session = sessionFor(webflowConnector, webflowSettings, { token: "wf-paced-0123456789" }, transport, {
			sleep,
		});
		await webflowCall(session, "GET", "/a");
		await webflowCall(session, "GET", "/b");
		expect(sleep).toHaveBeenCalledWith(ONE_SECOND);
	});

	function fakeWebflow() {
		const items = new Map<string, Record<string, unknown>>();
		const published: string[] = [];
		const fields = [
			{ slug: "name", type: "PlainText", isRequired: true },
			{ slug: "slug", type: "PlainText", isRequired: true },
			{ slug: "post-body", type: "RichText", isRequired: false },
			{ slug: "post-summary", type: "PlainText", isRequired: false },
		];
		const base = `/collections/${WEBFLOW_COLLECTION}`;
		const { transport, sent } = router("/v2", [
			["GET", is(base), () => [HTTP_OK, { id: WEBFLOW_COLLECTION, slug: "blog", fields }]],
			[
				"POST",
				is(`${base}/items`),
				({ json }) => {
					items.set("item1", json ?? {});
					return [HTTP_ACCEPTED, { id: "item1", isDraft: json?.isDraft, fieldData: json?.fieldData }];
				},
			],
			[
				"POST",
				is(`${base}/items/publish`),
				({ json }) => {
					published.push(...((json?.itemIds as string[]) ?? []));
					return [HTTP_ACCEPTED, { publishedItemIds: json?.itemIds }];
				},
			],
			[
				"GET",
				is(`/sites/${WEBFLOW_SITE}`),
				() => [HTTP_OK, { displayName: "Acme", customDomains: [{ id: "d1", url: "www.acme.example" }] }],
			],
			[
				"DELETE",
				starts(`${base}/items/item1`),
				() => {
					items.delete("item1");
					return [HTTP_NO_CONTENT, undefined];
				},
			],
		]);
		return { items, published, transport, sent };
	}

	it("creates a draft item, or publishes it when asked, and deletes it on undo", async () => {
		const site = fakeWebflow();
		const session = sessionFor(webflowConnector, webflowSettings, webflowToken, site.transport);
		const asset = validateAsset(
			"page",
			{ title: "Livraison", slug: "livraison", markdown: "Partout.", metaDescription: "Délais" },
			DOMAIN,
		);
		const draft = await webflowConnector.apply(session, asset, ctx("draft"));
		expect(site.items.get("item1")).toMatchObject({
			isDraft: true,
			fieldData: { name: "Livraison", slug: "livraison", "post-summary": "Délais" },
		});
		expect(site.published).toEqual([]);
		expect(draft.status).toBe("draft");

		const live = await webflowConnector.apply(session, asset, ctx("publish"));
		expect(site.published).toEqual(["item1"]);
		expect(live.link).toBe("https://www.acme.example/blog/livraison");
		await webflowConnector.undo(session, live.undo, ctx("publish"));
		expect(site.items.size).toBe(0);
		expect(
			site.sent.some((call) => call.url.pathname.endsWith("/items/item1/live") && call.init.method === "DELETE"),
		).toBe(true);
	});

	it("refuses a call whose turn is more than ten seconds away instead of sending it early", async () => {
		const sleep = vi.fn(async () => undefined);
		const { transport, sent } = fakeTransport(() => [HTTP_OK, {}]);
		const session = sessionFor(webflowConnector, webflowSettings, { token: "wf-crowd-0123456789" }, transport, {
			sleep,
		});
		const calls = 12;
		const results = await Promise.allSettled(
			Array.from({ length: calls }, (_, index) => webflowCall(session, "GET", `/n${index}`)),
		);
		const refused = results.filter((result) => result.status === "rejected");
		expect(refused).toHaveLength(1);
		expect((refused[0] as PromiseRejectedResult).reason).toMatchObject({ code: "connector-throttled" });
		expect(sent).toHaveLength(calls - 1);
		expect(Math.max(...sleep.mock.calls.map((call) => Number((call as unknown[])[0])))).toBeLessThanOrEqual(10_000);
	});

	it("deletes the item it created when publishing it fails", async () => {
		const site = fakeWebflow();
		const transport = twisted(site.transport, () => null);
		const failing: Transport = async (url, init) =>
			url.pathname.endsWith("/items/publish") && init.method === "POST"
				? { status: HTTP_BAD_REQUEST, body: JSON.stringify({ message: "Plan limit" }), headers: new Headers() }
				: transport(url, init);
		const session = sessionFor(webflowConnector, webflowSettings, { token: "wf-publish-0123456789" }, failing);
		const asset = validateAsset("page", { title: "Livraison", slug: "livraison", markdown: "Partout." }, DOMAIN);
		await expect(webflowConnector.apply(session, asset, ctx("publish"))).rejects.toMatchObject({
			code: "connector-refused",
		});
		expect(site.items.size).toBe(0);
	});

	it("does not offer JSON-LD: site tokens cannot use custom code", () => {
		const asset = validateAsset("jsonld", { scope: "site", json: { "@type": "Organization", name: "Acme" } }, DOMAIN);
		expect(webflowConnector.supports(asset, webflowConnector.settingsSchema.parse(webflowSettings))).toBe(false);
	});
});

const HTTP_ACCEPTED = 202;

/* ---------- GitHub ---------- */

const githubSettings = { owner: "acme", repo: "site", publicDir: "public" };
const githubToken = { token: "github_pat_0123456789abcdefghij" };

function fakeGitHub(options: { merged?: boolean; canWrite?: boolean } = {}) {
	const refs = new Map<string, string>([["heads/main", "c0"]]);
	const pulls = new Map<number, { state: string; merged: boolean; head: string }>();
	const trees: Record<string, unknown>[][] = [];
	const createRef = ({ json }: Sent): Reply => {
		if (options.canWrite === false) {
			return [
				HTTP_FORBIDDEN,
				{ message: "Resource not accessible by personal access token" },
				{ "x-accepted-github-permissions": "contents=write" },
			];
		}
		const ref = String(json?.ref).replace("refs/", "");
		if (json?.sha === ZERO_SHA) return [HTTP_UNPROCESSABLE, { message: "Object does not exist" }];
		if (refs.has(ref)) return [HTTP_UNPROCESSABLE, { message: "Reference already exists" }];
		refs.set(ref, String(json?.sha));
		return [HTTP_CREATED, { ref: json?.ref }];
	};
	const createPull = ({ json }: Sent): Reply => {
		if (!refs.has(`heads/${json?.head}`)) return [HTTP_UNPROCESSABLE, { message: "Validation Failed" }];
		const number = pulls.size + 1;
		pulls.set(number, { state: "open", merged: Boolean(options.merged), head: String(json?.head) });
		return [HTTP_CREATED, { number, html_url: `https://github.com/acme/site/pull/${number}` }];
	};
	const readPull = ({ init, json }: Sent, path: string): Reply => {
		const pull = pulls.get(Number(PULL_PATH.exec(path)?.[1]));
		if (init.method === "PATCH" && pull) pull.state = String(json?.state);
		return [HTTP_OK, { state: pull?.merged ? "closed" : pull?.state, merged: pull?.merged ?? false }];
	};
	const repo = {
		full_name: "acme/site",
		default_branch: "main",
		html_url: "https://github.com/acme/site",
		homepage: SITE,
		archived: false,
	};
	const { transport, sent } = router("/repos/acme/site", [
		["GET", is(""), () => [HTTP_OK, repo]],
		["GET", is("/contents/public/llms.txt"), () => [HTTP_NOT_FOUND, { message: "Not Found" }]],
		["GET", is("/git/ref/heads/main"), () => [HTTP_OK, { object: { sha: refs.get("heads/main") } }]],
		["GET", starts("/git/commits/"), () => [HTTP_OK, { tree: { sha: "t0" } }]],
		[
			"POST",
			is("/git/trees"),
			({ json }) => {
				trees.push(json?.tree as Record<string, unknown>[]);
				return [HTTP_CREATED, { sha: "t1" }];
			},
		],
		["POST", is("/git/commits"), () => [HTTP_CREATED, { sha: "c1" }]],
		["POST", is("/git/refs"), createRef],
		["POST", is("/pulls"), createPull],
		["*", (path) => PULL_PATH.test(path), readPull],
		[
			"DELETE",
			starts("/git/refs/heads/"),
			(_sent, path) => {
				refs.delete(path.replace("/git/refs/", ""));
				return [HTTP_NO_CONTENT, undefined];
			},
		],
		["GET", starts("/branches/"), () => [HTTP_OK, { name: "main" }]],
	]);
	return { refs, pulls, trees, transport, sent };
}

describe("GitHub", () => {
	const llms = validateAsset("llms-txt", { content: "# Acme\n> Chaussures" }, DOMAIN);

	it("opens a pull request from a branch of its own, never writing to the default branch", async () => {
		const repo = fakeGitHub();
		const session = sessionFor(githubConnector, githubSettings, githubToken, repo.transport);
		const done = await githubConnector.apply(session, llms, ctx());
		expect(done).toMatchObject({ status: "pending", link: "https://github.com/acme/site/pull/1" });
		expect(repo.refs.get("heads/main")).toBe("c0");
		expect([...repo.refs.keys()].some((ref) => ref.startsWith("heads/mentazia/llms-txt-"))).toBe(true);
		expect(repo.trees[0]).toEqual([
			{ path: "public/llms.txt", mode: "100644", type: "blob", content: "# Acme\n> Chaussures" },
		]);
		expect(
			repo.sent.some((call) => call.init.method === "PATCH" && call.url.pathname.includes("/git/refs/heads/main")),
		).toBe(false);
		const verification = await githubConnector.verify?.(session, llms, done.undo, ctx());
		expect(verification?.status).toBe("skipped");
	});

	it("closes an open pull request on undo, and opens a revert once merged", async () => {
		const open = fakeGitHub();
		const session = sessionFor(githubConnector, githubSettings, githubToken, open.transport);
		const done = await githubConnector.apply(session, llms, ctx());
		await githubConnector.undo(session, done.undo, ctx());
		expect(open.pulls.get(1)?.state).toBe("closed");
		expect(await githubConnector.gone?.(session, [{ assetId: ASSET_ID, undo: done.undo }])).toEqual([ASSET_ID]);

		const merged = fakeGitHub({ merged: true });
		const mergedSession = sessionFor(githubConnector, githubSettings, githubToken, merged.transport);
		const applied = await githubConnector.apply(mergedSession, llms, ctx());
		await githubConnector.undo(mergedSession, applied.undo, ctx());
		expect(merged.pulls.size).toBe(TWO_PULLS);
		expect(merged.trees[1]).toEqual([{ path: "public/llms.txt", mode: "100644", type: "blob", sha: null }]);
	});

	it("waits for an undo pull request to be merged before calling the change undone", async () => {
		const repo = fakeGitHub({ merged: true });
		const session = sessionFor(githubConnector, githubSettings, githubToken, repo.transport);
		const applied = await githubConnector.apply(session, llms, ctx());
		const first = await githubConnector.undo(session, applied.undo, ctx());
		expect(first).toMatchObject({ pending: { link: "https://github.com/acme/site/pull/2" } });
		const revert = repo.pulls.get(TWO_PULLS);
		if (!revert) throw new Error("revert");
		revert.merged = false;
		const waiting = (first as { pending: { undo: Record<string, unknown> } }).pending.undo;
		expect(await githubConnector.undo(session, waiting, ctx())).toMatchObject({ pending: expect.anything() });
		expect(repo.pulls.size).toBe(TWO_PULLS);
		expect(await githubConnector.gone?.(session, [{ assetId: ASSET_ID, undo: waiting }])).toEqual([]);
		expect((await githubConnector.verify?.(session, llms, waiting, ctx()))?.status).toBe("skipped");

		revert.merged = true;
		expect(await githubConnector.gone?.(session, [{ assetId: ASSET_ID, undo: waiting }])).toEqual([ASSET_ID]);
		expect((await githubConnector.verify?.(session, llms, waiting, ctx()))?.status).toBe("missing");
	});

	it("keeps a merged pull request when a new version replaces it, and closes an open one", async () => {
		const merged = fakeGitHub({ merged: true });
		const mergedSession = sessionFor(githubConnector, githubSettings, githubToken, merged.transport);
		const applied = await githubConnector.apply(mergedSession, llms, ctx());
		await githubConnector.supersede?.(mergedSession, applied.undo, ctx());
		expect(merged.pulls.size).toBe(1);
		expect(merged.sent.some((call) => call.init.method === "PATCH")).toBe(false);

		const open = fakeGitHub();
		const openSession = sessionFor(githubConnector, githubSettings, githubToken, open.transport);
		const pending = await githubConnector.apply(openSession, llms, ctx());
		await githubConnector.supersede?.(openSession, pending.undo, ctx());
		expect(open.pulls.get(1)?.state).toBe("closed");
	});

	it("waits out GitHub's secondary rate limit instead of calling it a missing permission", async () => {
		const sleep = vi.fn(async () => undefined);
		const repo = fakeGitHub();
		let first = true;
		const transport: Transport = async (url, init) => {
			if (!first) return repo.transport(url, init);
			first = false;
			return {
				status: HTTP_FORBIDDEN,
				body: JSON.stringify({ message: "You have exceeded a secondary rate limit" }),
				headers: new Headers({ "retry-after": "2" }),
			};
		};
		const capabilities = await githubConnector.test(
			sessionFor(githubConnector, githubSettings, githubToken, transport, { sleep }),
		);
		expect(capabilities.name).toBe("acme/site");
		expect(sleep).toHaveBeenCalledWith(TWO_SECONDS);

		const reply = (status: number, json: unknown, headers: Record<string, string>) => ({
			status,
			json,
			text: "",
			headers: new Headers(headers),
		});
		const secondary = reply(HTTP_FORBIDDEN, { message: "You have exceeded a secondary rate limit" }, {});
		expect(rateLimitWait(secondary, NOW)).toBeGreaterThan(10_000);
		const primary = reply(
			HTTP_FORBIDDEN,
			{},
			{
				"x-ratelimit-remaining": "0",
				"x-ratelimit-reset": String(NOW / ONE_SECOND + 5),
			},
		);
		expect(rateLimitWait(primary, NOW)).toBe(5 * ONE_SECOND);
		expect(rateLimitWait(reply(HTTP_FORBIDDEN, { message: "Resource not accessible" }, {}), NOW)).toBeNull();
	});

	it("checks write permissions without writing anything", async () => {
		const allowed = await githubConnector.test(
			sessionFor(githubConnector, githubSettings, githubToken, fakeGitHub().transport),
		);
		expect(allowed.checks.find((check) => check.key === "contents")?.ok).toBe(true);
		expect(allowed.checks.find((check) => check.key === "domain")?.ok).toBe(true);
		const readOnly = await githubConnector.test(
			sessionFor(githubConnector, githubSettings, githubToken, fakeGitHub({ canWrite: false }).transport),
		);
		expect(readOnly.checks.find((check) => check.key === "contents")).toMatchObject({
			ok: false,
			detail: "contents=write",
		});
	});

	it("refuses folders that leave the repository", () => {
		expect(githubConnector.settingsSchema.safeParse({ ...githubSettings, contentDir: "../etc" }).success).toBe(false);
		expect(githubConnector.settingsSchema.safeParse({ ...githubSettings, contentDir: "/abs" }).success).toBe(false);
	});
});

/* ---------- Webhook ---------- */

describe("Webhook", () => {
	const settings = { url: "https://hooks.acme.example/mentazia" };
	const secret = { secret: "mzwh1_0123456789abcdefghijklmnop" };

	it("signs each delivery so the receiver can check it, and retries a 503 with the same ids", async () => {
		let calls = 0;
		const { transport, sent } = fakeTransport(() => {
			calls += 1;
			return calls === 1
				? [HTTP_UNAVAILABLE, {}]
				: [HTTP_OK, { status: "draft", link: `${SITE}/faq`, receipt: { entryId: "e1" } }];
		});
		const session = sessionFor(webhookConnector, settings, secret, transport);
		const asset = validateAsset("faq", { items: [{ question: "Livrez-vous ?", answer: "Oui." }] }, DOMAIN);
		const done = await webhookConnector.apply(session, asset, ctx("draft"));
		expect(done).toMatchObject({ status: "draft", link: `${SITE}/faq`, undo: { receipt: { entryId: "e1" } } });
		const [first, second] = sent;
		expect(first?.init.headers["x-mentazia-delivery"]).toBe(second?.init.headers["x-mentazia-delivery"]);
		expect(first?.init.headers["idempotency-key"]).toBe(second?.init.headers["idempotency-key"]);
		const body = second?.init.body ?? "";
		const timestamp = Number(second?.init.headers["x-mentazia-timestamp"]);
		expect(
			verifyWebhookSignature(body, secret.secret, timestamp, second?.init.headers["x-mentazia-signature"] ?? "", NOW),
		).toBe(true);
		expect(JSON.parse(body)).toMatchObject({
			version: "2026-12-01",
			type: "asset.apply",
			mode: "draft",
			asset: { id: ASSET_ID, kind: "faq" },
		});
	});

	it("does not retry a refusal", async () => {
		const { transport, sent } = fakeTransport(() => [HTTP_BAD_REQUEST, { message: "unknown kind" }]);
		const session = sessionFor(webhookConnector, settings, secret, transport);
		const asset = validateAsset("llms-txt", { content: "x" }, DOMAIN);
		await expect(webhookConnector.apply(session, asset, ctx())).rejects.toBeInstanceOf(ApplyError);
		expect(sent).toHaveLength(1);
	});

	it("gives each apply and each undo its own idempotency key, the same again for a retried undo", async () => {
		const { transport, sent } = fakeTransport(() => [HTTP_OK, { link: "javascript:alert(1)" }]);
		const session = sessionFor(webhookConnector, settings, secret, transport);
		const asset = validateAsset("llms-txt", { content: "# Acme" }, DOMAIN);
		const first = await webhookConnector.apply(session, asset, ctx());
		expect(first.link).toBeNull();
		await webhookConnector.undo(session, first.undo, ctx());
		await webhookConnector.undo(session, first.undo, ctx());
		const second = await webhookConnector.apply(session, asset, ctx());
		await webhookConnector.undo(session, second.undo, ctx());
		const keys = sent.map((call) => call.init.headers["idempotency-key"]);
		const [apply1, revert1, revert1Again, apply2, revert2] = keys;
		expect(revert1Again).toBe(revert1);
		expect(new Set([apply1, revert1, apply2, revert2]).size).toBe(4);
	});

	it("documents a stable envelope", () => {
		expect(JSON.parse(webhookBody("ping", { deliveryId: "d", brandId: "b", domain: DOMAIN, now: NOW }))).toEqual({
			version: "2026-12-01",
			type: "ping",
			id: "d",
			createdAt: "2026-12-13T12:00:00.000Z",
			brand: { id: "b", domain: DOMAIN },
		});
	});
});
