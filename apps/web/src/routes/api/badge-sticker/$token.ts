import { createFileRoute } from "@tanstack/react-router";
import { stickerSvg } from "@workspace/lib/badge/qr";
import { badgeVerifyUrl, readPublicBadge } from "@/server/badge";

/** The print-ready card: score, QR code and the address it opens, written out so anyone can check it. */
export const Route = createFileRoute("/api/badge-sticker/$token")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const token = params.token.replace(/\.svg$/, "");
				const badge = await readPublicBadge(token);
				if (!badge) return new Response("Not found", { status: 404 });
				const search = new URL(request.url).searchParams;
				const svg = stickerSvg({
					url: badgeVerifyUrl(token, "qr"),
					score: badge.score,
					grade: badge.grade,
					locale: search.get("lang") === "en" ? "en" : "fr",
				});
				return new Response(svg, {
					headers: {
						"Content-Type": "image/svg+xml; charset=utf-8",
						"Cache-Control": "public, max-age=3600",
						"Cross-Origin-Resource-Policy": "cross-origin",
						"X-Content-Type-Options": "nosniff",
						...(search.get("download") === "1" && {
							"Content-Disposition": 'attachment; filename="mentazia-score-geo.svg"',
						}),
					},
				});
			},
		},
	},
});
