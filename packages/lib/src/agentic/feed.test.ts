import { describe, expect, it } from "vitest";
import { fakeFetcher } from "./fake-fetch";
import { buildFeed, type FeedDefaults, renderGoogleXml, renderJsonl, renderTsv } from "./feed-build";
import { loadSourceProducts, parseCsv, parseCsvProducts } from "./feed-sources";
import { formatMoney, isValidGtin, validateFeedItem } from "./feed-spec";
import { extractJsonLdProducts } from "./jsonld";

const DEFAULTS: FeedDefaults = {
	brandName: "Acme",
	sellerName: "Acme SARL",
	website: "https://shop.example",
	storeCountry: "SN",
	targetCountries: ["SN"],
	currency: "XOF",
	shippingPrice: "",
	acceptsReturns: true,
	returnDays: 14,
	returnPolicyUrl: "https://shop.example/retours",
	privacyUrl: "",
	termsUrl: "",
};

const VALID_ROW = {
	item_id: "SKU-1",
	title: "Sac en wax",
	description: "Sac cousu main",
	url: "https://shop.example/p/sac",
	brand: "Acme",
	seller_name: "Acme",
	image_url: "https://shop.example/sac.jpg",
	availability: "in_stock",
	price: "15000 XOF",
	target_countries: ["SN"],
	store_country: "SN",
	gtin: "4006381333931",
	shipping_price: "2000 XOF",
	accepts_returns: true,
	is_eligible_search: true,
	is_eligible_checkout: false,
};

describe("OpenAI product feed rules", () => {
	it("accepts a complete row without any issue", () => {
		expect(validateFeedItem(VALID_ROW)).toEqual([]);
	});

	it("rejects a row missing required fields or with values the spec refuses", () => {
		const issues = validateFeedItem({
			...VALID_ROW,
			image_url: "",
			availability: "available",
			price: "15 000 FCFA",
			target_countries: ["sn"],
		});
		const errors = issues.filter((issue) => issue.level === "error").map((issue) => `${issue.field}:${issue.code}`);
		expect(errors).toEqual([
			"image_url:missing",
			"price:invalid-price",
			"availability:invalid-availability",
			"target_countries:invalid-country",
		]);
	});

	it("checks the GS1 check digit and drops a bad GTIN or sale price instead of the row", () => {
		expect(isValidGtin("4006381333931")).toBe(true);
		expect(isValidGtin("4006381333932")).toBe(false);
		const [row] = buildFeed(
			[
				{
					id: "a",
					groupId: null,
					title: "Sac",
					description: "",
					url: "https://shop.example/a",
					brand: null,
					images: ["https://shop.example/a.jpg"],
					availability: "in_stock",
					price: 10000,
					salePrice: 12000,
					currency: "XOF",
					gtin: "123",
					mpn: null,
					category: null,
					condition: null,
					color: null,
					size: null,
					shippingPrice: null,
					acceptsReturns: null,
					returnDays: null,
					returnPolicyUrl: null,
				},
			],
			DEFAULTS,
		);
		expect(row?.valid).toBe(true);
		expect(row?.item.gtin).toBeUndefined();
		expect(row?.item.sale_price).toBeUndefined();
		expect(row?.item.price).toBe("10000 XOF");
		expect(row?.item.description).toBe("Sac");
		expect(row?.item.return_deadline_in_days).toBe(14);
	});

	it("writes amounts with the currency's own decimals", () => {
		expect(formatMoney(79.9, "USD")).toBe("79.90 USD");
		expect(formatMoney(15000, "XOF")).toBe("15000 XOF");
		expect(formatMoney(10, "FCFA")).toBeNull();
	});

	it("flags an id used twice", () => {
		const product = {
			id: "dup",
			groupId: null,
			title: "A",
			description: "A",
			url: "https://shop.example/a",
			brand: "Acme",
			images: ["https://shop.example/a.jpg"],
			availability: "in_stock" as const,
			price: 1,
			salePrice: null,
			currency: "EUR",
			gtin: null,
			mpn: null,
			category: null,
			condition: null,
			color: null,
			size: null,
			shippingPrice: null,
			acceptsReturns: null,
			returnDays: null,
			returnPolicyUrl: null,
		};
		const rows = buildFeed([product, product], { ...DEFAULTS, currency: "EUR" });
		expect(rows.map((row) => row.valid)).toEqual([true, false]);
	});
});

describe("Shopify import", () => {
	const products = {
		products: [
			{
				id: 1,
				title: "Chemise",
				handle: "chemise",
				body_html: "<p>En <b>lin</b></p>",
				vendor: "Acme",
				product_type: "Chemises",
				images: [{ src: "https://cdn.shop.example/1.jpg" }],
				variants: [
					{ id: 11, title: "S", price: "25.00", compare_at_price: "30.00", available: true, barcode: "" },
					{ id: 12, title: "M", price: "25.00", compare_at_price: null, available: false },
				],
			},
		],
	};

	it("reads every variant with its stock, sale price and the shop's currency", async () => {
		const { fetcher, calls } = fakeFetcher({
			"https://shop.example/meta.json": { body: JSON.stringify({ currency: "EUR" }) },
			"https://shop.example/products.json?limit=250&page=1": { body: JSON.stringify(products) },
		});
		const result = await loadSourceProducts({
			source: "auto",
			website: "https://shop.example/",
			currency: null,
			fetcher,
		});
		expect(result.source).toBe("shopify");
		expect(result.products).toHaveLength(2);
		const [small, medium] = result.products;
		expect(small).toMatchObject({
			id: "shopify-11",
			groupId: "shopify-1",
			title: "Chemise - S",
			description: "En lin",
			url: "https://shop.example/products/chemise?variant=11",
			price: 30,
			salePrice: 25,
			currency: "EUR",
			availability: "in_stock",
		});
		expect(medium?.availability).toBe("out_of_stock");
		// One page shorter than the page size ends the paging.
		expect(calls.filter((url) => url.includes("products.json"))).toHaveLength(1);
	});
});

describe("WooCommerce import", () => {
	const payload = [
		{
			id: 7,
			name: "Huile de karité",
			permalink: "https://shop.example/produit/karite",
			description: "<p>Pure</p>",
			prices: {
				price: "450000",
				regular_price: "500000",
				sale_price: "450000",
				currency_code: "XOF",
				currency_minor_unit: 2,
			},
			images: [{ src: "https://shop.example/k.jpg" }],
			categories: [{ name: "Beauté" }],
			is_in_stock: true,
			stock_availability: { class: "on-backorder" },
			brands: [{ name: "Karité Bio" }],
		},
	];

	it("falls back to the query-string route and converts minor units", async () => {
		const { fetcher } = fakeFetcher({
			"https://shop.example/?rest_route=/wc/store/v1/products&per_page=100&page=1": { body: JSON.stringify(payload) },
		});
		const result = await loadSourceProducts({
			source: "woocommerce",
			website: "https://shop.example",
			currency: null,
			fetcher,
		});
		expect(result.products[0]).toMatchObject({
			id: "woo-7",
			price: 5000,
			salePrice: 4500,
			currency: "XOF",
			availability: "backorder",
			brand: "Karité Bio",
			category: "Beauté",
		});
	});
});

describe("JSON-LD import", () => {
	const page = `<html><head><script type="application/ld+json">${JSON.stringify({
		"@context": "https://schema.org",
		"@graph": [
			{ "@type": "WebSite", name: "Acme" },
			{
				"@type": "ProductGroup",
				name: "Pagne",
				productGroupID: "PG1",
				brand: { "@type": "Brand", name: "Acme" },
				image: ["/img/pagne.jpg"],
				hasVariant: [
					{
						"@type": "Product",
						name: "Pagne bleu",
						sku: "PG1-B",
						gtin13: "4006381333931",
						offers: {
							"@type": "Offer",
							price: "12000",
							priceCurrency: "XOF",
							availability: "https://schema.org/InStock",
							shippingDetails: { shippingRate: { value: 1500, currency: "XOF" } },
							hasMerchantReturnPolicy: {
								returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
								merchantReturnDays: 7,
							},
						},
					},
				],
			},
		],
	})}</script></head></html>`;

	it("reads variants with price, shipping and return terms", () => {
		const [product] = extractJsonLdProducts(page, "https://shop.example/p/pagne");
		expect(product).toMatchObject({
			name: "Pagne bleu",
			brand: "Acme",
			gtin: "4006381333931",
			groupId: "PG1",
			images: ["https://shop.example/img/pagne.jpg"],
			offer: {
				price: 12000,
				currency: "XOF",
				availability: "in_stock",
				shippingPrice: 1500,
				returnDays: 7,
				acceptsReturns: true,
			},
		});
	});

	it("crawls the sitemap's product pages when no shop API answers", async () => {
		const { fetcher } = fakeFetcher({
			"https://shop.example/robots.txt": { body: "User-agent: *\nAllow: /\nSitemap: https://shop.example/sm.xml" },
			"https://shop.example/sm.xml": {
				body: "<urlset><url><loc>https://shop.example/blog/a</loc></url><url><loc>https://shop.example/produit/pagne</loc></url></urlset>",
			},
			"https://shop.example/produit/pagne": { body: page },
		});
		const result = await loadSourceProducts({
			source: "jsonld",
			website: "https://shop.example",
			currency: null,
			fetcher,
		});
		expect(result.products.map((product) => product.title)).toEqual(["Pagne bleu"]);
	});
});

describe("CSV import", () => {
	it("reads semicolons, quoted cells and French column names and values", () => {
		const csv =
			'﻿référence;nom;lien;image;prix;disponibilité;description\nA1;"Bissap; 1 L";https://shop.example/b;https://shop.example/b.jpg;"1 500 FCFA";en stock;"Ligne 1\nLigne ""2"""\n';
		expect(parseCsv(csv)[0]?.description).toBe('Ligne 1\nLigne "2"');
		const [product] = parseCsvProducts(csv, "XOF");
		expect(product).toMatchObject({
			id: "A1",
			title: "Bissap; 1 L",
			price: 1500,
			currency: "FCFA",
			availability: "in_stock",
		});
	});

	it("uses the default currency when the price has none", () => {
		const [product] = parseCsvProducts("id,title,link,price\n1,Thé,https://shop.example/t,19.99\n", "EUR");
		expect(product).toMatchObject({ price: 19.99, currency: "EUR" });
	});
});

describe("hosted feed files", () => {
	const item = { ...VALID_ROW, title: 'Sac "wax" & <cuir>', availability: "pre_order" };

	it("renders JSON Lines and a TSV whose header follows the spec order", () => {
		expect(renderJsonl([item]).trim().split("\n")).toHaveLength(1);
		const [header, line] = renderTsv([item]).split("\n");
		expect(header?.split("\t").slice(0, 3)).toEqual(["item_id", "title", "description"]);
		expect(line).toContain('["SN"]');
	});

	it("renders Google Merchant XML with escaped text and Google's availability names", () => {
		const xml = renderGoogleXml([item, { ...item, item_id: "U", availability: "unknown" }], {
			title: "Acme",
			link: "https://shop.example",
		});
		expect(xml).toContain("<title>Sac &quot;wax&quot; &amp; &lt;cuir&gt;</title>");
		expect(xml).toContain("<g:availability>preorder</g:availability>");
		expect(xml).toContain("<g:shipping><g:country>SN</g:country><g:price>2000 XOF</g:price></g:shipping>");
		expect(xml).not.toContain("<g:id>U</g:id>");
	});
});
