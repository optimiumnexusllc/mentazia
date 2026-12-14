import { createFileRoute } from "@tanstack/react-router";
import { resourcesRss } from "@/marketing/resources/feed";

export const Route = createFileRoute("/en/resources/rss.xml")({
	server: {
		handlers: {
			GET: () =>
				new Response(resourcesRss("en"), {
					headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
				}),
		},
	},
});
