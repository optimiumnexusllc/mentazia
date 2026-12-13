/**
 * What the Brand MCP and the NLWeb endpoint serve: only what the brand vouched for (its
 * reference facts, its published feed rows and the profile it filled in), and a plain
 * word-overlap search over it. Pure, so the protocol layers are tested without a database.
 */

import type { AgentProfile } from "../db/schema-agentic";
import type { FeedItem } from "./feed-spec";
import { matchScore, queryTokens } from "./text-match";

export interface KnowledgeFact {
	category: string;
	label: string;
	value: string;
	evidence: string;
	updatedAt: string;
}

export interface BrandKnowledge {
	brand: { name: string; website: string };
	profile: AgentProfile;
	facts: KnowledgeFact[];
	products: FeedItem[];
	updatedAt: string;
}

export const EMPTY_PROFILE: AgentProfile = { summary: "", email: "", phone: "", faq: [], locations: [], links: [] };

export type HitKind = "product" | "faq" | "location" | "fact";

export interface KnowledgeHit {
	kind: HitKind;
	score: number;
	title: string;
	url: string | null;
	/** schema.org object for NLWeb and the MCP's structured content. */
	item: Record<string, unknown>;
}

export const MAX_RESULTS = 20;
const DEFAULT_RESULTS = 10;
/** A match in a title counts fully; the same words found only in longer text count less. */
const WEIGHT_CATEGORY = 0.9;
const WEIGHT_FACT_VALUE = 0.8;
const WEIGHT_ANSWER = 0.7;
const WEIGHT_DESCRIPTION = 0.6;
const LOCATION_FACTS = new Set(["address", "hours", "phone", "headquarters"]);

export function productSummary(item: FeedItem): Record<string, unknown> {
	return {
		item_id: item.item_id,
		title: item.title,
		price: item.price,
		sale_price: item.sale_price,
		availability: item.availability,
		url: item.url,
		image_url: item.image_url,
		brand: item.brand,
		product_category: item.product_category,
	};
}

function schemaAvailability(availability: string): string {
	const names: Record<string, string> = {
		in_stock: "InStock",
		out_of_stock: "OutOfStock",
		pre_order: "PreOrder",
		backorder: "BackOrder",
	};
	return `https://schema.org/${names[availability] ?? "LimitedAvailability"}`;
}

export function productSchema(item: FeedItem): Record<string, unknown> {
	const [amount, currency] = (item.sale_price ?? item.price).split(" ");
	return {
		"@type": "Product",
		name: item.title,
		description: item.description,
		url: item.url,
		image: item.image_url,
		brand: { "@type": "Brand", name: item.brand },
		sku: item.item_id,
		gtin: item.gtin,
		offers: {
			"@type": "Offer",
			price: amount,
			priceCurrency: currency,
			availability: schemaAvailability(item.availability),
			url: item.url,
			seller: { "@type": "Organization", name: item.seller_name },
		},
	};
}

function productHits(knowledge: BrandKnowledge, tokens: string[]): KnowledgeHit[] {
	return knowledge.products.map((item) => ({
		kind: "product",
		score: Math.max(
			matchScore(tokens, item.title),
			matchScore(tokens, `${item.title} ${item.product_category ?? ""} ${item.brand}`) * WEIGHT_CATEGORY,
			matchScore(tokens, item.description) * WEIGHT_DESCRIPTION,
		),
		title: item.title,
		url: item.url,
		item: productSchema(item),
	}));
}

function faqHits(knowledge: BrandKnowledge, tokens: string[]): KnowledgeHit[] {
	return knowledge.profile.faq.map((entry) => ({
		kind: "faq",
		score: Math.max(matchScore(tokens, entry.question), matchScore(tokens, entry.answer) * WEIGHT_ANSWER),
		title: entry.question,
		url: null,
		item: { "@type": "Question", name: entry.question, acceptedAnswer: { "@type": "Answer", text: entry.answer } },
	}));
}

export function locationSchema(location: AgentProfile["locations"][number]): Record<string, unknown> {
	return {
		"@type": "LocalBusiness",
		name: location.name,
		address: location.address,
		openingHours: location.hours || undefined,
		telephone: location.phone || undefined,
		url: location.url || undefined,
	};
}

function locationHits(knowledge: BrandKnowledge, tokens: string[]): KnowledgeHit[] {
	return knowledge.profile.locations.map((location) => ({
		kind: "location",
		score: matchScore(tokens, `${location.name} ${location.address} ${location.hours}`),
		title: location.name,
		url: location.url || null,
		item: locationSchema(location),
	}));
}

function factHits(knowledge: BrandKnowledge, tokens: string[]): KnowledgeHit[] {
	return knowledge.facts.map((fact) => ({
		kind: "fact",
		score: Math.max(matchScore(tokens, fact.label), matchScore(tokens, fact.value) * WEIGHT_FACT_VALUE),
		title: fact.label,
		url: null,
		item: { "@type": "PropertyValue", name: fact.label, value: fact.value, category: fact.category },
	}));
}

const SEARCHERS: Record<HitKind, (knowledge: BrandKnowledge, tokens: string[]) => KnowledgeHit[]> = {
	product: productHits,
	faq: faqHits,
	location: locationHits,
	fact: factHits,
};

export function searchKnowledge(
	knowledge: BrandKnowledge,
	query: string,
	options: { kinds?: readonly HitKind[]; limit?: number } = {},
): KnowledgeHit[] {
	const tokens = queryTokens(query);
	const kinds = options.kinds ?? (Object.keys(SEARCHERS) as HitKind[]);
	const limit = Math.min(Math.max(options.limit ?? DEFAULT_RESULTS, 1), MAX_RESULTS);
	return kinds
		.flatMap((kind) => SEARCHERS[kind](knowledge, tokens))
		.filter((hit) => hit.score > 0)
		.sort((a, b) => b.score - a.score)
		.slice(0, limit);
}

export function locationFacts(knowledge: BrandKnowledge): KnowledgeFact[] {
	return knowledge.facts.filter((fact) => LOCATION_FACTS.has(fact.category));
}
