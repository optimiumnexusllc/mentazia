import { createFileRoute } from "@tanstack/react-router";
import { qrSvg } from "@workspace/lib/badge/qr";
import { badgeVerifyUrl, readPublicBadge } from "@/server/badge";

/** The badge's QR code. Only a live badge gets one, and it always encodes this deployment's own address. */
export const Route = createFileRoute("/api/badge-qr/$token")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const token = params.token.replace(/\.svg$/, "");
				if (!(await readPublicBadge(token))) return new Response("Not found", { status: 404 });
				const search = new URL(request.url).searchParams;
				const size = Math.min(4096, Math.max(64, Number(search.get("size")) || 512));
				const svg = qrSvg(badgeVerifyUrl(token, "qr"), { size });
				return new Response(svg, {
					headers: {
						"Content-Type": "image/svg+xml; charset=utf-8",
						"Cache-Control": "public, max-age=86400",
						"Cross-Origin-Resource-Policy": "cross-origin",
						"X-Content-Type-Options": "nosniff",
						...(search.get("download") === "1" && {
							"Content-Disposition": 'attachment; filename="mentazia-qr-code.svg"',
						}),
					},
				});
			},
		},
	},
});
