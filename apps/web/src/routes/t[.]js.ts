import { createFileRoute } from "@tanstack/react-router";
import { trackerScript } from "@/lib/ai-tracker-script";

/** The AI-visit script sites embed: cacheable, loadable from any origin, no cookie. */
export const Route = createFileRoute("/t.js")({
	server: {
		handlers: {
			GET: () =>
				new Response(trackerScript(), {
					headers: {
						"Content-Type": "application/javascript; charset=utf-8",
						"Cache-Control": "public, max-age=3600",
						"Access-Control-Allow-Origin": "*",
						"Cross-Origin-Resource-Policy": "cross-origin",
						"X-Content-Type-Options": "nosniff",
					},
				}),
		},
	},
});
