/** Read-only: statuses are set by people on the Exactitude page. */
import { createFileRoute } from "@tanstack/react-router";
import { createApiHandler, withMethodGuard } from "@/lib/api/handler";
import { brandAccuracyErrorsSchema } from "@/lib/api/schemas/accuracy";
import { requireBrandInScope } from "@/lib/api/scope";
import { openAccuracyErrors } from "@/server/accuracy-core";

export const Route = createFileRoute("/api/v1/brands/$brandId/accuracy-errors")({
	server: {
		handlers: withMethodGuard({
			GET: createApiHandler({
				response: brandAccuracyErrorsSchema,
				scopes: ["read"],
				handle: async ({ params, auth }) => {
					const brand = await requireBrandInScope(auth, params.brandId);
					return openAccuracyErrors(brand.id);
				},
			}),
		}),
	},
});
