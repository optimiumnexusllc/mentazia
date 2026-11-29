import { createFileRoute } from "@tanstack/react-router";
import { hostsFromEnv } from "@/lib/site-routing";
import { appRobots, siteRobots } from "@/marketing/feeds";
import { APP_URL, SITE_URL } from "@/marketing/paths";

export const Route = createFileRoute("/robots.txt")({
	server: {
		handlers: {
			GET: ({ request }) => {
				const hosts = hostsFromEnv();
				const onApp = hosts !== null && new URL(request.url).host === hosts.app.host;
				const body = onApp ? appRobots(SITE_URL, APP_URL) : siteRobots(SITE_URL);
				return new Response(body, {
					headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
				});
			},
		},
	},
});
