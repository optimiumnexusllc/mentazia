import { createFileRoute } from "@tanstack/react-router";
import { OG_FONTS } from "@workspace/og/fonts";
import { renderOgPng } from "@workspace/og/rasterize";
import { OG_HEIGHT, OG_WIDTH } from "@workspace/og/render";
import { cardPath, ogCard } from "@/marketing/og-card";
import { iconDataUri, NOT_FOUND } from "@/server/og-icon";

export const Route = createFileRoute("/og/$")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const path = cardPath(params._splat);
				if (!path) return new Response("Not found", { status: NOT_FOUND });
				const search = new URL(request.url).searchParams;
				const png = await renderOgPng(
					ogCard({
						path,
						title: search.get("title"),
						description: search.get("description"),
						iconDataUri: iconDataUri(),
					}),
					{ width: OG_WIDTH, height: OG_HEIGHT, fonts: OG_FONTS },
				);
				return new Response(png, {
					headers: {
						"Content-Type": "image/png",
						// The text is in the URL, so a given URL always draws the same card.
						"Cache-Control": "public, max-age=31536000, immutable",
					},
				});
			},
		},
	},
});
