/**
 * schema.org Product and Offer data read from a page's JSON-LD: what the feed builder imports
 * from a site without a shop API, and what the readiness audit grades for completeness.
 */

import { decodeEntities } from "../site-audit/html";
import type { Availability } from "./feed-spec";

export interface JsonLdOffer {
	price: number | null;
	currency: string | null;
	availability: Availability | null;
	url: string | null;
	shippingPrice: number | null;
	shippingCurrency: string | null;
	returnDays: number | null;
	/** true, false, or null when the page says nothing. */
	acceptsReturns: boolean | null;
	returnPolicyUrl: string | null;
}

export interface JsonLdProduct {
	name: string;
	description: string;
	url: string;
	images: string[];
	brand: string | null;
	sku: string | null;
	gtin: string | null;
	mpn: string | null;
	condition: string | null;
	category: string | null;
	color: string | null;
	size: string | null;
	groupId: string | null;
	offer: JsonLdOffer | null;
}

type Node = Record<string, unknown>;

// A JSON-LD script block: matches '<script type="application/ld+json">{…}</script>', not other scripts.
const JSON_LD_BLOCK = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
// Markup tags: matches "<p class=x>" or "</b>", so they can be dropped from descriptions.
const TAG = /<[^>]+>/g;
// Runs of whitespace: matches "  \n\t", collapsed to one space.
const SPACES = /\s+/g;
// Line breaks: matches "<br>" or "<br />", read as a space.
const LINE_BREAK = /<br\s*\/?>/gi;
// Anything but a digit: matches the "-" in "400-638", stripped from identifiers.
const NON_DIGIT = /\D/g;

const AVAILABILITY: Record<string, Availability> = {
	instock: "in_stock",
	instoreonly: "in_stock",
	onlineonly: "in_stock",
	limitedavailability: "in_stock",
	outofstock: "out_of_stock",
	soldout: "out_of_stock",
	discontinued: "out_of_stock",
	preorder: "pre_order",
	presale: "pre_order",
	backorder: "backorder",
};

const CONDITION: Record<string, string> = {
	newcondition: "new",
	refurbishedcondition: "refurbished",
	usedcondition: "used",
	damagedcondition: "used",
};

export function plainText(html: string): string {
	return decodeEntities(html.replace(LINE_BREAK, " ").replace(TAG, " ")).replace(SPACES, " ").trim();
}

function asArray(value: unknown): unknown[] {
	if (value === undefined || value === null) return [];
	return Array.isArray(value) ? value : [value];
}

function isNode(value: unknown): value is Node {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function types(node: Node): string[] {
	return asArray(node["@type"]).filter((type): type is string => typeof type === "string");
}

function str(value: unknown): string | null {
	if (typeof value === "number") return String(value);
	if (typeof value !== "string") return null;
	const text = plainText(value);
	return text || null;
}

function num(value: unknown): number | null {
	if (typeof value === "number") return Number.isFinite(value) ? value : null;
	if (typeof value !== "string" || !value.trim()) return null;
	const parsed = Number(value.replace(",", "."));
	return Number.isFinite(parsed) ? parsed : null;
}

/** The last path segment of a schema.org enumeration, lowercased: "https://schema.org/InStock" → "instock". */
function enumKey(value: unknown): string {
	return typeof value === "string" ? (value.split("/").pop() ?? "").toLowerCase() : "";
}

function nameOf(value: unknown): string | null {
	const first = asArray(value)[0];
	return isNode(first) ? str(first.name) : str(first);
}

function imageUrls(value: unknown, base: string): string[] {
	return asArray(value)
		.map((image) => (isNode(image) ? (image.url ?? image.contentUrl) : image))
		.filter((url): url is string => typeof url === "string")
		.flatMap((url) => {
			try {
				return [new URL(url, base).toString()];
			} catch {
				return [];
			}
		});
}

function absolute(value: unknown, base: string): string | null {
	if (typeof value !== "string" || !value) return null;
	try {
		return new URL(value, base).toString();
	} catch {
		return null;
	}
}

function shippingOf(offer: Node): { price: number | null; currency: string | null } {
	const details = asArray(offer.shippingDetails).find(isNode);
	const rate = details ? asArray(details.shippingRate).find(isNode) : undefined;
	return { price: rate ? num(rate.value) : null, currency: rate ? str(rate.currency) : null };
}

function returnsOf(offer: Node, base: string): Pick<JsonLdOffer, "returnDays" | "acceptsReturns" | "returnPolicyUrl"> {
	const policy = asArray(offer.hasMerchantReturnPolicy).find(isNode);
	if (!policy) return { returnDays: null, acceptsReturns: null, returnPolicyUrl: null };
	const category = enumKey(policy.returnPolicyCategory);
	return {
		returnDays: num(policy.merchantReturnDays),
		acceptsReturns: category ? category !== "merchantreturnnotpermitted" : null,
		returnPolicyUrl: absolute(policy.merchantReturnLink ?? policy.url, base),
	};
}

function offerOf(value: unknown, base: string): JsonLdOffer | null {
	const offer = asArray(value).find(isNode);
	if (!offer) return null;
	const nested = types(offer).includes("AggregateOffer") ? asArray(offer.offers).find(isNode) : undefined;
	const source = nested ?? offer;
	const shipping = shippingOf(source);
	const priceSpec = asArray(source.priceSpecification).find(isNode);
	return {
		price: num(source.price) ?? num(offer.lowPrice) ?? (priceSpec ? num(priceSpec.price) : null),
		currency:
			str(source.priceCurrency) ?? str(offer.priceCurrency) ?? (priceSpec ? str(priceSpec.priceCurrency) : null),
		availability: AVAILABILITY[enumKey(source.availability ?? offer.availability)] ?? null,
		url: absolute(source.url, base),
		shippingPrice: shipping.price,
		shippingCurrency: shipping.currency,
		...returnsOf(source, base),
	};
}

function gtinOf(node: Node): string | null {
	const keys = ["gtin", "gtin13", "gtin12", "gtin14", "gtin8"];
	const value = keys.map((key) => str(node[key])).find(Boolean);
	return value ? value.replace(NON_DIGIT, "") : null;
}

function productOf(node: Node, base: string, groupId: string | null, parent?: Node): JsonLdProduct | null {
	const name = str(node.name) ?? (parent ? str(parent.name) : null);
	if (!name) return null;
	return {
		name,
		description: str(node.description) ?? (parent ? str(parent.description) : null) ?? "",
		url: absolute(node.url, base) ?? base,
		images: imageUrls(node.image ?? parent?.image, base),
		brand: nameOf(node.brand ?? parent?.brand),
		sku: str(node.sku),
		gtin: gtinOf(node),
		mpn: str(node.mpn),
		condition: CONDITION[enumKey(node.itemCondition ?? asArray(node.offers).find(isNode)?.itemCondition)] ?? null,
		category: str(node.category ?? parent?.category),
		color: str(node.color),
		size: nameOf(node.size),
		groupId,
		offer: offerOf(node.offers ?? parent?.offers, base),
	};
}

function collectNodes(value: unknown): Node[] {
	return asArray(value).flatMap((item) => {
		if (!isNode(item)) return [];
		return [item, ...collectNodes(item["@graph"])];
	});
}

function productsFromNode(node: Node, base: string): JsonLdProduct[] {
	const kinds = types(node);
	if (kinds.includes("ProductGroup")) {
		const groupId = str(node.productGroupID) ?? str(node.sku) ?? str(node.name);
		const variants = asArray(node.hasVariant).filter(isNode);
		const products = variants.map((variant) => productOf(variant, base, groupId, node));
		return products.filter((product): product is JsonLdProduct => product !== null);
	}
	if (!kinds.includes("Product")) return [];
	const product = productOf(node, base, null);
	return product ? [product] : [];
}

/** Every Product (and each variant of a ProductGroup) the page declares. */
export function extractJsonLdProducts(html: string, pageUrl: string): JsonLdProduct[] {
	const blocks = [...html.matchAll(JSON_LD_BLOCK)].map((match) => match[1] ?? "");
	return blocks.flatMap((json) => {
		try {
			return collectNodes(JSON.parse(json)).flatMap((node) => productsFromNode(node, pageUrl));
		} catch {
			return [];
		}
	});
}
