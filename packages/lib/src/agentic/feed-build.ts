/**
 * From imported products to published feed rows: fills what the shop API leaves out with
 * the brand's settings, validates each row against the OpenAI spec, and renders the
 * hosted files (OpenAI JSON, JSON Lines and TSV; Google Merchant RSS).
 */

import type { SourceProduct } from "./feed-sources";
import {
	FEED_COLUMNS,
	type FeedIssue,
	type FeedItem,
	formatMoney,
	hasErrors,
	markDuplicates,
	parseMoney,
	publishableItem,
	validateFeedItem,
} from "./feed-spec";

export interface FeedDefaults {
	brandName: string;
	sellerName: string;
	website: string;
	storeCountry: string;
	targetCountries: string[];
	currency: string;
	/** `5.00 EUR`, or empty when unknown. */
	shippingPrice: string;
	acceptsReturns: boolean | null;
	returnDays: number | null;
	returnPolicyUrl: string;
	privacyUrl: string;
	termsUrl: string;
}

export interface BuiltRow {
	item: FeedItem;
	issues: FeedIssue[];
	valid: boolean;
}

const MAX_EXTRA_IMAGES = 10;

function money(amount: number | null, currency: string): string | undefined {
	return amount === null ? undefined : (formatMoney(amount, currency) ?? undefined);
}

function optional<T>(value: T | null | undefined | ""): T | undefined {
	return value === null || value === "" ? undefined : value;
}

function shippingFor(product: SourceProduct, currency: string, defaults: FeedDefaults): string | undefined {
	if (product.shippingPrice !== null) return money(product.shippingPrice, currency);
	const fallback = parseMoney(defaults.shippingPrice);
	return fallback?.currency === currency ? defaults.shippingPrice : undefined;
}

function returnsFor(product: SourceProduct, defaults: FeedDefaults): Partial<FeedItem> {
	const accepts = product.acceptsReturns ?? defaults.acceptsReturns;
	const days = product.returnDays ?? defaults.returnDays;
	return {
		accepts_returns: optional(accepts),
		return_deadline_in_days: accepts === true ? optional(days) : undefined,
		return_policy: optional(product.returnPolicyUrl ?? defaults.returnPolicyUrl),
	};
}

export function toFeedItem(product: SourceProduct, defaults: FeedDefaults): FeedItem {
	const currency = (product.currency ?? defaults.currency).toUpperCase();
	const [image, ...more] = product.images;
	const item: FeedItem = {
		item_id: product.id,
		title: product.title,
		description: product.description || product.title,
		url: product.url,
		brand: product.brand ?? defaults.brandName,
		seller_name: defaults.sellerName || defaults.brandName,
		image_url: image ?? "",
		availability: product.availability,
		price: money(product.price, currency) ?? "",
		target_countries: defaults.targetCountries,
		store_country: defaults.storeCountry,
		additional_image_urls: more.length > 0 ? more.slice(0, MAX_EXTRA_IMAGES) : undefined,
		gtin: optional(product.gtin),
		mpn: optional(product.mpn),
		group_id: product.groupId && product.groupId !== product.id ? product.groupId : undefined,
		sale_price: money(product.salePrice, currency),
		shipping_price: shippingFor(product, currency, defaults),
		...returnsFor(product, defaults),
		condition: optional(product.condition),
		product_category: optional(product.category),
		color: optional(product.color),
		size: optional(product.size),
		seller_url: optional(defaults.website),
		seller_privacy_policy: optional(defaults.privacyUrl),
		seller_tos: optional(defaults.termsUrl),
		is_eligible_search: true,
		// Checkout needs an Agentic Commerce Protocol integration Mentazia does not provide.
		is_eligible_checkout: false,
	};
	return Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined)) as unknown as FeedItem;
}

export function buildFeed(products: readonly SourceProduct[], defaults: FeedDefaults): BuiltRow[] {
	const rows = products.map((product) => {
		const item = toFeedItem(product, defaults);
		return { item, issues: validateFeedItem(item) };
	});
	markDuplicates(rows);
	return rows.map((row) => ({
		item: publishableItem(row.item, row.issues),
		issues: row.issues,
		valid: !hasErrors(row.issues),
	}));
}

/* Rendering --------------------------------------------------------------- */

export type FeedFileFormat = "json" | "jsonl" | "tsv" | "xml";

// Tabs and line breaks: matches "\t" or "\r\n", which would break a TSV cell.
const TSV_BREAKS = /[\t\r\n]+/g;

function tsvCell(value: unknown): string {
	if (value === undefined || value === null) return "";
	const textValue = Array.isArray(value) ? JSON.stringify(value) : String(value);
	return textValue.replace(TSV_BREAKS, " ");
}

export function renderJson(items: readonly FeedItem[]): string {
	return JSON.stringify(items);
}

export function renderJsonl(items: readonly FeedItem[]): string {
	return items
		.map((item) => JSON.stringify(item))
		.join("\n")
		.concat(items.length > 0 ? "\n" : "");
}

export function renderTsv(items: readonly FeedItem[]): string {
	const columns = FEED_COLUMNS.filter((column) => items.some((item) => item[column] !== undefined));
	const lines = [columns.join("\t"), ...items.map((item) => columns.map((column) => tsvCell(item[column])).join("\t"))];
	return `${lines.join("\n")}\n`;
}

const XML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
// Characters with an XML meaning: matches "&" in "A&B", escaped.
const XML_SPECIAL = /[&<>"']/g;
const FIRST_PRINTABLE = 0x20;
const XML_ALLOWED_CONTROLS = new Set([0x09, 0x0a, 0x0d]);

/** XML 1.0 forbids most control characters, even escaped. */
function xmlChar(char: string): boolean {
	const code = char.charCodeAt(0);
	return code >= FIRST_PRINTABLE || XML_ALLOWED_CONTROLS.has(code);
}

export function escapeXml(value: string): string {
	return [...value]
		.filter(xmlChar)
		.join("")
		.replace(XML_SPECIAL, (char) => XML_ESCAPES[char] ?? char);
}

/** Google Merchant spells two availability values differently and has no "unknown". */
const GOOGLE_AVAILABILITY: Record<string, string> = {
	in_stock: "in_stock",
	out_of_stock: "out_of_stock",
	pre_order: "preorder",
	backorder: "backorder",
};

function tag(name: string, value: unknown): string {
	if (value === undefined || value === null || value === "") return "";
	return `<${name}>${escapeXml(String(value))}</${name}>`;
}

function googleShipping(item: FeedItem): string {
	if (!item.shipping_price) return "";
	return item.target_countries
		.map((country) => `<g:shipping>${tag("g:country", country)}${tag("g:price", item.shipping_price)}</g:shipping>`)
		.join("");
}

function googleItem(item: FeedItem): string {
	const availability = GOOGLE_AVAILABILITY[item.availability];
	if (!availability) return "";
	const parts = [
		tag("g:id", item.item_id),
		tag("title", item.title),
		tag("description", item.description),
		tag("link", item.url),
		tag("g:image_link", item.image_url),
		...(item.additional_image_urls ?? []).map((url) => tag("g:additional_image_link", url)),
		tag("g:availability", availability),
		tag("g:price", item.price),
		tag("g:sale_price", item.sale_price),
		tag("g:brand", item.brand),
		tag("g:gtin", item.gtin),
		tag("g:mpn", item.mpn),
		item.gtin || item.mpn ? "" : tag("g:identifier_exists", "no"),
		tag("g:condition", item.condition ?? "new"),
		tag("g:item_group_id", item.group_id),
		tag("g:product_type", item.product_category),
		tag("g:color", item.color),
		tag("g:size", item.size),
		googleShipping(item),
	];
	return `<item>${parts.join("")}</item>`;
}

/** RSS 2.0 with the Google namespace, the format Merchant Center fetches on a schedule. */
export function renderGoogleXml(items: readonly FeedItem[], channel: { title: string; link: string }): string {
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
		"<channel>",
		tag("title", channel.title),
		tag("link", channel.link),
		tag("description", channel.title),
		...items.map(googleItem).filter(Boolean),
		"</channel>",
		"</rss>",
		"",
	].join("\n");
}

export const FEED_CONTENT_TYPES: Record<FeedFileFormat, string> = {
	json: "application/json; charset=utf-8",
	jsonl: "application/x-ndjson; charset=utf-8",
	tsv: "text/tab-separated-values; charset=utf-8",
	xml: "application/xml; charset=utf-8",
};

export function renderFeed(
	format: FeedFileFormat,
	items: readonly FeedItem[],
	channel: { title: string; link: string },
): string {
	const renderers: Record<FeedFileFormat, () => string> = {
		json: () => renderJson(items),
		jsonl: () => renderJsonl(items),
		tsv: () => renderTsv(items),
		xml: () => renderGoogleXml(items, channel),
	};
	return renderers[format]();
}
