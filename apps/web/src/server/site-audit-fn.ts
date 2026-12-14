/**
 * Server-function wrappers in their own module, so the browser graph never pulls
 * in the audit's network and database code.
 */
import { createServerFn } from "@tanstack/react-start";
import type { SiteAuditResult } from "@workspace/lib/site-audit";
import { z } from "zod";
import { isAdmin, requireAuthSession, requireBrandWrite } from "@/lib/auth/helpers";
import { type AuditLeadRow, auditBrandSite, listAuditLeads } from "@/server/site-audit";

export const runBrandSiteAuditFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), force: z.boolean().default(false) }))
	.handler(async ({ data }): Promise<SiteAuditResult> => {
		await requireBrandWrite(data.brandId);
		return await auditBrandSite(data.brandId, data.force);
	});

export const listAuditLeadsFn = createServerFn({ method: "GET" }).handler(async (): Promise<AuditLeadRow[]> => {
	const session = await requireAuthSession();
	if (!isAdmin(session)) throw new Error("Unauthorized: Admin access required");
	return await listAuditLeads();
});
