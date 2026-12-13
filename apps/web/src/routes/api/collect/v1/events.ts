import { createFileRoute } from "@tanstack/react-router";
import { handleEvents, preflight } from "@/server/ai-collect";

export const Route = createFileRoute("/api/collect/v1/events")({
	server: {
		handlers: {
			OPTIONS: () => preflight(),
			POST: ({ request }) => handleEvents(request),
		},
	},
});
