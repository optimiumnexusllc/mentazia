/** Read-only: AI-attributed revenue of the brand over 7, 30 or 90 days, against the period before. */
import { createFileRoute } from "@tanstack/react-router";
import { revenueView } from "@workspace/lib/revenue";
import { createApiHandler, withMethodGuard } from "@/lib/api/handler";
import { brandRevenueQuery, brandRevenueSchema } from "@/lib/api/schemas/revenue";
import { requireBrandInScope } from "@/lib/api/scope";
import { publicRevenue } from "@/server/revenue-api";

export const Route = createFileRoute("/api/v1/brands/$brandId/revenue")({
	server: {
		handlers: withMethodGuard({
			GET: createApiHandler({
				response: brandRevenueSchema,
				query: brandRevenueQuery,
				scopes: ["read"],
				handle: async ({ params, query, auth }) => {
					const brand = await requireBrandInScope(auth, params.brandId);
					return publicRevenue(brand.id, await revenueView(brand.id, { days: Number(query.days) }));
				},
			}),
		}),
	},
});
