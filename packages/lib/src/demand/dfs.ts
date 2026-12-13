/**
 * The DataForSEO endpoints only the demand pages use, with their parsers:
 * - LLM Mentions: questions Google's AI Overviews answered, with the sources cited
 *   and DataForSEO's estimate of how often each is asked;
 * - Google Autocomplete: what people start typing around a keyword;
 * - Google AI Mode: the sources AI Mode cites for a keyword;
 * - People also ask: read from the organic results page the rank check already buys.
 */

import type { BrandMarket } from "../content/market";
import type { SerpReference } from "../db/schema-demand";
import { dataForSeoLanguage } from "../providers/localization";
import { dfsPost } from "../search-engines/dataforseo";
import { bareHost, onDomain } from "../search-engines/ranks";

export const LLM_MENTIONS_PATH = "/ai_optimization/llm_mentions/search_mentions/live";
export const AUTOCOMPLETE_PATH = "/serp/google/autocomplete/live/advanced";
export const AI_MODE_PATH = "/serp/google/ai_mode/live/advanced";

/** Prices in USD at the time of writing, rounded up: what a call is booked at against the budget. */
const MENTIONS_TASK_USD = 0.02;
const MENTIONS_ROW_USD = 0.00003;
export const DFS_PRICES = {
	mentions: (rows: number) => MENTIONS_TASK_USD + MENTIONS_ROW_USD * rows,
	autocomplete: 0.002,
	aiMode: 0.004,
} as const;

/** Rows asked from LLM Mentions per call. */
export const MENTIONS_LIMIT = 100;
/** LLM Mentions takes at most this many targets in one task. */
const MAX_TARGETS = 10;
const MAX_KEYWORD_CHARS = 250;
const AUTOCOMPLETE_MAX_CHARS = 700;

export interface MentionQuestion {
	question: string;
	aiVolume: number | null;
	domains: string[];
}

interface MentionItem {
	question?: string | null;
	ai_search_volume?: number | null;
	sources?: { domain?: string | null; url?: string | null }[] | null;
}

interface MentionsResult {
	items?: MentionItem[] | null;
}

const volumeOrNull = (value: unknown): number | null =>
	typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;

export function parseMentions(result: MentionsResult | null): MentionQuestion[] {
	return (result?.items ?? [])
		.filter(
			(item): item is MentionItem & { question: string } =>
				typeof item.question === "string" && item.question.trim() !== "",
		)
		.map((item) => ({
			question: item.question.trim(),
			aiVolume: volumeOrNull(item.ai_search_volume),
			domains: [
				...new Set(
					(item.sources ?? [])
						.map((source) => bareHost(source.domain ?? source.url ?? ""))
						.filter((domain) => domain !== ""),
				),
			],
		}));
}

function marketTask(
	place: BrandMarket,
	surface: "serp" | "keywords" = "keywords",
): { location_code: number; language_code: string } {
	return {
		location_code: place.market.location,
		language_code: dataForSeoLanguage({ country: place.market.code, language: place.language }, surface),
	};
}

/**
 * Questions answered by Google's AI Overviews in the market whose sources include
 * `domains` (competitors), leaving out those that already cite `exclude` (the brand),
 * strongest demand first.
 */
export async function fetchMentionQuestions(
	input: { domains: readonly string[]; exclude: readonly string[]; place: BrandMarket },
	fetcher: typeof fetch = fetch,
): Promise<MentionQuestion[]> {
	const include = input.domains.slice(0, MAX_TARGETS - 1).map((domain) => ({
		domain: bareHost(domain),
		search_filter: "include",
		search_scope: "sources",
		include_subdomains: true,
	}));
	const exclude = input.exclude.slice(0, Math.max(0, MAX_TARGETS - include.length)).map((domain) => ({
		domain: bareHost(domain),
		search_filter: "exclude",
		search_scope: "sources",
		include_subdomains: true,
	}));
	const result = await dfsPost<MentionsResult>(
		LLM_MENTIONS_PATH,
		{
			target: [...include, ...exclude],
			platform: "google",
			...marketTask(input.place),
			order_by: ["ai_search_volume,desc"],
			limit: MENTIONS_LIMIT,
		},
		fetcher,
	);
	return parseMentions(result);
}

/** Questions on a keyword, wherever they come from (no domain target): used to size a topic. */
export async function fetchKeywordMentions(
	keyword: string,
	place: BrandMarket,
	fetcher: typeof fetch = fetch,
): Promise<MentionQuestion[]> {
	const result = await dfsPost<MentionsResult>(
		LLM_MENTIONS_PATH,
		{
			target: [{ keyword: keyword.slice(0, MAX_KEYWORD_CHARS), search_filter: "include", search_scope: "question" }],
			platform: "google",
			...marketTask(place),
			order_by: ["ai_search_volume,desc"],
			limit: MENTIONS_LIMIT,
		},
		fetcher,
	);
	return parseMentions(result);
}

interface AutocompleteResult {
	items?: { type?: string; suggestion?: string | null }[] | null;
}

export function parseAutocomplete(result: AutocompleteResult | null): string[] {
	return [
		...new Set(
			(result?.items ?? [])
				.filter((item) => item.type === "autocomplete" && typeof item.suggestion === "string")
				.map((item) => (item.suggestion as string).trim())
				.filter(Boolean),
		),
	];
}

export async function fetchAutocomplete(
	keyword: string,
	place: BrandMarket,
	fetcher: typeof fetch = fetch,
): Promise<string[]> {
	const result = await dfsPost<AutocompleteResult>(
		AUTOCOMPLETE_PATH,
		{ keyword: keyword.slice(0, AUTOCOMPLETE_MAX_CHARS), ...marketTask(place, "serp"), client: "gws-wiz-serp" },
		fetcher,
	);
	return parseAutocomplete(result);
}

function referenceOf(record: Record<string, unknown>): SerpReference | null {
	if (record.type !== "ai_overview_reference" || typeof record.url !== "string") return null;
	const domain = typeof record.domain === "string" && record.domain ? record.domain : record.url;
	return { url: record.url, domain: bareHost(domain), title: typeof record.title === "string" ? record.title : null };
}

function collectReferences(value: unknown, found: Map<string, SerpReference>): void {
	if (Array.isArray(value)) {
		for (const child of value) collectReferences(child, found);
		return;
	}
	if (!value || typeof value !== "object") return;
	const record = value as Record<string, unknown>;
	const reference = referenceOf(record);
	if (reference && !found.has(reference.url)) found.set(reference.url, reference);
	for (const key of ["items", "references", "components"]) collectReferences(record[key], found);
}

/** Every `ai_overview_reference` inside a node, however deep DataForSEO nests them, once per URL. */
export function overviewSources(node: unknown): SerpReference[] {
	const found = new Map<string, SerpReference>();
	collectReferences(node, found);
	return [...found.values()];
}

interface SerpItem {
	type?: string;
	items?: unknown;
	references?: unknown;
}

export interface SerpFeatures {
	aiOverview: boolean;
	cited: boolean;
	references: SerpReference[];
	peopleAlsoAsk: string[];
}

/** What a Google results page (organic advanced or AI Mode) shows besides links. */
export function readSerpFeatures(
	result: { items?: SerpItem[] | null } | null,
	brandDomains: readonly string[],
): SerpFeatures {
	const items = result?.items ?? [];
	const overviews = items.filter((item) => item.type === "ai_overview");
	const references = overviewSources(overviews);
	const peopleAlsoAsk = items
		.filter((item) => item.type === "people_also_ask")
		.flatMap((item) => (Array.isArray(item.items) ? (item.items as { type?: string; title?: unknown }[]) : []))
		.filter((element) => element.type === "people_also_ask_element" && typeof element.title === "string")
		.map((element) => (element.title as string).trim())
		.filter(Boolean);
	return {
		aiOverview: overviews.length > 0,
		cited: references.some((reference) => onDomain(reference.url, brandDomains)),
		references,
		peopleAlsoAsk: [...new Set(peopleAlsoAsk)],
	};
}

export async function fetchAiMode(
	keyword: string,
	place: BrandMarket,
	brandDomains: readonly string[],
	fetcher: typeof fetch = fetch,
): Promise<SerpFeatures> {
	const result = await dfsPost<{ items?: SerpItem[] | null }>(
		AI_MODE_PATH,
		{ keyword: keyword.slice(0, AUTOCOMPLETE_MAX_CHARS), ...marketTask(place, "serp") },
		fetcher,
	);
	return readSerpFeatures(result, brandDomains);
}
