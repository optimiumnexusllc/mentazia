import type { ModelConfig } from "@workspace/config/scrape-targets";
import type { z } from "zod";
import type { AiLocale, ExpectedLocalization, Localization } from "./localization";

export type { ModelConfig };

/** Text and citations are re-derived from `rawOutput` on every replay, so it must keep whatever extraction reads. */
export interface ScrapeResult {
	rawOutput: unknown;
	webQueries: string[];
	modelVersion?: string;
	/** How the requested market was honored; omitted when none was requested. */
	localization?: Localization;
}

export interface ProviderOptions {
	webSearch?: boolean;
	version?: string;
	/** The market the answer should be read from. */
	locale?: AiLocale;
}

export interface StructuredResearchOptions<T> {
	prompt: string;
	schema: z.ZodType<T>;
	/** Defaults to true. False for a single completion over context supplied in the prompt. */
	webSearch?: boolean;
}

export interface StructuredResearchResult<T> {
	object: T;
	/** After any `:online` suffixing. */
	modelVersion?: string;
}

/**
 * "scraped" reads back the consumer product, surface and all (ads, shopping,
 * the citations a user sees); "api" is the model's own answer, grounded only
 * when its search tool is on.
 */
export type ProviderAccess = "scraped" | "api";

export interface ConversationInput {
	/** A neutral note on who is asking; none for a plain conversation. */
	system?: string;
	/** The question, then each follow-up, asked in turn in one conversation. */
	turns: string[];
}

export interface ConversationTurn {
	text: string;
	citations: { url: string; title?: string }[];
}

export interface ConversationResult {
	turns: ConversationTurn[];
	modelVersion?: string;
}

export interface Provider {
	id: string;
	name: string;
	access: ProviderAccess;
	/** For a provider offering both paths, like DataForSEO, which uses its API when a target pins a version. */
	accessFor?(config: ModelConfig): ProviderAccess;
	/** Anchor in the provider setup guide; omitted by the test stub. */
	docsAnchor?: string;
	isConfigured(): boolean;
	run(model: string, prompt: string, options?: ProviderOptions): Promise<ScrapeResult>;
	/** An error message for a target this provider can't serve. Omitted by providers that accept any model. */
	validateTarget?(config: ModelConfig): string | null;
	/** Omitted by providers that can't localize at all. */
	expectedLocalization?(config: ModelConfig, locale: AiLocale): ExpectedLocalization;
	/** The provider's live list of countries for a target its expectation calls "varies"; null without one. */
	servedCountries?(config: ModelConfig): Promise<Set<string> | null>;

	/** Direct API providers only: a multi-turn conversation. Scraped surfaces read one question at a time. */
	converse?(model: string, input: ConversationInput, options?: ProviderOptions): Promise<ConversationResult>;

	/** Direct API providers only; a deployment needs at least one. */
	runStructuredResearch?<T>(options: StructuredResearchOptions<T>): Promise<StructuredResearchResult<T>>;
}

export interface TestResult {
	success: boolean;
	latencyMs: number;
	error?: string;
	sampleOutput?: string;
}
