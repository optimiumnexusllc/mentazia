import { createFileRoute } from "@tanstack/react-router";
import { serveFeedFile } from "@/server/agentic";

/**
 * A brand's product feed for AI shopping surfaces: `products.json`, `.jsonl` and `.tsv` in the
 * OpenAI schema, `products.xml` for Google Merchant Center. The token is the only key.
 */
export const Route = createFileRoute("/api/feeds/$token/$file")({
	server: {
		handlers: {
			GET: ({ params }) => serveFeedFile(params.token, params.file),
		},
	},
});
