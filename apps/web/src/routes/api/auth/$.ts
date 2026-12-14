import { createFileRoute } from "@tanstack/react-router";
import { auth } from "@/lib/auth/server";
import { capStripeWebhookBody } from "@/server/stripe-webhook-body";

export const Route = createFileRoute("/api/auth/$")({
	server: {
		handlers: {
			GET: async ({ request }: { request: Request }) => {
				return await auth.handler(request);
			},
			POST: async ({ request }: { request: Request }) => {
				const capped = await capStripeWebhookBody(request);
				return capped instanceof Response ? capped : await auth.handler(capped);
			},
		},
	},
});
