import { createFileRoute } from "@tanstack/react-router";
import { hostedResponse } from "@/server/hosted-route";

export const Route = createFileRoute("/api/hosted/$token/$")({
	server: {
		handlers: {
			GET: ({ request, params }) => hostedResponse(request, params.token, params._splat),
		},
	},
});
