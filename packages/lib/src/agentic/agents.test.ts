import { describe, expect, it } from "vitest";
import { BRAND_TOOLS, handleBrandMcp, serverCard } from "./brand-mcp";
import { fakeFetcher } from "./fake-fetch";
import type { FeedItem } from "./feed-spec";
import { pageForms } from "./html-scan";
import { simulateAgentJourney } from "./journey";
import { type BrandKnowledge, EMPTY_PROFILE } from "./knowledge";
import { answerAsk, answerAskStream, parseAsk } from "./nlweb";
import { auditAgentReadiness, type ReadinessCheck, scoreReadiness } from "./readiness";

const SITE = "https://shop.example";
const filler = "Texte lisible ".repeat(120);

const productPage = `<html><body><h1>Sac en wax</h1><p>${filler}</p>
<script type="application/ld+json">${JSON.stringify({
	"@type": "Product",
	name: "Sac en wax",
	image: "/sac.jpg",
	brand: "Acme",
	offers: { "@type": "Offer", price: 15000, priceCurrency: "XOF", availability: "https://schema.org/InStock" },
})}</script>
<form action="/cart/add" method="post"><input type="hidden" name="id" value="1"><button type="submit">Ajouter au panier</button></form>
<a href="/cgv">CGV</a><a href="/retours">Retours</a><a href="/panier">Voir le panier</a>
</body></html>`;

const home = `<html><body><a href="/produit/sac">Sac en wax</a><a href="/cgv">Conditions générales de vente</a>
<a href="/retours">Retours et remboursements</a><a href="/contact">Nous contacter</a><a href="/panier">Panier</a>
<form role="search" action="/" method="get"><input type="search" name="s" aria-label="Rechercher"></form></body></html>`;

const contact = `<html><body><form action="/contact" method="post">
<label for="email">E-mail</label><input id="email" type="email" name="email">
<input type="tel" name="phone"><textarea name="message" aria-label="Message"></textarea>
<div class="g-recaptcha" data-sitekey="x"></div><button>Envoyer</button></form></body></html>`;

function site(extra: Record<string, { status?: number; body: string; headers?: Record<string, string> }> = {}) {
	return fakeFetcher({
		[`${SITE}/`]: { body: home, headers: { server: "cloudflare", "cf-ray": "1" } },
		[`${SITE}/produit/sac`]: { body: productPage },
		[`${SITE}/cgv`]: { body: `<p>${filler}</p>` },
		[`${SITE}/retours`]: { body: "<p>Court.</p>" },
		[`${SITE}/contact`]: { body: contact },
		[`${SITE}/robots.txt`]: { body: "User-agent: ChatGPT-User\nDisallow: /produit/\n\nUser-agent: *\nAllow: /" },
		[`${SITE}/llms.txt`]: {
			body: "# Acme\n> Sacs en wax\n\n## Pages\n- [Boutique](https://shop.example/produit/sac)\n",
		},
		...extra,
	});
}

function byId(checks: readonly ReadinessCheck[]) {
	return Object.fromEntries(checks.map((check) => [check.id, check]));
}

describe("agent readiness audit", () => {
	it("grades a shop's feed, product data, policies, forms, CAPTCHA and robots rules", async () => {
		const { fetcher } = site();
		const result = await auditAgentReadiness({
			website: "shop.example",
			feed: { total: 10, valid: 6, sampleUrls: [`${SITE}/produit/sac`] },
			hostedMcp: true,
			fetcher,
		});
		const checks = byId(result.checks);
		expect(result.ecommerce).toBe(true);
		expect(checks["product-feed"]).toMatchObject({ status: "warn", details: { total: 10, valid: 6 } });
		expect(checks["product-data"]?.status).toBe("warn");
		expect(checks["product-data"]?.details.missing).toEqual(["gtin", "shipping", "returns"]);
		expect(checks["policies-readable"]).toMatchObject({
			status: "fail",
			details: { readable: ["terms"], missing: ["shipping"] },
		});
		expect(checks["forms-accessible"]?.details).toMatchObject({ labelled: 67, autocomplete: 0 });
		expect(checks.captcha).toMatchObject({ status: "warn", details: { kinds: ["recaptcha"] } });
		expect(checks["agent-robots"]).toMatchObject({ status: "warn", details: { blockedPaths: ["/produit/sac"] } });
		expect(checks["llms-txt"]?.status).toBe("pass");
		expect(checks["agent-endpoints"]).toMatchObject({ status: "warn", details: { hostedMcp: true } });
		expect(checks["web-bot-auth"]).toMatchObject({ status: "warn", details: { protection: ["Cloudflare"] } });
		expect(result.score).toBeGreaterThan(0);
		expect(result.score).toBeLessThan(70);
	});

	it("fails the CAPTCHA check on a bot challenge page and announces endpoints from the AI catalog", async () => {
		const { fetcher } = site({
			[`${SITE}/contact`]: {
				status: 403,
				body: "<title>Just a moment...</title><script>window._cf_chl_opt={}</script>",
				headers: { "cf-mitigated": "challenge" },
			},
			[`${SITE}/.well-known/ai-catalog.json`]: {
				body: JSON.stringify({ specVersion: "1.0", entries: [{ type: "application/mcp-server-card+json", url: "x" }] }),
			},
		});
		const result = await auditAgentReadiness({ website: SITE, feed: null, hostedMcp: false, fetcher });
		const checks = byId(result.checks);
		expect(checks.captcha?.status).toBe("fail");
		expect(checks["web-bot-auth"]?.status).toBe("fail");
		expect(checks["agent-endpoints"]?.status).toBe("pass");
	});

	it("leaves shop-only checks out of a service site's score", async () => {
		const { fetcher } = fakeFetcher({
			[`${SITE}/`]: { body: `<p>${filler}</p><a href="/tarifs">Tarifs</a>` },
			[`${SITE}/tarifs`]: { body: `<p>${filler}</p>` },
		});
		const result = await auditAgentReadiness({ website: SITE, feed: null, hostedMcp: false, fetcher });
		const checks = byId(result.checks);
		expect(result.ecommerce).toBe(false);
		expect(checks["product-feed"]?.status).toBe("skip");
		expect(checks["ucp-profile"]?.status).toBe("skip");
		expect(scoreReadiness(result.checks)).toBe(result.score);
	});
});

describe("form reading", () => {
	it("counts wrapped labels and aria labels, and wants autocomplete on personal fields", () => {
		const [form] = pageForms(
			'<form><label>Nom <input name="nom" autocomplete="name"></label><input type="email" name="mail" aria-label="E-mail" autocomplete="off"><input type="submit" value="OK"></form>',
			SITE,
		);
		expect(form?.fields).toEqual([
			{ name: "nom", type: "text", labelled: true, personal: true, autocomplete: true },
			{ name: "mail", type: "email", labelled: true, personal: true, autocomplete: false },
		]);
		expect(form?.submit).toBe("OK");
	});
});

describe("agent journey simulation", () => {
	it("finds the product through the site search and walks to the cart without submitting", async () => {
		const { fetcher, calls } = site({
			[`${SITE}/?s=sac+wax`]: { body: '<a href="/produit/sac">Sac en wax</a>' },
			[`${SITE}/panier`]: { body: "<p>Votre panier est vide</p>" },
		});
		const report = await simulateAgentJourney({ website: SITE, query: "sac wax", fetcher });
		expect(report.steps.map((step) => [step.id, step.status])).toEqual([
			["find", "pass"],
			["read", "pass"],
			["price", "pass"],
			["action", "pass"],
			["conditions", "warn"],
			["next-step", "skip"],
		]);
		expect(report.steps[0]?.details.via).toBe("site-search");
		expect(report.steps[3]?.details.kind).toBe("form");
		expect(calls.every((url) => !url.includes("/cart/add"))).toBe(true);
	});

	it("prefers the brand's feed and reports a page it cannot find", async () => {
		const { fetcher } = site();
		const found = await simulateAgentJourney({
			website: SITE,
			query: "wax",
			catalog: [{ title: "Sac en wax", url: `${SITE}/produit/sac` }],
			fetcher,
		});
		expect(found.steps[0]?.details.via).toBe("catalog");
		const missing = await simulateAgentJourney({ website: SITE, query: "parapluie", fetcher });
		expect(missing.steps).toHaveLength(1);
		expect(missing.score).toBe(0);
	});
});

const product: FeedItem = {
	item_id: "SKU-1",
	title: "Sac en wax",
	description: "Sac cousu main à Dakar",
	url: `${SITE}/produit/sac`,
	brand: "Acme",
	seller_name: "Acme",
	image_url: `${SITE}/sac.jpg`,
	availability: "in_stock",
	price: "15000 XOF",
	target_countries: ["SN"],
	store_country: "SN",
	is_eligible_search: true,
	is_eligible_checkout: false,
};

const knowledge: BrandKnowledge = {
	brand: { name: "Acme", website: SITE },
	profile: {
		...EMPTY_PROFILE,
		summary: "Maroquinerie en wax",
		faq: [{ question: "Livrez-vous à Thiès ?", answer: "Oui, en 48 heures." }],
		locations: [{ name: "Boutique Plateau", address: "Rue 1, Dakar", hours: "Lu-Sa 9h-19h", phone: "", url: "" }],
	},
	facts: [
		{ category: "founded", label: "Année de création", value: "2015", evidence: "", updatedAt: "2026-01-01T00:00:00Z" },
	],
	products: [product, { ...product, item_id: "SKU-2", title: "Pochette en cuir", availability: "out_of_stock" }],
	updatedAt: "2026-12-01T00:00:00Z",
};

const INFO = { name: "mentazia-brand", title: "Acme", version: "1.0.0" };
const load = async () => knowledge;

function modernHeaders(method: string, name?: string): Headers {
	return new Headers({
		"mcp-protocol-version": "2026-07-28",
		"mcp-method": method,
		...(name ? { "mcp-name": name } : {}),
	});
}

function modern(method: string, params: Record<string, unknown> = {}) {
	return {
		jsonrpc: "2.0",
		id: 1,
		method,
		params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
	};
}

describe("Brand MCP protocol", () => {
	it("answers a 2025-11-25 client's handshake without a session and lists read-only tools", async () => {
		const init = await handleBrandMcp(
			{ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {} } },
			new Headers(),
			load,
			INFO,
		);
		expect(init.body).toMatchObject({ result: { protocolVersion: "2025-06-18", serverInfo: INFO } });
		const notified = await handleBrandMcp(
			{ jsonrpc: "2.0", method: "notifications/initialized" },
			new Headers(),
			load,
			INFO,
		);
		expect(notified.status).toBe(202);
		const list = await handleBrandMcp(
			{ jsonrpc: "2.0", id: 1, method: "tools/list" },
			new Headers({ "mcp-protocol-version": "2025-06-18" }),
			load,
			INFO,
		);
		const tools = (list.body as { result: { tools: Array<{ name: string; annotations: { readOnlyHint: boolean } }> } })
			.result.tools;
		expect(tools.map((tool) => tool.name)).toEqual(BRAND_TOOLS.map((tool) => tool.name));
		expect(tools.every((tool) => tool.annotations.readOnlyHint)).toBe(true);
	});

	it("serves 2026-07-28 requests statelessly, with discovery and per-result metadata", async () => {
		const discover = await handleBrandMcp(modern("server/discover"), modernHeaders("server/discover"), load, INFO);
		expect(discover.body).toMatchObject({
			result: { resultType: "complete", supportedVersions: ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"] },
		});
		const call = await handleBrandMcp(
			modern("tools/call", { name: "search_products", arguments: { query: "sac wax", in_stock_only: true } }),
			modernHeaders("tools/call", "search_products"),
			load,
			INFO,
		);
		const result = (
			call.body as { result: { structuredContent: { products: Array<{ item_id: string }> }; _meta: object } }
		).result;
		expect(result.structuredContent.products.map((item) => item.item_id)).toEqual(["SKU-1"]);
		expect(result._meta).toEqual({ "io.modelcontextprotocol/serverInfo": INFO });
	});

	it("rejects mismatched headers, unknown versions and unknown methods as the spec says", async () => {
		const mismatch = await handleBrandMcp(
			modern("tools/call", { name: "get_product", arguments: { item_id: "SKU-1" } }),
			modernHeaders("tools/call", "search_products"),
			load,
			INFO,
		);
		expect(mismatch.status).toBe(400);
		expect(mismatch.body).toMatchObject({ error: { code: -32020 } });
		const version = await handleBrandMcp(
			{ ...modern("tools/list"), params: { _meta: { "io.modelcontextprotocol/protocolVersion": "1900-01-01" } } },
			new Headers({ "mcp-protocol-version": "1900-01-01", "mcp-method": "tools/list" }),
			load,
			INFO,
		);
		expect(version.body).toMatchObject({ error: { code: -32022, data: { requested: "1900-01-01" } } });
		const unknown = await handleBrandMcp(
			modern("sampling/createMessage"),
			modernHeaders("sampling/createMessage"),
			load,
			INFO,
		);
		expect(unknown.status).toBe(404);
		const batch = await handleBrandMcp([modern("tools/list")], new Headers(), load, INFO);
		expect(batch.status).toBe(400);
	});

	it("lists the best-matching products first, whatever their order in the catalog", async () => {
		const catalog: BrandKnowledge = {
			...knowledge,
			products: [
				{ ...product, item_id: "SKU-A", title: "Pochette", description: "Petite pochette en wax" },
				{ ...product, item_id: "SKU-B", title: "Sac en wax bleu", description: "Grand sac en wax bleu" },
			],
		};
		const call = await handleBrandMcp(
			{
				jsonrpc: "2.0",
				id: 3,
				method: "tools/call",
				params: { name: "search_products", arguments: { query: "sac wax bleu" } },
			},
			new Headers(),
			async () => catalog,
			INFO,
		);
		const found = (call.body as { result: { structuredContent: { products: Array<{ item_id: string }> } } }).result
			.structuredContent.products;
		expect(found.map((item) => item.item_id)).toEqual(["SKU-B", "SKU-A"]);
	});

	it("reports a bad argument as a tool error the model can read", async () => {
		const call = await handleBrandMcp(
			{ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_product", arguments: { item_id: "nope" } } },
			new Headers(),
			load,
			INFO,
		);
		expect(call.body).toMatchObject({ result: { isError: true, content: [{ text: "No product with item_id nope" }] } });
	});

	it("answers questions only from the verified entries", async () => {
		const call = await handleBrandMcp(
			{
				jsonrpc: "2.0",
				id: 3,
				method: "tools/call",
				params: { name: "answer_question", arguments: { query: "livraison Thiès" } },
			},
			new Headers(),
			load,
			INFO,
		);
		const results = (call.body as { result: { structuredContent: { results: Array<{ type: string }> } } }).result
			.structuredContent.results;
		expect(results[0]?.type).toBe("faq");
	});

	it("describes itself in a Server Card", () => {
		const card = serverCard({
			endpoint: "https://app.example/api/brand-mcp/mzm_x",
			brandName: "Acme",
			brandSlug: "acme",
			website: SITE,
			host: "app.example",
		});
		expect(card).toMatchObject({
			name: "app.example/brand-acme",
			remotes: [{ type: "streamable-http", url: "https://app.example/api/brand-mcp/mzm_x" }],
		});
	});
});

describe("NLWeb ask", () => {
	it("parses the v0.55 body and the query-string form", () => {
		expect(parseAsk({ query: { text: "sac" }, prefer: { mode: "list, summarize" } }, new URLSearchParams())).toEqual({
			ok: true,
			request: { query: "sac", modes: ["list", "summarize"], streaming: false },
		});
		expect(parseAsk(null, new URLSearchParams("query=sac&streaming=true"))).toMatchObject({
			ok: true,
			request: { streaming: true },
		});
		expect(parseAsk({ query: { text: "sac" }, prefer: { mode: "generate" } }, new URLSearchParams())).toEqual({
			ok: false,
			code: "UNSUPPORTED_MODE",
		});
	});

	it("returns schema.org results, a failure when nothing matches, and the same as events", () => {
		const answer = answerAsk({ query: "boutique Dakar", modes: ["list", "summarize"], streaming: false }, knowledge);
		expect(answer._meta).toMatchObject({ response_type: "answer", version: "0.55" });
		expect((answer.results as Array<{ "@type": string }>)[0]?.["@type"]).toBe("LocalBusiness");
		expect(answer.summary).toContain("Acme");
		expect(answerAsk({ query: "parapluie", modes: ["list"], streaming: false }, knowledge)).toMatchObject({
			_meta: { response_type: "failure" },
			error: { code: "NO_RESULTS" },
		});
		const stream = answerAskStream({ query: "sac", modes: ["list"], streaming: true }, knowledge);
		expect(stream.startsWith("event: start\n")).toBe(true);
		expect(stream.trim().endsWith("data: {}")).toBe(true);
	});
});
