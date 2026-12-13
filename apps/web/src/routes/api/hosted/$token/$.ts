import { createFileRoute } from "@tanstack/react-router";
import { serveHosted } from "@workspace/lib/apply";
import { clientAddress } from "@/server/client-address";

const MAX_TOKEN = 64;
const MAX_PATH = 120;
const WINDOW_MS = 60_000;
const PER_MINUTE = 120;
const CACHE_SECONDS = 300;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY = 429;
const hits = new Map<string, number[]>();

const HEADERS = {
	"X-Content-Type-Options": "nosniff",
	"X-Robots-Tag": "noindex",
	"Access-Control-Allow-Origin": "*",
	"Cross-Origin-Resource-Policy": "cross-origin",
	// The files come from customers: opened directly, nothing in them may run on Mentazia's origin.
	"Content-Security-Policy": "default-src 'none'; sandbox",
} as const;

function allowed(key: string, now = Date.now()): boolean {
	const recent = (hits.get(key) ?? []).filter((at) => now - at < WINDOW_MS);
	if (recent.length >= PER_MINUTE) return false;
	hits.set(key, [...recent, now]);
	return true;
}

/**
 * Files Mentazia hosts for a brand's site (llms.txt, the JSON-LD script,
 * files): read-only, found by an unguessable token, limited per visitor.
 */
export const Route = createFileRoute("/api/hosted/$token/$")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				if (!allowed(clientAddress(request.headers))) {
					return new Response("Too many requests", {
						status: HTTP_TOO_MANY,
						headers: { ...HEADERS, "Retry-After": "60" },
					});
				}
				const token = params.token.slice(0, MAX_TOKEN);
				const path = (params._splat ?? "").slice(0, MAX_PATH);
				const file = await serveHosted(token, path);
				if (!file) return new Response("Not found", { status: HTTP_NOT_FOUND, headers: HEADERS });
				return new Response(file.body, {
					headers: {
						...HEADERS,
						"Content-Type": file.contentType,
						"Cache-Control": `public, max-age=${CACHE_SECONDS}`,
					},
				});
			},
		},
	},
});
