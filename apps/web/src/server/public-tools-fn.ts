/**
 * What the public tools' pages read back after their form was posted
 * (public-tools.ts): the outcome a token stands for. Server-function wrappers
 * in their own module, so the browser graph never pulls in the tools' code.
 */
import { createServerFn } from "@tanstack/react-start";
import type { AiCheckResult } from "@workspace/lib/ai-check";
import type { SiteAuditResult } from "@workspace/lib/site-audit";
import { z } from "zod";
import { NOT_KEPT_HEADERS } from "@/marketing/delivery-meta";
import type { FormError } from "@/marketing/tools/form-error";
import type { PublicQuoteResult } from "./geo-services-public";

export interface PublicToolView<R> {
	values: Record<string, string | string[]>;
	error?: FormError;
	result?: R;
	/** The page was opened with a token that is no longer (or never was) kept. */
	expired?: boolean;
}

/** The page's response headers (a route's `headers`): set whenever it shows a visitor's outcome. */
export function toolPageHeaders(loaderData: { outcome: unknown } | undefined): Record<string, string> | undefined {
	return loaderData?.outcome ? { ...NOT_KEPT_HEADERS } : undefined;
}

const TOKEN_MAX = 64;
const input = z.object({ token: z.string().max(TOKEN_MAX).optional() });

async function view<R>(kind: "audit" | "ai-check" | "quote", token?: string): Promise<PublicToolView<R> | null> {
	const { postedOutcome, readOutcome } = await import("./public-tools");
	const outcome = postedOutcome(kind) ?? readOutcome(kind, token);
	if (!outcome) return token ? { values: {}, expired: true } : null;
	return { values: outcome.values, error: outcome.error, result: outcome.result as R | undefined };
}

export interface PublicToolPage<R> {
	outcome: PublicToolView<R> | null;
	/** Turnstile's public key while the forms ask for the check. */
	captchaSiteKey: string | null;
}

async function page<R>(kind: "audit" | "ai-check" | "quote", token?: string): Promise<PublicToolPage<R>> {
	const { publicCaptchaSiteKey } = await import("./turnstile");
	const outcome = await view<R>(kind, token);
	if (outcome) {
		const { setResponseHeaders } = await import("@tanstack/react-start/server");
		setResponseHeaders(new Headers(NOT_KEPT_HEADERS));
	}
	return { outcome, captchaSiteKey: publicCaptchaSiteKey() };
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
	.handler(async ({ data }) => await page<PublicQuoteResult>("quote", data.token));
