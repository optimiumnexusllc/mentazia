import { tl } from "@workspace/i18n";
import { dedupeKey } from "@workspace/lib/bulk-prompts";
import { PROMPT_SUGGESTION_RUNS_PER_DAY } from "@workspace/lib/constants";
import { db } from "@workspace/lib/db/db";
import { brands, competitors, prompts } from "@workspace/lib/db/schema";
import { resolveAiLocale } from "@workspace/lib/markets";
import type { OnboardingPrompt } from "@workspace/lib/onboarding";
import { eq } from "drizzle-orm";
import { getBoss } from "@/lib/boss-client";
import {
	brandJobs,
	cancelLatestBrandJob,
	describeWait,
	IN_FLIGHT_STATES,
	readBrandJob,
	runsInLastDay,
} from "@/lib/brand-jobs";

const SUGGEST_PROMPTS_QUEUE = "suggest-prompts";
const SUGGESTIONS_PER_RUN = 5;

const GENERIC_FAILURE = "Impossible de suggérer des prompts. Veuillez réessayer.";

export type PromptSuggestionsStatus =
	| { status: "pending" }
	| { status: "done"; prompts: OnboardingPrompt[] }
	| { status: "failed"; error: string };

export interface PromptSuggestionsInput {
	brandId: string;
	exclude: string[];
}

export async function enqueuePromptSuggestions(input: PromptSuggestionsInput): Promise<{ remaining: number }> {
	const jobs = await brandJobs(SUGGEST_PROMPTS_QUEUE, input.brandId);
	const { used, resetsAt } = runsInLastDay(jobs);

	const latest = jobs[0];
	if (latest && IN_FLIGHT_STATES.has(latest.state)) {
		return { remaining: Math.max(0, PROMPT_SUGGESTION_RUNS_PER_DAY - used) };
	}

	if (used >= PROMPT_SUGGESTION_RUNS_PER_DAY) {
		throw new Error(
			tl(
				`Vous avez utilisé vos ${PROMPT_SUGGESTION_RUNS_PER_DAY} suggestions de prompts du jour. Réessayez dans ${describeWait(resetsAt)}.`,
				`You've used all ${PROMPT_SUGGESTION_RUNS_PER_DAY} prompt suggestion runs for today. Try again in ${describeWait(resetsAt)}.`,
			),
		);
	}

	const [brand, brandPrompts, brandCompetitors] = await Promise.all([
		db.query.brands.findFirst({ where: eq(brands.id, input.brandId) }),
		db.select({ value: prompts.value, tags: prompts.tags }).from(prompts).where(eq(prompts.brandId, input.brandId)),
		db.select({ name: competitors.name }).from(competitors).where(eq(competitors.brandId, input.brandId)),
	]);
	if (!brand) throw new Error("Brand not found");

	const existing = new Map<string, string>();
	for (const value of [...brandPrompts.map((p) => p.value), ...input.exclude]) {
		const key = dedupeKey(value);
		if (key && !existing.has(key)) existing.set(key, value.trim());
	}

	const { country, language } = resolveAiLocale(brand);
	const boss = await getBoss();
	await boss.send(SUGGEST_PROMPTS_QUEUE, {
		brandId: input.brandId,
		website: brand.website,
		brandName: brand.name,
		existingPrompts: [...existing.values()],
		existingTags: [...new Set(brandPrompts.flatMap((p) => p.tags ?? []))].sort(),
		competitors: brandCompetitors.map((c) => c.name),
		count: SUGGESTIONS_PER_RUN,
		market: { country, language },
	});

	return { remaining: PROMPT_SUGGESTION_RUNS_PER_DAY - used - 1 };
}

export async function getPromptSuggestionsStatus(brandId: string): Promise<PromptSuggestionsStatus> {
	const job = await readBrandJob<{ prompts: OnboardingPrompt[] }>(SUGGEST_PROMPTS_QUEUE, brandId, GENERIC_FAILURE);
	return job.status === "done" ? { status: "done", prompts: job.output.prompts } : job;
}

export async function cancelPromptSuggestions(brandId: string): Promise<void> {
	await cancelLatestBrandJob(SUGGEST_PROMPTS_QUEUE, brandId);
}
