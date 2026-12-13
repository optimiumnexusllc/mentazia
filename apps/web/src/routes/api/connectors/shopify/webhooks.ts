import { createFileRoute } from "@tanstack/react-router";
import { shopifyWebhookResponse } from "@/server/shopify-routes";

export const Route = createFileRoute("/api/connectors/shopify/webhooks")({
	server: {
		handlers: {
			POST: ({ request }) => shopifyWebhookResponse(request),
		},
	},
});
