import { createFileRoute } from "@tanstack/react-router";
import { handleLogs, preflight } from "@/server/ai-collect";

export const Route = createFileRoute("/api/collect/v1/logs")({
	server: {
		handlers: {
			OPTIONS: () => preflight(),
			POST: ({ request }) => handleLogs(request),
		},
	},
});
