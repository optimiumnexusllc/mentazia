/**
 * What the public tools' pages read back after their form was posted
 * (public-tools.ts): the outcome a token stands for. Server-function wrappers
 * in their own module, so the browser graph never pulls in the tools' code.
 */
import { createServerFn } from "@tanstack/react-start";
import type { AiCheckResult } from "@workspace/lib/ai-check";
import type { SiteAuditResult } from "@workspace/lib/site-audit";
import { z } from "zod";
import type { FormError } from "@/marketing/tools/form-error";

export interface PublicToolView<R> {
	values: Record<string, string | string[]>;
	error?: FormError;
	result?: R;
}

const TOKEN_MAX = 64;
const input = z.object({ token: z.string().max(TOKEN_MAX).optional() });

async function view<R>(kind: "audit" | "ai-check" | "quote", token?: string): Promise<PublicToolView<R> | null> {
	const { postedOutcome, readOutcome } = await import("./public-tools");
	const outcome = postedOutcome(kind) ?? readOutcome(kind, token);
	if (!outcome) return null;
	return { values: outcome.values, error: outcome.error, result: outcome.result as R | undefined };
}

export interface PublicToolPage<R> {
	outcome: PublicToolView<R> | null;
	/** Turnstile's public key while the forms ask for the check. */
	captchaSiteKey: string | null;
}

async function page<R>(kind: "audit" | "ai-check" | "quote", token?: string): Promise<PublicToolPage<R>> {
	const { publicCaptchaSiteKey } = await import("./turnstile");
	return { outcome: await view<R>(kind, token), captchaSiteKey: publicCaptchaSiteKey() };
}

export const getAuditOutcomeFn = createServerFn({ method: "GET" })
	.validator(input)
	.handler(async ({ data }) => await page<SiteAuditResult>("audit", data.token));

export const getAiCheckPageFn = createServerFn({ method: "GET" })
	.validator(input)
	.handler(async ({ data }) => {
		const { aiCheckAvailable } = await import("./ai-check");
		return { available: aiCheckAvailable(), ...(await page<AiCheckResult>("ai-check", data.token)) };
	});

export const getQuoteOutcomeFn = createServerFn({ method: "GET" })
	.validator(input)
	.handler(async ({ data }) => await page<{ ok: true }>("quote", data.token));
