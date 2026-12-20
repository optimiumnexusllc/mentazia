/**
 * Explicit bounds on every provider call. Left to undici's defaults (five minutes for headers, five more
 * between body chunks) a stalled answer could hold a prompt slot until its job expires.
 */

/** A direct API answer, web search included. */
export const PROVIDER_ANSWER_TIMEOUT_MS = 180_000;
/** Creating, polling or listing a scraper task: each is quick when the service is healthy. */
export const PROVIDER_TASK_TIMEOUT_MS = 30_000;

export const answerSignal = (): AbortSignal => AbortSignal.timeout(PROVIDER_ANSWER_TIMEOUT_MS);
export const taskSignal = (): AbortSignal => AbortSignal.timeout(PROVIDER_TASK_TIMEOUT_MS);
