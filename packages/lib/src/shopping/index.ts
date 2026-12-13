import type { MentionConfig } from "../mentions";
import { attributeProduct } from "./attribute";
import { structuredProducts } from "./structured";
import { textProducts } from "./text";
import type { AttributedProduct, ProductSource } from "./types";

export { attributeProduct, merchantOwner, SHOPPING_VERSION, shoppingStamp } from "./attribute";
export { currencyCode, parseAmount, parsePrice } from "./price";
export { structuredProducts } from "./structured";
export { textProducts } from "./text";
export type { AttributedProduct, ExtractedProduct, ProductOwner, ProductSource } from "./types";

const MAX_PRODUCTS = 50;

export interface RunShoppingResult {
	source: ProductSource | "none";
	products: AttributedProduct[];
}

const nameKey = (name: string) =>
	name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim();

/**
 * The products one answer recommended: the provider's product cards when it returned any,
 * otherwise a cautious reading of the answer's text. Each is attributed to the brand, a
 * competitor or neither.
 */
export function extractShopping(
	rawOutput: unknown,
	extractorKey: string,
	text: string | null,
	config: MentionConfig,
	model?: string,
): RunShoppingResult {
	const structured = structuredProducts(rawOutput, extractorKey, model);
	const products = structured.length > 0 ? structured : textProducts(text);
	if (products.length === 0) return { source: "none", products: [] };
	const seen = new Set<string>();
	const unique = products.filter((product) => {
		const key = nameKey(product.name);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
	return {
		source: structured.length > 0 ? "structured" : "text",
		products: unique
			.slice(0, MAX_PRODUCTS)
			.map((product, index) => attributeProduct({ ...product, position: index + 1 }, config)),
	};
}
