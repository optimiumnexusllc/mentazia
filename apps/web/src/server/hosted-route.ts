import { FixedWindowLimiter } from "@workspace/lib/agency";
import { type HostedServe, serveHosted } from "@workspace/lib/apply";
import { clientAddress } from "@/server/client-address";

const MAX_TOKEN = 64;
const MAX_PATH = 120;
const WINDOW_MS = 60_000;
export const HOSTED_PER_MINUTE = 120;
const CACHE_SECONDS = 300;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY = 429;

const HEADERS = {
	"X-Content-Type-Options": "nosniff",
	"X-Robots-Tag": "noindex",
	"Access-Control-Allow-Origin": "*",
	"Cross-Origin-Resource-Policy": "cross-origin",
	// The files come from customers: opened directly, nothing in them may run on Mentazia's origin.
	"Content-Security-Policy": "default-src 'none'; sandbox",
} as const;

export interface HostedRouteDeps {
	readonly serve?: (token: string, path: string) => Promise<HostedServe | null>;
	readonly limiter?: FixedWindowLimiter;
}

const visitors = new FixedWindowLimiter(HOSTED_PER_MINUTE, WINDOW_MS);

/**
 * Files Mentazia hosts for a brand's site (llms.txt, the JSON-LD script,
 * files): read-only, found by an unguessable token, limited per visitor.
 */
export async function hostedResponse(
	request: Request,
	token: string,
	splat: string | undefined,
	deps: HostedRouteDeps = {},
): Promise<Response> {
	if (!(deps.limiter ?? visitors).take(clientAddress(request.headers))) {
		return new Response("Too many requests", { status: HTTP_TOO_MANY, headers: { ...HEADERS, "Retry-After": "60" } });
	}
	const file = await (deps.serve ?? serveHosted)(token.slice(0, MAX_TOKEN), (splat ?? "").slice(0, MAX_PATH));
	if (!file) return new Response("Not found", { status: HTTP_NOT_FOUND, headers: HEADERS });
	return new Response(file.body, {
		headers: { ...HEADERS, "Content-Type": file.contentType, "Cache-Control": `public, max-age=${CACHE_SECONDS}` },
	});
}
