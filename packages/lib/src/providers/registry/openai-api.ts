import { createOpenAI, openai } from "@ai-sdk/openai";
import { generateText, type InferToolOutput } from "ai";
import { getCredential } from "../../secrets";
import {
	API_PROVIDER_MAX_OUTPUT_TOKENS,
	configuredWhen,
	OPENAI_WEB_SEARCH_CONTEXT_SIZE,
	OPENAI_WEB_SEARCH_MAX_TOOL_CALLS,
	RESEARCH_WEB_SEARCH_CONTEXT_SIZE,
	RESEARCH_WEB_SEARCH_MAX_USES,
	reportedWebQueries,
	warnIfOutputCapped,
} from "../config";
import { INSTRUCTED, type Localization, localeInstruction, NATIVE } from "../localization";
import { answerSignal } from "../timeouts";
import type {
	ConversationInput,
	ConversationResult,
	Provider,
	ProviderOptions,
	ScrapeResult,
	StructuredResearchOptions,
	StructuredResearchResult,
} from "../types";
import { structuredResearch } from "./ai-sdk";
import { type ChatMessage, converseTurns, urlSources } from "./conversation";
import { nonEmptyStrings } from "./scrape-shared";

const DEFAULT_RESEARCH_MODEL = "gpt-6-luna";

function getOpenAIResponsesModel(model: string) {
	const apiKey = getCredential("OPENAI_API_KEY");
	const provider = apiKey ? createOpenAI({ apiKey }) : openai;
	return provider.responses(model);
}

type WebSearchOutput = InferToolOutput<ReturnType<typeof openai.tools.webSearch>>;

/**
 * The query comes back on the tool result, not the call, whose input is empty.
 * `output` is `unknown` because `tools` is conditional, so callers match `toolName`
 * first; the SDK's shape still catches a renamed field.
 */
function webSearchQueries(output: unknown): string[] {
	const action = (output as WebSearchOutput).action;
	if (action?.type !== "search") return [];
	return nonEmptyStrings([action.query, ...(action.queries ?? [])]);
}

function isResponsesPayload(body: unknown): body is { output: unknown[] } {
	return Array.isArray((body as { output?: unknown } | null | undefined)?.output);
}

function rebuildRawOutput(result: { text: string; sources: readonly { sourceType: string }[] }) {
	const annotations = result.sources
		.filter((source): source is typeof source & { url: string; title?: string } => source.sourceType === "url")
		.map((source) => ({ type: "url_citation", url: source.url, title: source.title }));
	return {
		output: [{ type: "message", content: [{ type: "output_text", text: result.text, annotations }] }],
	};
}

/** The search tool takes the user's country; an answer without search gets the neutral note instead. */
export function openaiLocalization(options?: ProviderOptions): {
	userLocation?: { type: "approximate"; country: string };
	system?: string;
	localization?: Localization;
} {
	const locale = options?.locale;
	if (!locale) return {};
	if (options?.webSearch)
		return { userLocation: { type: "approximate", country: locale.country }, localization: NATIVE };
	return { system: localeInstruction(locale), localization: INSTRUCTED };
}

async function runOpenAI(prompt: string, model: string, options?: ProviderOptions): Promise<ScrapeResult> {
	const webSearch = options?.webSearch === true;
	const { userLocation, system, localization } = openaiLocalization(options);

	const result = await generateText({
		abortSignal: answerSignal(),
		// Routed through getOpenAIResponsesModel (not the bare `openai` global,
		// which reads process.env internally) so overlay credentials apply here.
		model: getOpenAIResponsesModel(model),
		...(system ? { system } : {}),
		prompt,
		maxOutputTokens: API_PROVIDER_MAX_OUTPUT_TOKENS["openai-api"],
		toolChoice: webSearch ? "auto" : "none",
		...(webSearch
			? {
					tools: {
						web_search: openai.tools.webSearch({
							searchContextSize: OPENAI_WEB_SEARCH_CONTEXT_SIZE,
							...(userLocation ? { userLocation } : {}),
						}),
					},
					providerOptions: { openai: { maxToolCalls: OPENAI_WEB_SEARCH_MAX_TOOL_CALLS } },
				}
			: {}),
	});

	warnIfOutputCapped("openai-api", model, result.finishReason);

	// The payload's web_search_call items are the only record of what the model
	// searched; the rebuilt fallback carries the answer and citations but none.
	const body = result.response?.body;
	const rawOutput = isResponsesPayload(body) ? body : rebuildRawOutput(result);

	const webQueries = result.content.flatMap((part) =>
		part.type === "tool-result" && part.toolName === "web_search" ? webSearchQueries(part.output) : [],
	);

	return {
		rawOutput,
		webQueries: reportedWebQueries(webQueries, { webSearch: options?.webSearch ?? false }),
		modelVersion: model,
		localization,
	};
}

async function openaiTurn(model: string, messages: ChatMessage[], webSearch: boolean) {
	const [first, ...rest] = messages;
	const system = first?.role === "system" ? first.content : undefined;
	const result = await generateText({
		abortSignal: answerSignal(),
		model: getOpenAIResponsesModel(model),
		...(system ? { system } : {}),
		messages: (system ? rest : messages).map((message) => ({
			role: message.role === "assistant" ? ("assistant" as const) : ("user" as const),
			content: message.content,
		})),
		maxOutputTokens: API_PROVIDER_MAX_OUTPUT_TOKENS["openai-api"],
		toolChoice: webSearch ? "auto" : "none",
		...(webSearch
			? {
					tools: { web_search: openai.tools.webSearch({ searchContextSize: OPENAI_WEB_SEARCH_CONTEXT_SIZE }) },
					providerOptions: { openai: { maxToolCalls: OPENAI_WEB_SEARCH_MAX_TOOL_CALLS } },
				}
			: {}),
	});
	return { text: result.text, citations: urlSources(result.sources) };
}

export const openaiApi: Provider = {
	id: "openai-api",
	name: "OpenAI API",
	access: "api",
	docsAnchor: "direct-model-apis",

	isConfigured: configuredWhen("OPENAI_API_KEY"),

	expectedLocalization(config) {
		return config.webSearch ? "native" : "instruction";
	},

	async run(model: string, prompt: string, options?: ProviderOptions): Promise<ScrapeResult> {
		const version = options?.version ?? DEFAULT_RESEARCH_MODEL;
		return runOpenAI(prompt, version, options);
	},

	async converse(_model: string, input: ConversationInput, options?: ProviderOptions): Promise<ConversationResult> {
		const version = options?.version ?? DEFAULT_RESEARCH_MODEL;
		return converseTurns(
			input,
			options,
			(messages) => openaiTurn(version, messages, options?.webSearch === true),
			version,
		);
	},

	async runStructuredResearch<T>({
		prompt,
		schema,
		webSearch = true,
	}: StructuredResearchOptions<T>): Promise<StructuredResearchResult<T>> {
		const object = await structuredResearch(getOpenAIResponsesModel(DEFAULT_RESEARCH_MODEL), {
			prompt,
			schema,
			...(webSearch
				? {
						tools: {
							web_search: openai.tools.webSearch({ searchContextSize: RESEARCH_WEB_SEARCH_CONTEXT_SIZE }),
						},
						providerOptions: { openai: { maxToolCalls: RESEARCH_WEB_SEARCH_MAX_USES } },
					}
				: {}),
		});
		return { object, modelVersion: DEFAULT_RESEARCH_MODEL };
	},
};
