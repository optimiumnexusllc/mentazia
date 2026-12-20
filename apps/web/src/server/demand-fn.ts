/**
 * The "Demande IA" page: topics and their estimated demand, proposed prompts,
 * Google's AI features for tracked keywords. Refreshes run in the worker, within
 * the brand's monthly data budget.
 */

import { createServerFn } from "@tanstack/react-start";
import { tl } from "@workspace/i18n";
import { addDemandPrompt, DEMAND_QUEUE, DemandPromptError, dismissDemandPrompts } from "@workspace/lib/demand";
import { WriteDeniedError } from "@workspace/lib/entitlements";
import { z } from "zod";
import { requireBrandSession, requireBrandWrite } from "@/lib/auth/helpers";
import { getBoss } from "@/lib/boss-client";
import { createMultiplePromptJobSchedulers } from "@/lib/job-scheduler";
import { takeManualSlot } from "@/lib/manual-slot";
import { demandPage } from "./demand-core";

const brandInput = z.object({ brandId: z.string() });
const HOUR = 3_600_000;
/** A refresh by hand at most once an hour per brand: the budget caps spend, this caps load. */
const REFRESH_GAP = HOUR;
const MS_PER_SECOND = 1000;
const MAX_PROMPT_CHARS = 500;
const MAX_DISMISS = 100;

export const getDemandFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		return demandPage(data.brandId);
	});

/** A singleton key alone dedupes nothing on a `standard` queue: the window holds across restarts and instances. */
export function demandSendOptions(brandId: string) {
	return { singletonKey: `ai-demand:${brandId}`, singletonSeconds: REFRESH_GAP / MS_PER_SECOND, retryLimit: 0 };
}

export const refreshDemandFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), topics: z.boolean(), discovery: z.boolean() }))
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`ai-demand:${data.brandId}`, REFRESH_GAP);
		const boss = await getBoss();
		await boss.send(
			DEMAND_QUEUE,
			{ brandId: data.brandId, topics: data.topics, discovery: data.discovery },
			demandSendOptions(data.brandId),
		);
		return { queued: true };
	});

const PROMPT_ERRORS: Record<string, () => string> = {
	duplicate: () => tl("Ce prompt est déjà suivi (ou presque).", "This prompt is already tracked (or nearly)."),
	"not-found": () =>
		tl("Ce prompt n’est plus proposé. Actualisez la page.", "This prompt is no longer proposed. Refresh the page."),
};

async function schedulePrompt(promptId: string): Promise<void> {
	try {
		await createMultiplePromptJobSchedulers([promptId]);
	} catch (err) {
		console.error("Failed to create the job scheduler for a proposed prompt:", err);
	}
}

export const addDemandPromptFn = createServerFn({ method: "POST" })
	.validator(
		z.object({ brandId: z.string(), id: z.string().uuid(), prompt: z.string().max(MAX_PROMPT_CHARS).optional() }),
	)
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		try {
			const { promptId } = await addDemandPrompt(data.brandId, data.id, data.prompt);
			void schedulePrompt(promptId);
			return { ok: true as const, promptId };
		} catch (error) {
			if (error instanceof DemandPromptError) {
				return { ok: false as const, message: (PROMPT_ERRORS[error.message] ?? PROMPT_ERRORS["not-found"])() };
			}
			if (error instanceof WriteDeniedError) return { ok: false as const, message: error.message };
			throw error;
		}
	});

export const dismissDemandPromptsFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), ids: z.array(z.string().uuid()).min(1).max(MAX_DISMISS) }))
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		return { dismissed: await dismissDemandPrompts(data.brandId, data.ids) };
	});
