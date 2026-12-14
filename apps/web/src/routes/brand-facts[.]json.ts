import { createFileRoute } from "@tanstack/react-router";
import { brandFactsJson, brandSettingsFromEnv } from "@/marketing/brand/facts";

export const Route = createFileRoute("/brand-facts.json")({
	server: {
		handlers: {
			GET: () =>
				new Response(JSON.stringify(brandFactsJson(brandSettingsFromEnv()), null, 2), {
					headers: {
						"Content-Type": "application/ld+json; charset=utf-8",
						"Cache-Control": "public, max-age=3600",
						"Access-Control-Allow-Origin": "*",
					},
				}),
		},
	},
});
