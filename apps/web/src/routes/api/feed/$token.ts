import { createFileRoute } from "@tanstack/react-router";
import { MAX_PUBLIC_TOKEN_LENGTH } from "@/lib/share-periods";
import { type FeedFormat, feedDays, readFeed } from "@/server/sharing";

const CACHE_SECONDS = 300;
const RETRY_AFTER_SECONDS = 600;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY_REQUESTS = 429;

const CONTENT_TYPES: Record<FeedFormat, string> = {
	csv: "text/csv; charset=utf-8",
	json: "application/json; charset=utf-8",
};

function splitToken(raw: string): { token: string; format: FeedFormat } {
	if (raw.endsWith(".json")) return { token: raw.slice(0, -".json".length), format: "json" };
	if (raw.endsWith(".csv")) return { token: raw.slice(0, -".csv".length), format: "csv" };
	return { token: raw, format: "csv" };
}

const PRIVATE_HEADERS = { "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff" };

/**
 * A brand's daily series for Google Sheets (IMPORTDATA) and Looker Studio: the
 * token is the only credential, so the response is never cached by a shared proxy.
 */
export const Route = createFileRoute("/api/feed/$token")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const { token, format } = splitToken(params.token.slice(0, MAX_PUBLIC_TOKEN_LENGTH));
				const result = await readFeed(token, format, feedDays(new URL(request.url).searchParams.get("days")));
				if (result.status === "rate-limited") {
					return new Response("Too many requests", {
						status: HTTP_TOO_MANY_REQUESTS,
						headers: { ...PRIVATE_HEADERS, "Retry-After": String(RETRY_AFTER_SECONDS) },
					});
				}
				if (result.status === "not-found")
					return new Response("Not found", { status: HTTP_NOT_FOUND, headers: PRIVATE_HEADERS });
				return new Response(result.body, {
					headers: {
						...PRIVATE_HEADERS,
						"Content-Type": CONTENT_TYPES[result.format],
						"Content-Disposition": `inline; filename="${result.filename}"`,
						"Cache-Control": `private, max-age=${CACHE_SECONDS}`,
					},
				});
			},
		},
	},
});
