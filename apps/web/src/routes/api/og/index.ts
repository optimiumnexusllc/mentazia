import { createFileRoute } from "@tanstack/react-router";
import { OG_FONTS } from "@workspace/og/fonts";
import { renderOgPng } from "@workspace/og/rasterize";
import { OG_HEIGHT, OG_WIDTH, renderOgImage } from "@workspace/og/render";
import { appOgImageResponse } from "@/server/app-og-image";

export const Route = createFileRoute("/api/og/")({
	server: {
		handlers: {
			GET: ({ request }) =>
				appOgImageResponse(new URL(request.url), (options) =>
					renderOgPng(renderOgImage(options), { width: OG_WIDTH, height: OG_HEIGHT, fonts: OG_FONTS }),
				),
		},
	},
});
