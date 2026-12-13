/**
 * Read-only: refreshing spends the brand's DataForSEO budget, so the worker
 * decides when (monthly for topics, weekly for proposed prompts).
 */
import { createFileRoute } from "@tanstack/react-router";
import { createApiHandler, withMethodGuard } from "@/lib/api/handler";
import { brandDemandSchema } from "@/lib/api/schemas/demand";
import { requireBrandInScope } from "@/lib/api/scope";
import { brandDemand } from "@/server/demand-core";

export const Route = createFileRoute("/api/v1/brands/$brandId/demand")({
	server: {
		handlers: withMethodGuard({
			GET: createApiHandler({
				response: brandDemandSchema,
				scopes: ["read"],
				handle: async ({ params, auth }) => {
					const brand = await requireBrandInScope(auth, params.brandId);
					return brandDemand(brand.id);
				},
			}),
		}),
	},
});
