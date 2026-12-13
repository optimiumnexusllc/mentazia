import { createFileRoute } from "@tanstack/react-router";
import { edgeGet, edgeReport } from "@/server/edge-route";

export const Route = createFileRoute("/api/edge/v1/$")({
	server: {
		handlers: {
			GET: ({ request, params }) => edgeGet(request, params._splat ?? ""),
			HEAD: ({ request, params }) => edgeGet(request, params._splat ?? ""),
			POST: ({ request, params }) =>
				params._splat === "events"
					? edgeReport(request)
					: Promise.resolve(new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } })),
		},
	},
});
