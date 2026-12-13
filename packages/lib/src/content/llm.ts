import type { z } from "zod";
import { resolveResearchProvider, runStructuredCompletionPrompt } from "../onboarding/llm";

export type LlmMode = "live" | "stub" | "none";

/** "stub" when ONBOARDING_LLM_TARGET names the stub provider (tests, keyless development). */
export function llmMode(): LlmMode {
	try {
		return resolveResearchProvider().id === "stub" ? "stub" : "live";
	} catch {
		return "none";
	}
}

export async function completeStructured<T>(
	prompt: string,
	schema: z.ZodType<T>,
): Promise<{ object: T; model: string | null }> {
	const result = await runStructuredCompletionPrompt(prompt, schema);
	return { object: result.object, model: result.modelVersion ?? null };
}
