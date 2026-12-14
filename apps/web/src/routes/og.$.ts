import { readFileSync } from "node:fs";
import { createFileRoute } from "@tanstack/react-router";
import { OG_FONTS } from "@workspace/og/fonts";
import { renderOgPng } from "@workspace/og/rasterize";
import { OG_HEIGHT, OG_WIDTH } from "@workspace/og/render";
import { cardPath, ogCard } from "@/marketing/og-card";

const ICON_FILE = new URL("../../public/icons/mentazia-icon-192.png", import.meta.url);
const NOT_FOUND = 404;

let icon: string | undefined;
function iconDataUri(): string | undefined {
	if (icon !== undefined) return icon;
	try {
		icon = `data:image/png;base64,${readFileSync(ICON_FILE).toString("base64")}`;
	} catch {
		icon = "";
	}
	return icon || undefined;
}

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
