/**
 * The fixes the site audit generates (robots.txt rules, llms.txt, Organization
 * JSON-LD), for tools that apply them: the Mentazia WordPress plugin reads this.
 * A fresh audit is reused for ten minutes, so polling stays cheap.
 */
import { createFileRoute } from "@tanstack/react-router";
import { generateFixes } from "@workspace/lib/site-audit/fixes";
import { createApiHandler, withMethodGuard } from "@/lib/api/handler";
import { brandSiteFixesSchema } from "@/lib/api/schemas/site-fixes";
import { requireBrandInScope } from "@/lib/api/scope";
import { auditBrandSite } from "@/server/site-audit";

export const Route = createFileRoute("/api/v1/brands/$brandId/site-fixes")({
	server: {
		handlers: withMethodGuard({
			GET: createApiHandler({
				response: brandSiteFixesSchema,
				scopes: ["read"],
				handle: async ({ params, auth }) => {
					const brand = await requireBrandInScope(auth, params.brandId);
					const result = await auditBrandSite(brand.id, false);
					return {
						brandId: brand.id,
						website: result.finalUrl ?? result.url,
						auditedAt: result.auditedAt,
						score: result.score,
						grade: result.grade,
						checks: result.checks.map((check) => ({ id: check.id, status: check.status })),
						fixes: generateFixes(result),
					};
				},
			}),
		}),
	},
});
