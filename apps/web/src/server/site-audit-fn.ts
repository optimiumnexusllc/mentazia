/**
 * Server-function wrappers in their own module, so the browser graph never pulls
 * in the audit's network and database code.
 */
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import type { AiCheckResult } from "@workspace/lib/ai-check";
import type { SiteAuditResult } from "@workspace/lib/site-audit";
import { z } from "zod";
import { isAdmin, requireAuthSession, requireBrandSession } from "@/lib/auth/helpers";
import { type AuditLeadRow, auditBrandSite, listAuditLeads, runPublicAudit } from "@/server/site-audit";

export const runBrandSiteAuditFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), force: z.boolean().default(false) }))
	.handler(async ({ data }): Promise<SiteAuditResult> => {
		await requireBrandSession(data.brandId);
		return await auditBrandSite(data.brandId, data.force);
	});

function clientKey(): string {
	const headers = getRequestHeaders();
	const forwarded = headers.get("cf-connecting-ip") ?? headers.get("x-forwarded-for")?.split(",")[0];
	return forwarded?.trim() || headers.get("x-real-ip") || "unknown";
}

export const runPublicSiteAuditFn = createServerFn({ method: "POST" })
	.validator(z.object({ url: z.string().min(3).max(300), email: z.string().email().max(254) }))
	.handler(async ({ data }): Promise<SiteAuditResult> => {
		return await runPublicAudit({ url: data.url, email: data.email, clientKey: clientKey() });
	});

export const listAuditLeadsFn = createServerFn({ method: "GET" }).handler(async (): Promise<AuditLeadRow[]> => {
	const session = await requireAuthSession();
	if (!isAdmin(session)) throw new Error("Unauthorized: Admin access required");
	return await listAuditLeads();
});

export const runPublicAiCheckFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandName: z.string().trim().min(2).max(80),
			website: z.string().trim().max(200),
			need: z.string().trim().min(3).max(160),
			email: z.string().email().max(254),
		}),
	)
	.handler(async ({ data }): Promise<AiCheckResult> => {
		const { runPublicAiCheck } = await import("@/server/ai-check");
		return await runPublicAiCheck({ ...data, clientKey: clientKey() });
	});

export const aiCheckAvailableFn = createServerFn({ method: "GET" }).handler(async (): Promise<boolean> => {
	const { aiCheckAvailable } = await import("@/server/ai-check");
	return aiCheckAvailable();
});
