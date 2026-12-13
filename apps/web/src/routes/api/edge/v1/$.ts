import { createFileRoute } from "@tanstack/react-router";
import { edgeGet, edgeReport } from "@/server/edge-route";

const HTTP_METHOD_NOT_ALLOWED = 405;

export const Route = createFileRoute("/api/edge/v1/$")({
	server: {
		handlers: {
			GET: ({ request, params }) => edgeGet(request, params._splat ?? ""),
			HEAD: ({ request, params }) => edgeGet(request, params._splat ?? ""),
			POST: ({ request, params }) =>
				params._splat === "events"
					? edgeReport(request)
					: Promise.resolve(new Response(null, { status: HTTP_METHOD_NOT_ALLOWED, headers: { Allow: "GET, HEAD" } })),
		},
	},
});
