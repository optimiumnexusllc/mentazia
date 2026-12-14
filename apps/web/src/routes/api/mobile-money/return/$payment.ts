import { createFileRoute } from "@tanstack/react-router";
import { handleMobileMoneyReturn } from "@/server/mobile-money-webhook";

export const Route = createFileRoute("/api/mobile-money/return/$payment")({
	server: {
		handlers: {
			GET: ({ params }) => handleMobileMoneyReturn(params.payment),
			POST: ({ params }) => handleMobileMoneyReturn(params.payment),
		},
	},
});
