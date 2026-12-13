import { createFileRoute } from "@tanstack/react-router";
import { handleShopifyWebhook } from "@/server/revenue-webhooks";

export const Route = createFileRoute("/api/revenue/shopify/$token")({
	server: {
		handlers: {
			POST: ({ request, params }) => handleShopifyWebhook(request, params.token),
		},
	},
});
