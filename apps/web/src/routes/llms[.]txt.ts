import { createFileRoute } from "@tanstack/react-router";
import { brandSettingsFromEnv } from "@/marketing/brand/facts";
import { mentaziaLlmsTxt } from "@/marketing/brand/llms";

export const Route = createFileRoute("/llms.txt")({
	server: {
		handlers: {
			GET: () =>
				new Response(mentaziaLlmsTxt(brandSettingsFromEnv()), {
					headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
				}),
		},
	},
});
