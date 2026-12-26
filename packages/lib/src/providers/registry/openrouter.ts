import { getCredential } from "../../secrets";
import { type Citation, normalizeCitationTitle, tryExtractTextContent } from "../../text-extraction";
import { API_PROVIDER_MAX_OUTPUT_TOKENS, configuredWhen, reportedWebQueries, warnIfOutputCapped } from "../config";
import { type AiLocale, INSTRUCTED, type Localization, localeInstruction, NATIVE } from "../localization";
import { answerSignal } from "../timeouts";
import type {
	ConversationInput,
	ConversationResult,
	ModelConfig,
	Provider,
	ProviderOptions,
	ScrapeResult,
	StructuredResearchOptions,
	StructuredResearchResult,
} from "../types";
import { jsonSchemaResponseFormat, parseSchemaJson } from "./ai-sdk";
import { converseTurns } from "./conversation";

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const OPENROUTER_API_URL = `${OPENROUTER_BASE_URL}/chat/completions`;
// Must be a family with OpenRouter's *native* web-search plugin (vs the Exa
// fallback); per the docs that's OpenAI, Anthropic, Perplexity, and xAI.
const DEFAULT_RESEARCH_MODEL = "anthropic/claude-sonnet-5.5";

function openrouterHeaders(): Record<string, string> {
	return {
		Authorization: `Bearer ${getCredential("OPENROUTER_API_KEY")}`,
		"Content-Type": "application/json",
		"HTTP-Referer": process.env.APP_URL ?? "https://www.mentazia.com",
		"X-Title": "Mentazia",
	};
}

/**
 * OpenRouter forwards `user_location` only to a model's own search, which per its
 * docs OpenAI, Anthropic and xAI have; the Exa fallback the rest get ignores it.
 */
const NATIVE_SEARCH_PREFIXES = ["openai/", "anthropic/", "x-ai/"];

function searchesNatively(modelSlug: string, webSearch: boolean): boolean {
	return webSearch && NATIVE_SEARCH_PREFIXES.some((prefix) => modelSlug.startsWith(prefix));
}

function openrouterLocalization(
	modelSlug: string,
	webSearch: boolean,
	locale: AiLocale | undefined,
): { userLocation?: Record<string, string>; system?: string; localization?: Localization } {
	if (!locale) return {};
	if (searchesNatively(modelSlug, webSearch)) {
		return { userLocation: { type: "approximate", country: locale.country }, localization: NATIVE };
	}
	return { system: localeInstruction(locale), localization: INSTRUCTED };
}

function extractCitationsFromOpenRouterResponse(data: any): Citation[] {
	const citations: Citation[] = [];
	let idx = 0;
	const seen = new Set<string>();
	const annotations = data?.choices?.[0]?.message?.annotations ?? [];
	for (const ann of annotations) {
		if (ann?.type !== "url_citation") continue;
		// OpenRouter nests citation data under url_citation, but also support flat layout
		const cite = ann.url_citation ?? ann;
		const url = cite.url;
		if (!url || typeof url !== "string" || !url.startsWith("http")) continue;
		if (seen.has(url)) continue;
		seen.add(url);
		try {
			const parsed = new URL(url);
			citations.push({
				url,
				title: normalizeCitationTitle(cite.title),
				domain: parsed.hostname.replace(/^www\./, ""),
				citationIndex: idx++,
			});
		} catch (e) {
			console.warn(`OpenRouter: skipping invalid citation URL: ${url}`, e);
		}
	}
	return citations;
}

export const openrouter: Provider = {
	id: "openrouter",
	name: "OpenRouter",
	access: "api",
	docsAnchor: "direct-model-apis",

	isConfigured: configuredWhen("OPENROUTER_API_KEY"),

	expectedLocalization(config: ModelConfig) {
		const slug = (config.version ?? "").replace(/:online$/, "");
		const searches = config.webSearch && !slug.startsWith("perplexity/");
		return searchesNatively(slug, searches) ? "native" : "instruction";
	},

	async converse(_model: string, input: ConversationInput, options?: ProviderOptions): Promise<ConversationResult> {
		const modelSlug = (options?.version ?? "").replace(/:online$/, "");
		if (!modelSlug) throw new Error("OpenRouter requires a version slug in SCRAPE_TARGETS");
		const searchTool = Boolean(options?.webSearch) && !modelSlug.startsWith("perplexity/");
		return converseTurns(
			input,
			options,
			async (messages) => {
				const res = await fetch(OPENROUTER_API_URL, {
					method: "POST",
					signal: answerSignal(),
					headers: openrouterHeaders(),
					body: JSON.stringify({
						model: modelSlug,
						messages,
						max_tokens: API_PROVIDER_MAX_OUTPUT_TOKENS.openrouter,
						...(searchTool ? { tools: [{ type: "openrouter:web_search" }] } : {}),
					}),
				});
				if (!res.ok) throw new Error(`OpenRouter API error (${res.status}): ${await res.text()}`);
				const data: any = await res.json();
				const content = data?.choices?.[0]?.message?.content;
				return {
					text: typeof content === "string" ? content : "",
					citations: extractCitationsFromOpenRouterResponse(data).map(({ url, title }) => ({
						url,
						...(title ? { title } : {}),
					})),
				};
			},
			modelSlug,
		);
	},

	async runStructuredResearch<T>({
		prompt,
		schema,
		webSearch = true,
	}: StructuredResearchOptions<T>): Promise<StructuredResearchResult<T>> {
		// Raw fetch: the AI SDK's OpenAI-compat path drops `tools` and `provider`.
		const body: Record<string, unknown> = {
			model: DEFAULT_RESEARCH_MODEL,
			messages: [{ role: "user", content: prompt }],
			response_format: jsonSchemaResponseFormat(schema),
		};
		if (webSearch) {
			body.tools = [{ type: "openrouter:web_search", parameters: { engine: "native" } }];
			// The only host with native search that enforces response_format after searching.
			body.provider = { only: ["anthropic"] };
		}
		const res = await fetch(OPENROUTER_API_URL, {
			method: "POST",
			signal: answerSignal(),
			headers: openrouterHeaders(),
			body: JSON.stringify(body),
		});
		if (!res.ok) {
			throw new Error(`OpenRouter API error (${res.status}): ${await res.text()}`);
		}
		const data: any = await res.json();
		const content = data?.choices?.[0]?.message?.content;
		if (typeof content !== "string") {
			throw new Error(`OpenRouter returned no JSON content (model=${DEFAULT_RESEARCH_MODEL})`);
		}
		return {
			object: parseSchemaJson(schema, content),
			// The alias we sent, not the dated version OpenRouter resolved, as the other direct APIs report.
			modelVersion: DEFAULT_RESEARCH_MODEL,
		};
	},

	async run(model: string, prompt: string, options?: ProviderOptions): Promise<ScrapeResult> {
		const version = options?.version;
		if (!version) {
			throw new Error(
				`OpenRouter requires a version slug in SCRAPE_TARGETS. ` +
					`Example: ${model}:openrouter:openai/gpt-5-mini:online`,
			);
		}

		const modelSlug = version.replace(/:online$/, "");
		// Perplexity always searches and has no tool-use endpoint.
		const searchTool = Boolean(options?.webSearch) && !modelSlug.startsWith("perplexity/");
		const { userLocation, system, localization } = openrouterLocalization(modelSlug, searchTool, options?.locale);

		const body: Record<string, unknown> = {
			model: modelSlug,
			messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }],
			max_tokens: API_PROVIDER_MAX_OUTPUT_TOKENS.openrouter,
		};
		if (searchTool) {
			body.tools = [
				userLocation
					? { type: "openrouter:web_search", parameters: { user_location: userLocation } }
					: { type: "openrouter:web_search" },
			];
		}
		// xAI ignores OpenRouter's search caps and runs eight or more searches per
		// grounded answer, so reasoning effort is the only lever on Grok's cost.
		if (modelSlug.startsWith("x-ai/")) body.reasoning = { effort: "minimal" };

		// Raw fetch: the SDK's ChatAssistantMessage schema strips the annotations
		// that carry web search citations.
		const res = await fetch(OPENROUTER_API_URL, {
			method: "POST",
			signal: answerSignal(),
			headers: openrouterHeaders(),
			body: JSON.stringify(body),
		});

		if (!res.ok) {
			throw new Error(`OpenRouter API error (${res.status}): ${await res.text()}`);
		}

		const data: any = await res.json();

		const finishReason = data?.choices?.[0]?.finish_reason;
		warnIfOutputCapped("openrouter", modelSlug, finishReason);
		// A reasoning model can spend its whole output budget before answering. Stored, that reply
		// would count as an answer naming nobody; failed, it is retried next cycle.
		if (tryExtractTextContent(data, "openrouter") === null) {
			throw new Error(`OpenRouter returned no answer (finish_reason: ${finishReason ?? "none"})`);
		}

		const citations = extractCitationsFromOpenRouterResponse(data);

		return {
			rawOutput: data,
			// OpenRouter doesn't expose the search queries the model made internally.
			webQueries: reportedWebQueries([], { searchProven: citations.length > 0 }),
			modelVersion: data?.model ?? modelSlug,
			localization,
		};
	},
};
