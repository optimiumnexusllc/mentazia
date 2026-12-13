/**
 * Where a brand's products come from: a Shopify store's public `/products.json`, the
 * WooCommerce Store API (`/wp-json/wc/store/v1/products`), the Product JSON-LD of the pages
 * its sitemap lists, or a CSV file the brand uploads. Every request goes through safeFetch.
 */

import { readSitemap } from "../search-engines/sitemap";
import { currencyCode, parseAmount, parsePrice } from "../shopping/price";
import { parseRobots } from "../site-audit/robots";
import { type FetchedPage, type SafeFetchOptions, safeFetch } from "../site-audit/safe-fetch";
import type { Availability } from "./feed-spec";
import { extractJsonLdProducts, type JsonLdProduct, plainText } from "./jsonld";

export type Fetcher = (url: URL, options?: SafeFetchOptions) => Promise<FetchedPage | null>;

export type FeedSourceKind = "shopify" | "woocommerce" | "jsonld" | "csv";

export interface SourceProduct {
	id: string;
	groupId: string | null;
	title: string;
	description: string;
	url: string;
	brand: string | null;
	images: string[];
	availability: Availability;
	price: number | null;
	salePrice: number | null;
	currency: string | null;
	gtin: string | null;
	mpn: string | null;
	category: string | null;
	condition: string | null;
	color: string | null;
	size: string | null;
	shippingPrice: number | null;
	acceptsReturns: boolean | null;
	returnDays: number | null;
	returnPolicyUrl: string | null;
}

export interface SourceResult {
	source: FeedSourceKind;
	products: SourceProduct[];
	/** Pages or API calls made, for the refresh report. */
	requests: number;
}

export const MAX_PRODUCTS = 2000;
const SHOPIFY_PAGE_SIZE = 250;
const SHOPIFY_MAX_PAGES = 8;
const WOO_PAGE_SIZE = 100;
const WOO_MAX_PAGES = 20;
const JSONLD_MAX_PAGES = 60;
const JSONLD_CONCURRENCY = 4;
const API_MAX_BYTES = 8_000_000;
const JSON_ACCEPT = "application/json,*/*;q=0.5";
const HTTP_OK = 200;
const DECIMAL_BASE = 10;
const DEFAULT_MINOR_UNIT = 2;
const MAX_ID_CHARS = 100;
// A byte-order mark at the start: matches "\uFEFFid,title", dropped before parsing.
const BOM = /^\uFEFF/;
// A line ending: matches "\r\n" or "\n".
const LINE_END = /\r?\n/;
// Whitespace between an amount and its code: matches the space in "19.99 EUR".
const GAP = /\s+/;

const BLANK: Omit<SourceProduct, "id" | "title" | "url"> = {
	groupId: null,
	description: "",
	brand: null,
	images: [],
	availability: "unknown",
	price: null,
	salePrice: null,
	currency: null,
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

function parseJson(page: FetchedPage | null): unknown {
	if (!page || page.status !== HTTP_OK) return null;
	try {
		return JSON.parse(page.body);
	} catch {
		return null;
	}
}

function record(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function list(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | null {
	if (typeof value === "number") return String(value);
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

function amount(value: unknown): number | null {
	const parsed = typeof value === "number" ? value : Number(text(value) ?? NaN);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** Fetches numbered pages one after another until a short or empty page. */
async function paged<T>(
	maxPages: number,
	pageSize: number,
	load: (page: number) => Promise<T[] | null>,
): Promise<{ items: T[]; requests: number; first: T[] | null }> {
	const pages = Array.from({ length: maxPages }, (_, index) => index + 1);
	const state = { items: [] as T[], requests: 0, first: null as T[] | null, done: false };
	await pages.reduce(async (previous, page) => {
		await previous;
		if (state.done) return;
		const batch = await load(page);
		state.requests += 1;
		if (page === 1) state.first = batch;
		state.items.push(...(batch ?? []));
		state.done = !batch || batch.length < pageSize || state.items.length >= MAX_PRODUCTS;
	}, Promise.resolve());
	return { items: state.items.slice(0, MAX_PRODUCTS), requests: state.requests, first: state.first };
}

/* Shopify ---------------------------------------------------------------- */

const SHOPIFY_DEFAULT_VARIANT = "Default Title";
const SHOPIFY_AVAILABILITY: Record<string, Availability> = { true: "in_stock", false: "out_of_stock" };

function shopifyVariant(
	product: Record<string, unknown>,
	variant: Record<string, unknown>,
	origin: string,
	currency: string | null,
	many: boolean,
): SourceProduct | null {
	const productId = text(product.id);
	const variantId = text(variant.id);
	const handle = text(product.handle);
	const title = text(product.title);
	if (!productId || !variantId || !handle || !title) return null;
	const variantTitle = text(variant.title);
	const price = amount(variant.price);
	const compareAt = amount(variant.compare_at_price);
	const onSale = price !== null && compareAt !== null && compareAt > price;
	const featured = text(record(variant.featured_image).src);
	const images = list(product.images)
		.map((image) => text(record(image).src))
		.filter((src): src is string => Boolean(src));
	return {
		...BLANK,
		id: `shopify-${variantId}`,
		groupId: many ? `shopify-${productId}` : null,
		title: variantTitle && variantTitle !== SHOPIFY_DEFAULT_VARIANT ? `${title} - ${variantTitle}` : title,
		description: plainText(text(product.body_html) ?? ""),
		url: `${origin}/products/${encodeURIComponent(handle)}${many ? `?variant=${variantId}` : ""}`,
		brand: text(product.vendor),
		images: [...new Set([featured, ...images].filter((src): src is string => Boolean(src)))],
		availability: SHOPIFY_AVAILABILITY[String(variant.available)] ?? "unknown",
		price: onSale ? compareAt : price,
		salePrice: onSale ? price : null,
		currency,
		gtin: text(variant.barcode),
		category: text(product.product_type),
	};
}

export function parseShopifyProducts(payload: unknown, origin: string, currency: string | null): SourceProduct[] {
	return list(record(payload).products).flatMap((raw) => {
		const product = record(raw);
		const variants = list(product.variants).map(record);
		return variants
			.map((variant) => shopifyVariant(product, variant, origin, currency, variants.length > 1))
			.filter((item): item is SourceProduct => item !== null);
	});
}

export async function fetchShopify(
	origin: string,
	fetcher: Fetcher,
	currency: string | null,
): Promise<SourceResult | null> {
	const meta = record(parseJson(await fetcher(new URL("/meta.json", origin), { accept: JSON_ACCEPT })));
	const shopCurrency = text(meta.currency) ?? currency;
	const result = await paged(SHOPIFY_MAX_PAGES, SHOPIFY_PAGE_SIZE, async (page) => {
		const url = new URL(`/products.json?limit=${SHOPIFY_PAGE_SIZE}&page=${page}`, origin);
		const payload = parseJson(await fetcher(url, { accept: JSON_ACCEPT, maxBytes: API_MAX_BYTES }));
		const products = record(payload).products;
		return Array.isArray(products) ? products : null;
	});
	if (!result.first) return null;
	return {
		source: "shopify",
		products: parseShopifyProducts({ products: result.items }, origin, shopCurrency).slice(0, MAX_PRODUCTS),
		requests: result.requests + 1,
	};
}

/* WooCommerce ------------------------------------------------------------- */

const WOO_AVAILABILITY: Record<string, Availability> = {
	"in-stock": "in_stock",
	"out-of-stock": "out_of_stock",
	"on-backorder": "backorder",
	"available-on-backorder": "backorder",
};

/** The Store API gives prices in minor units as strings: "1999" with minor unit 2 is 19.99. */
function minor(value: unknown, unit: number): number | null {
	const raw = amount(value);
	return raw === null ? null : raw / DECIMAL_BASE ** unit;
}

function wooAvailability(product: Record<string, unknown>): Availability {
	const stock = record(product.stock_availability);
	const fromClass = WOO_AVAILABILITY[text(stock.class) ?? ""];
	if (fromClass) return fromClass;
	if (product.is_on_backorder === true) return "backorder";
	if (product.is_in_stock === true) return "in_stock";
	return product.is_in_stock === false ? "out_of_stock" : "unknown";
}

function wooProduct(raw: unknown): SourceProduct | null {
	const product = record(raw);
	const id = text(product.id);
	const title = text(product.name);
	const url = text(product.permalink);
	if (!id || !title || !url) return null;
	const prices = record(product.prices);
	const unit = amount(prices.currency_minor_unit) ?? DEFAULT_MINOR_UNIT;
	const regular = minor(prices.regular_price, unit);
	const current = minor(prices.price, unit);
	const sale = minor(prices.sale_price, unit);
	const onSale = regular !== null && sale !== null && sale > 0 && sale < regular;
	const description = plainText(text(product.description) ?? text(product.short_description) ?? "");
	return {
		...BLANK,
		id: `woo-${id}`,
		title: plainText(title),
		description,
		url,
		brand: text(record(list(product.brands)[0]).name),
		images: list(product.images)
			.map((image) => text(record(image).src))
			.filter((src): src is string => Boolean(src)),
		availability: wooAvailability(product),
		price: onSale ? regular : (regular ?? current),
		salePrice: onSale ? sale : null,
		currency: text(prices.currency_code),
		category:
			list(product.categories)
				.map((category) => text(record(category).name))
				.filter(Boolean)
				.join(" > ") || null,
	};
}

export function parseWooProducts(payload: unknown): SourceProduct[] {
	return list(payload)
		.map(wooProduct)
		.filter((item): item is SourceProduct => item !== null);
}

export async function fetchWooCommerce(origin: string, fetcher: Fetcher): Promise<SourceResult | null> {
	const load = (base: (page: number) => URL) => async (page: number) => {
		const payload = parseJson(await fetcher(base(page), { accept: JSON_ACCEPT, maxBytes: API_MAX_BYTES }));
		return Array.isArray(payload) ? payload : null;
	};
	const pretty = (page: number) =>
		new URL(`/wp-json/wc/store/v1/products?per_page=${WOO_PAGE_SIZE}&page=${page}`, origin);
	// Sites without pretty permalinks only answer on the query-string route.
	const plain = (page: number) =>
		new URL(`/?rest_route=/wc/store/v1/products&per_page=${WOO_PAGE_SIZE}&page=${page}`, origin);
	const first = await paged(WOO_MAX_PAGES, WOO_PAGE_SIZE, load(pretty));
	const result = first.first ? first : await paged(WOO_MAX_PAGES, WOO_PAGE_SIZE, load(plain));
	if (!result.first) return null;
	return {
		source: "woocommerce",
		products: parseWooProducts(result.items),
		requests: first.requests + (first.first ? 0 : result.requests),
	};
}

/* JSON-LD from sitemap pages --------------------------------------------- */

// Product-looking paths: matches "/products/blue-shirt" or "/produit/sac", not "/blog/post".
const PRODUCT_PATH = /\/(products?|produits?|boutique|shop|store|p|item|articles?)\//i;

export function fromJsonLd(product: JsonLdProduct): SourceProduct {
	const offer = product.offer;
	const id = product.sku ?? product.gtin ?? product.url;
	return {
		...BLANK,
		id: id.length > MAX_ID_CHARS ? id.slice(-MAX_ID_CHARS) : id,
		groupId: product.groupId,
		title: product.name,
		description: product.description,
		url: offer?.url ?? product.url,
		brand: product.brand,
		images: product.images,
		availability: offer?.availability ?? "unknown",
		price: offer?.price ?? null,
		currency: offer?.currency ?? null,
		gtin: product.gtin,
		mpn: product.mpn,
		category: product.category,
		condition: product.condition,
		color: product.color,
		size: product.size,
		shippingPrice: offer?.shippingPrice ?? null,
		acceptsReturns: offer?.acceptsReturns ?? null,
		returnDays: offer?.returnDays ?? null,
		returnPolicyUrl: offer?.returnPolicyUrl ?? null,
	};
}

/** Sitemap pages most likely to be product pages first, capped. */
export function productCandidates(urls: readonly string[], limit = JSONLD_MAX_PAGES): string[] {
	const products = urls.filter((url) => PRODUCT_PATH.test(new URL(url).pathname));
	return (products.length > 0 ? products : urls).slice(0, limit);
}

async function inBatches<T, R>(items: readonly T[], size: number, run: (item: T) => Promise<R>): Promise<R[]> {
	const batches = Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
		items.slice(index * size, (index + 1) * size),
	);
	return batches.reduce<Promise<R[]>>(async (previous, batch) => {
		const done = await previous;
		return [...done, ...(await Promise.all(batch.map(run)))];
	}, Promise.resolve([]));
}

export async function fetchJsonLd(origin: string, fetcher: Fetcher, pageUrls?: string[]): Promise<SourceResult> {
	const urls = pageUrls ?? (await sitemapUrls(origin, fetcher));
	const candidates = productCandidates(urls.filter((url) => url.startsWith(origin)));
	const pages = await inBatches(candidates, JSONLD_CONCURRENCY, (url) => fetcher(new URL(url)).catch(() => null));
	const seen = new Set<string>();
	const products = pages
		.flatMap((page) => (page?.status === HTTP_OK ? extractJsonLdProducts(page.body, page.url) : []))
		.map(fromJsonLd)
		.filter((product) => !seen.has(product.id) && Boolean(seen.add(product.id)));
	return { source: "jsonld", products: products.slice(0, MAX_PRODUCTS), requests: candidates.length };
}

async function sitemapUrls(origin: string, fetcher: Fetcher): Promise<string[]> {
	const robots = await fetcher(new URL("/robots.txt", origin), { accept: "text/plain,*/*" }).catch(() => null);
	const announced = robots?.status === HTTP_OK ? parseRobots(robots.body).sitemaps[0] : undefined;
	const entries = await readSitemap(announced ?? new URL("/sitemap.xml", origin).toString(), (url, options) =>
		fetcher(url, options),
	).catch(() => []);
	return entries.map((entry) => entry.url);
}

/* CSV --------------------------------------------------------------------- */

const DELIMITERS = [",", ";", "\t"] as const;

function escapeForClass(delimiter: string): string {
	return delimiter === "\t" ? "\\t" : delimiter;
}

/** RFC 4180 with the delimiter guessed from the header line (comma, semicolon or tab). */
export function parseCsv(input: string): Record<string, string>[] {
	const source = input.replace(BOM, "");
	const header = source.split(LINE_END, 1)[0] ?? "";
	const delimiter = [...DELIMITERS].sort((a, b) => header.split(b).length - header.split(a).length)[0] ?? ",";
	const d = escapeForClass(delimiter);
	// One CSV token: a quoted cell ('"a ""b"""'), a bare cell ("abc"), the delimiter or a line end.
	const token = new RegExp(`"((?:[^"]|"")*)"|([^"${d}\\r\\n]+)|(${d})|(\\r?\\n)`, "g");
	const rows: string[][] = [[]];
	const state = { cell: "" };
	const endCell = () => {
		rows[rows.length - 1]?.push(state.cell);
		state.cell = "";
	};
	[...source.matchAll(token)].forEach((match) => {
		if (match[1] !== undefined) state.cell += match[1].replaceAll('""', '"');
		else if (match[2] !== undefined) state.cell += match[2];
		else if (match[3] !== undefined) endCell();
		else {
			endCell();
			rows.push([]);
		}
	});
	endCell();
	const [head = [], ...body] = rows;
	const keys = head.map((key) => key.trim().toLowerCase());
	return body
		.filter((row) => row.some((cell) => cell.trim()))
		.map((row) => Object.fromEntries(keys.map((key, index) => [key, (row[index] ?? "").trim()])));
}

const CSV_ALIASES: Record<string, readonly string[]> = {
	id: ["item_id", "id", "g:id", "sku", "reference", "référence"],
	title: ["title", "name", "nom", "titre", "produit"],
	description: ["description"],
	url: ["url", "link", "lien", "product_url"],
	image: ["image_url", "image_link", "image", "photo"],
	price: ["price", "prix", "regular_price"],
	sale: ["sale_price", "prix_promo", "prix promo"],
	currency: ["currency", "devise"],
	availability: ["availability", "disponibilite", "disponibilité", "stock"],
	brand: ["brand", "marque", "vendor"],
	gtin: ["gtin", "ean", "barcode", "upc", "code-barres"],
	mpn: ["mpn"],
	category: ["product_category", "category", "categorie", "catégorie", "google_product_category"],
	group: ["group_id", "item_group_id", "parent"],
	condition: ["condition", "etat", "état"],
	shipping: ["shipping_price", "livraison", "frais de port"],
};

const CSV_AVAILABILITY: Record<string, Availability> = {
	in_stock: "in_stock",
	"in stock": "in_stock",
	instock: "in_stock",
	"en stock": "in_stock",
	disponible: "in_stock",
	out_of_stock: "out_of_stock",
	"out of stock": "out_of_stock",
	rupture: "out_of_stock",
	"rupture de stock": "out_of_stock",
	indisponible: "out_of_stock",
	pre_order: "pre_order",
	preorder: "pre_order",
	précommande: "pre_order",
	backorder: "backorder",
	"sur commande": "backorder",
};

function pick(row: Record<string, string>, key: string): string | null {
	const found = (CSV_ALIASES[key] ?? []).map((alias) => row[alias]).find((value) => value?.trim());
	return found?.trim() ?? null;
}

function csvMoney(
	raw: string | null,
	fallbackCurrency: string | null,
): { amount: number | null; currency: string | null } {
	if (!raw) return { amount: null, currency: fallbackCurrency };
	const withSymbol = parsePrice(raw);
	if (withSymbol) return { amount: withSymbol.amount, currency: withSymbol.currency ?? fallbackCurrency };
	const [number = "", code] = raw.split(GAP);
	return { amount: parseAmount(number), currency: code ? currencyCode(code) : fallbackCurrency };
}

export function parseCsvProducts(csv: string, defaultCurrency: string | null): SourceProduct[] {
	return parseCsv(csv).flatMap((row, index) => {
		const title = pick(row, "title");
		const url = pick(row, "url");
		if (!title || !url) return [];
		const currency = pick(row, "currency") ?? defaultCurrency;
		const price = csvMoney(pick(row, "price"), currency);
		const sale = csvMoney(pick(row, "sale"), price.currency);
		const shipping = csvMoney(pick(row, "shipping"), price.currency);
		return [
			{
				...BLANK,
				id: pick(row, "id") ?? `csv-${index + 1}`,
				groupId: pick(row, "group"),
				title,
				description: plainText(pick(row, "description") ?? ""),
				url,
				brand: pick(row, "brand"),
				images: [pick(row, "image")].filter((image): image is string => Boolean(image)),
				availability: CSV_AVAILABILITY[(pick(row, "availability") ?? "").toLowerCase()] ?? "unknown",
				price: price.amount,
				salePrice: sale.amount,
				currency: price.currency,
				gtin: pick(row, "gtin"),
				mpn: pick(row, "mpn"),
				category: pick(row, "category"),
				condition: pick(row, "condition")?.toLowerCase() ?? null,
				shippingPrice: shipping.amount,
			},
		];
	});
}

/* Detection --------------------------------------------------------------- */

export interface LoadOptions {
	source: "auto" | FeedSourceKind;
	website: string;
	/** A different shop address than the brand's website, when set. */
	sourceUrl?: string;
	csv?: string;
	currency: string | null;
	fetcher?: Fetcher;
}

async function fromShopApi(source: LoadOptions["source"], origin: string, fetcher: Fetcher, currency: string | null) {
	const tries: Array<[FeedSourceKind, () => Promise<SourceResult | null>]> = [
		["shopify", () => fetchShopify(origin, fetcher, currency)],
		["woocommerce", () => fetchWooCommerce(origin, fetcher)],
	];
	const wanted = tries.filter(([kind]) => source === "auto" || source === kind);
	return wanted.reduce<Promise<SourceResult | null>>(async (previous, [kind, load]) => {
		const found = await previous;
		if (found) return found;
		const result = await load().catch(() => null);
		return result && (result.products.length > 0 || source === kind) ? result : null;
	}, Promise.resolve(null));
}

/** Tries the shop APIs first (exact prices and stock), then the pages' own JSON-LD. */
export async function loadSourceProducts(options: LoadOptions): Promise<SourceResult> {
	const fetcher = options.fetcher ?? safeFetch;
	if (options.source === "csv") {
		return {
			source: "csv",
			products: parseCsvProducts(options.csv ?? "", options.currency).slice(0, MAX_PRODUCTS),
			requests: 0,
		};
	}
	const origin = new URL(options.sourceUrl || options.website).origin;
	if (options.source === "jsonld") return fetchJsonLd(origin, fetcher);
	const shop = await fromShopApi(options.source, origin, fetcher, options.currency);
	if (shop) return shop;
	if (options.source !== "auto") return { source: options.source, products: [], requests: 1 };
	return fetchJsonLd(origin, fetcher);
}
