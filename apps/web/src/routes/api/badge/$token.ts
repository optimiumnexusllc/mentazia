import { createFileRoute } from "@tanstack/react-router";
import { badgeSvg } from "@workspace/lib/badge";
import { readPublicBadge } from "@/server/badge";

/**
 * The embeddable SVG. An unknown or switched-off badge still answers with an
 * image (a dash), so a site that embedded it shows something neutral rather
 * than a broken-image icon.
 */
export const Route = createFileRoute("/api/badge/$token")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const token = params.token.replace(/\.svg$/, "");
				const search = new URL(request.url).searchParams;
				const badge = await readPublicBadge(token);
				const svg = badgeSvg({
					score: badge?.score ?? null,
					grade: badge?.grade ?? null,
					theme: search.get("theme") === "dark" ? "dark" : "light",
					locale: search.get("lang") === "en" ? "en" : "fr",
				});
				return new Response(svg, {
					headers: {
						"Content-Type": "image/svg+xml; charset=utf-8",
						"Cache-Control": badge ? "public, max-age=3600, s-maxage=3600" : "public, max-age=300",
						"Cross-Origin-Resource-Policy": "cross-origin",
						"Access-Control-Allow-Origin": "*",
						"X-Content-Type-Options": "nosniff",
					},
				});
			},
		},
	},
});
