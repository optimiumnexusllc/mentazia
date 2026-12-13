import { createFileRoute } from "@tanstack/react-router";
import { shopifyCallbackResponse } from "@/server/shopify-routes";

export const Route = createFileRoute("/api/connectors/shopify/callback")({
	server: {
		handlers: {
			GET: ({ request }) => shopifyCallbackResponse(request),
		},
	},
});
