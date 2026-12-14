import { createFileRoute } from "@tanstack/react-router";
import { handleMobileMoneyWebhook, handleWebhookPing } from "@/server/mobile-money-webhook";

export const Route = createFileRoute("/api/mobile-money/webhook/$provider/$token")({
	server: {
		handlers: {
			GET: () => handleWebhookPing(),
			POST: ({ request, params }) => handleMobileMoneyWebhook(request, params.provider, params.token),
		},
	},
});
