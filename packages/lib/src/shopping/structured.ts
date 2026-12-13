/**
 * Products from the product cards providers return alongside an answer, in the
 * formats their documentation gives:
 *
 * - Cloro ChatGPT (`include.shopping`): `shoppingCards[].products[]` and
 *   `inlineProducts[].product`, prices as display strings ("$348.00"),
 *   merchants as a string, offers with `merchant_name`, `price` and sometimes `brand`.
 * - Cloro Google AI Mode, Gemini and AI Overview (`aioverview.inlineProducts`):
 *   flat cards with `price: { value, currency, raw }`, `store`, `productLink`,
 *   and for Gemini `brand` and `storeLink`. The Google Search task's own
 *   `shoppingCards` are search results, not the overview's, so they are not read.
 * - DataForSEO ChatGPT LLM Scraper: `items[]` of type `chat_gpt_products`, whose
 *   elements carry `title`, `price` (number), `currency`, `merchants`, `url`, `rating.value`.
 */

import { cloroAnswer } from "../text-extraction";
import { currencyCode, parsePrice } from "./price";
import type { ExtractedProduct } from "./types";

type Json = Record<string, unknown>;

const AI_OVERVIEW_MODEL = "google-ai-overview";

function asArray(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

function asObject(value: unknown): Json | null {
	return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
}

function str(value: unknown): string | null {
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

function num(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function httpUrl(value: unknown): string | null {
	const url = str(value);
	return url && /^https?:\/\//i.test(url) ? url : null;
}

type Draft = Omit<ExtractedProduct, "position" | "source" | "confidence"> & { position: number | null };

function product(fields: Partial<Draft> & { name: string }): Draft {
	return {
		productBrand: null,
		price: null,
		currency: null,
		priceText: null,
		merchant: null,
		url: null,
		rating: null,
		position: null,
		...fields,
	};
}

/** A ChatGPT card: prices are display strings, the brand only on some offers. */
function chatgptProduct(item: Json): Draft | null {
	const name = str(item.title);
	if (!name) return null;
	const offers = asArray(item.offers)
		.map(asObject)
		.filter((offer): offer is Json => offer !== null);
	const priceText = str(item.price) ?? str(offers[0]?.price);
	const price = parsePrice(priceText);
	return product({
		name,
		productBrand: offers.map((offer) => str(offer.brand)).find((brand) => brand !== null) ?? null,
		price: price?.amount ?? null,
		currency: price?.currency ?? null,
		priceText,
		merchant: str(item.merchants) ?? str(offers[0]?.merchant_name),
		url: httpUrl(item.url) ?? httpUrl(offers[0]?.url),
		rating: num(item.rating),
		position: num(item.position),
	});
}

/** A Google (AI Mode, AI Overview, Gemini) card: a structured price and a store. */
function googleProduct(item: Json): Draft | null {
	const name = str(item.title);
	if (!name) return null;
	const priceObject = asObject(item.price);
	const raw = str(priceObject?.raw) ?? str(item.price);
	const parsed = num(priceObject?.value) === null ? parsePrice(raw) : null;
	return product({
		name,
		productBrand: str(item.brand),
		price: num(priceObject?.value) ?? parsed?.amount ?? null,
		currency: currencyCode(priceObject?.currency) ?? parsed?.currency ?? null,
		priceText: raw,
		merchant: str(item.store),
		url: httpUrl(item.storeLink) ?? httpUrl(item.productLink),
		rating: num(item.rating),
		position: num(item.position),
	});
}

/** gpt-6 cards can describe a company or a show rather than a product. */
function isProduct(item: Json): boolean {
	const kind = str(item.kind);
	return kind === null || kind === "product";
}

function cloroCard(card: Json): Draft[] {
	if (Array.isArray(card.products)) {
		return card.products
			.map(asObject)
			.filter((item): item is Json => item !== null)
			.map(chatgptProduct)
			.filter((item): item is Draft => item !== null);
	}
	const nested = asObject(card.product);
	if (nested) return isProduct(nested) ? [chatgptProduct(nested)].filter((item): item is Draft => item !== null) : [];
	return [googleProduct(card)].filter((item): item is Draft => item !== null);
}

/** The overview alone for an AI Overview run: without one, the payload is the search page and its cards are ads and listings. */
function cloroAnswerFor(rawOutput: unknown, model: string | undefined): Json | null {
	if (model !== AI_OVERVIEW_MODEL) return cloroAnswer(rawOutput);
	return asObject(asObject(rawOutput)?.aioverview);
}

export function cloroProducts(rawOutput: unknown, model?: string): Draft[] {
	const answer = cloroAnswerFor(rawOutput, model);
	if (!answer) return [];
	return [...asArray(answer.shoppingCards), ...asArray(answer.inlineProducts)]
		.map(asObject)
		.filter((card): card is Json => card !== null)
		.flatMap(cloroCard);
}

export function dataforseoProducts(rawOutput: unknown): Draft[] {
	const result = asObject(asArray(asObject(asArray(asObject(rawOutput)?.tasks)[0])?.result)[0]);
	return asArray(result?.items)
		.map(asObject)
		.filter((item): item is Json => item?.type === "chat_gpt_products")
		.flatMap((block) => asArray(block.items).map(asObject))
		.filter((item): item is Json => item !== null)
		.map((item) => {
			const name = str(item.title);
			if (!name) return null;
			const price = num(item.price);
			return product({
				name,
				price,
				currency: currencyCode(item.currency),
				priceText: price === null ? null : `${price}${str(item.currency) ? ` ${str(item.currency)}` : ""}`,
				merchant: str(item.merchants),
				url: httpUrl(item.url),
				rating: num(asObject(item.rating)?.value),
			});
		})
		.filter((item): item is Draft => item !== null);
}

const STRUCTURED: Record<string, (rawOutput: unknown, model?: string) => Draft[]> = {
	cloro: cloroProducts,
	dataforseo: dataforseoProducts,
};

const FULL_CONFIDENCE = 1;

/** Products the provider returned as data, in the order shown; empty for providers without any. */
export function structuredProducts(rawOutput: unknown, extractorKey: string, model?: string): ExtractedProduct[] {
	const read = Object.hasOwn(STRUCTURED, extractorKey) ? STRUCTURED[extractorKey] : undefined;
	if (!read) return [];
	let drafts: Draft[];
	try {
		drafts = read(rawOutput, model);
	} catch {
		return [];
	}
	const ordered = drafts
		.map((draft, index) => ({ draft, index }))
		.sort((a, b) => (a.draft.position ?? a.index + 1) - (b.draft.position ?? b.index + 1) || a.index - b.index)
		.map(({ draft }) => draft);
	return ordered.map((draft, index) => ({
		...draft,
		position: index + 1,
		source: "structured" as const,
		confidence: FULL_CONFIDENCE,
	}));
}
