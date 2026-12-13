import { createFileRoute } from "@tanstack/react-router";
import { preflight } from "@/server/ai-collect";
import { handleOrders } from "@/server/revenue-webhooks";

export const Route = createFileRoute("/api/collect/v1/orders")({
	server: {
		handlers: {
			OPTIONS: () => preflight(),
			POST: ({ request }) => handleOrders(request),
		},
	},
});
