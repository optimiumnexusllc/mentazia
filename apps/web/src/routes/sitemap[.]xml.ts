import { createFileRoute } from "@tanstack/react-router";
import { hostsFromEnv } from "@/lib/site-routing";
import { appSitemap, siteSitemap } from "@/marketing/feeds";
import { APP_URL } from "@/marketing/paths";

export const Route = createFileRoute("/sitemap.xml")({
	server: {
		handlers: {
			GET: ({ request }) => {
				const hosts = hostsFromEnv();
				const onApp = hosts !== null && new URL(request.url).host === hosts.app.host;
				return new Response(onApp ? appSitemap(APP_URL) : siteSitemap(), {
					headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
				});
			},
		},
	},
});
