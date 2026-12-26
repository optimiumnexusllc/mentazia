export const RUNS_PER_PROMPT_FALLBACK = 5;

/**
 * Answers vary between identical calls, so sampling several makes a mention rate
 * a measurement, at that multiple of provider spend. Outside cloud only; cloud
 * takes it from the plan. Server-only.
 */
export function getRunsPerPrompt(): number {
	const raw = typeof process !== "undefined" ? process.env.RUNS_PER_PROMPT : undefined;
	if (!raw) return RUNS_PER_PROMPT_FALLBACK;
	const parsed = Number(raw);
	if (!Number.isInteger(parsed) || parsed < 1) return RUNS_PER_PROMPT_FALLBACK;
	return parsed;
}

export const DEFAULT_DELAY_HOURS_FALLBACK = 24;

/** Server-only; client code reads clientConfig.defaultDelayHours. */
export function getDefaultDelayHours(): number {
	const raw = typeof process !== "undefined" ? process.env.DEFAULT_DELAY_HOURS : undefined;
	if (!raw) return DEFAULT_DELAY_HOURS_FALLBACK;
	const parsed = Number(raw);
	if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_DELAY_HOURS_FALLBACK;
	return parsed;
}

export const MAX_COMPETITORS = 500;
export const MAX_PROMPTS = 100;

export const PROMPT_SUGGESTION_RUNS_PER_DAY = 5;

/** Each run reads the site and calls a model with web search; the wizard needs a few, a loop needs many. */
export const ANALYZE_BRAND_RUNS_PER_DAY = 10;

/** Each proposal reads the site and asks a model to draft the fact sheet: a few a day cover any real edit. */
export const FACT_PROPOSAL_RUNS_PER_DAY = 10;

/**
 * A tracked prompt is a question as a person types it. Every cycle sends it to
 * every engine, so its length is what each call costs; 500 is also the most
 * DataForSEO's LLM endpoints accept.
 */
export const MAX_PROMPT_CHARS = 500;
export const MAX_TAG_CHARS = 50;
export const MAX_TAGS_PER_PROMPT = 20;

/** Bounds on what a member may store and every page and model prompt then reads back. */
export const MAX_NAME_CHARS = 100;
export const MAX_DOMAIN_CHARS = 253;
export const MAX_URL_CHARS = 2048;
export const MAX_LIST_ITEMS = 50;

/** For a search that happened but whose query strings the provider withholds. Fan-out reads filter it out. */
export const WEB_QUERIES_UNAVAILABLE = "unavailable";
