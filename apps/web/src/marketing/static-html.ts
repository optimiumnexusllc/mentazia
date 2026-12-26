/**
 * Content pages of the public site are complete in their server HTML: links,
 * menus, FAQs and forms are plain anchors, <details> and forms that post to
 * the server. Sending them the React runtime and the app's route tree only
 * delays the first paint on mobile, so the server takes the scripts out and
 * adds the site's own small script (site-script.js). A page that needs React
 * declares it with `interactive: true` in its head and keeps everything.
 *
 * Only the public site's own pages pass through here: the app and unknown
 * addresses keep their streamed response untouched.
 */

import { createHash } from "node:crypto";
import { normalizePath } from "@workspace/lib/edge";
import { withMarkdownAlternate } from "./brand/markdown";
import { PRIVATE_MARKER, STATIC_MARKER } from "./delivery-meta";
import { isKnownSitePage } from "./site-pages";
import SITE_SCRIPT from "./site-script.js?raw";

export { PRIVATE_MARKER, PRIVATE_META, STATIC_MARKER, STATIC_META } from "./delivery-meta";

const SITE_SCRIPT_TAG = `<script>${SITE_SCRIPT}</script>`;
/** The site script's CSP hash: the only inline script a page sent without React runs. */
export const SITE_SCRIPT_HASH = `'sha256-${createHash("sha256").update(SITE_SCRIPT).digest("base64")}'`;

// A module preload link: matches '<link rel="modulepreload" href="/assets/a.js"/>', not '<link rel="stylesheet" href="/a.css"/>'.
// https://regex101.com/?flavor=javascript&regex=%3Clink%5Cb%5B%5E%3E%5D%2A%5Cbrel%3D%22modulepreload%22%5B%5E%3E%5D%2A%3E&flags=g&testString=%3Clink%20rel%3D%22modulepreload%22%20href%3D%22%2Fassets%2Fa.js%22%2F%3E%0A%3Clink%20rel%3D%22stylesheet%22%20href%3D%22%2Fa.css%22%2F%3E
const MODULE_PRELOAD = /<link\b[^>]*\brel="modulepreload"[^>]*>/g;
// A whole script element, capturing its attributes: matches '<script type="module" src="/a.js"></script>', not '<noscript></noscript>'.
// https://regex101.com/?flavor=javascript&regex=%3Cscript%5Cb%28%5B%5E%3E%5D%2A%29%3E%5B%5Cs%5CS%5D%2A%3F%3C%5C%2Fscript%3E&flags=g&testString=%3Cscript%20type%3D%22module%22%20src%3D%22%2Fa.js%22%3E%3C%2Fscript%3E%0A%3Cnoscript%3E%3C%2Fnoscript%3E
const SCRIPT = /<script\b([^>]*)>[\s\S]*?<\/script>/g;
// Structured data: matches ' type="application/ld+json"', not ' type="module"'.
// https://regex101.com/?flavor=javascript&regex=type%3D%22application%5C%2Fld%5C%2Bjson%22&flags=&testString=%20type%3D%22application%2Fld%2Bjson%22%0A%20type%3D%22module%22
const JSON_LD_TYPE = /type="application\/ld\+json"/;
// A script loaded by URL: matches ' src="/api/plausible/js/script"', not ' data-src="x"'.
// https://regex101.com/?flavor=javascript&regex=%5Cssrc%3D%22&flags=&testString=%20src%3D%22%2Fapi%2Fplausible%2Fjs%2Fscript%22%0A%20data-src%3D%22x%22
const HAS_SRC = /\ssrc="/;
// An ES module script: matches ' type="module" async=""', not ' type="text/javascript"'.
// https://regex101.com/?flavor=javascript&regex=type%3D%22module%22&flags=&testString=%20type%3D%22module%22%20async%3D%22%22%0A%20type%3D%22text%2Fjavascript%22
const MODULE_TYPE = /type="module"/;
// The per-request CSP nonce TanStack puts on head tags: matches ' nonce="Q2xhdWRl=="', not ' data-nonce="x"'.
// https://regex101.com/?flavor=javascript&regex=%5Csnonce%3D%22%5B%5E%22%5D%2A%22&flags=g&testString=%3Cmeta%20charSet%3D%22utf-8%22%20nonce%3D%22Q2xhdWRl%3D%3D%22%2F%3E%0A%3Cmeta%20data-nonce%3D%22x%22%2F%3E
const NONCE_ATTRIBUTE = /\snonce="[^"]*"/g;
// The meta tag TanStack adds to hand the nonce to client code: matches '<meta property="csp-nonce" content="Q2xh"/>', not '<meta property="og:title" content="x"/>'.
// https://regex101.com/?flavor=javascript&regex=%3Cmeta%5Cb%5B%5E%3E%5D%2A%5Cbproperty%3D%22csp-nonce%22%5B%5E%3E%5D%2A%3E&flags=g&testString=%3Cmeta%20property%3D%22csp-nonce%22%20content%3D%22Q2xh%22%2F%3E%0A%3Cmeta%20property%3D%22og%3Atitle%22%20content%3D%22x%22%2F%3E
const NONCE_META = /<meta\b[^>]*\bproperty="csp-nonce"[^>]*>/g;
const OK = 200;
// Short: after a deploy, a page kept longer could name stylesheets the new build no longer has.
const STATIC_CACHE = "public, max-age=300, stale-while-revalidate=600";
const NOT_SHARED = "private, no-store";

function keepsScript(attributes: string): boolean {
	// Structured data and analytics loaded by URL (Plausible) stay; the app runtime and its hydration state go.
	return JSON_LD_TYPE.test(attributes) || (HAS_SRC.test(attributes) && !MODULE_TYPE.test(attributes));
}

/** The page without the React runtime, or null when the page did not ask for it. */
export function stripHydration(html: string): string | null {
	if (!STATIC_MARKER.test(html)) return null;
	return (
		html
			.replace(STATIC_MARKER, "")
			.replace(MODULE_PRELOAD, "")
			.replace(SCRIPT, (tag, attributes: string) => (keepsScript(attributes) ? tag : ""))
			// The static page runs under the hash policy and is cached for every visitor: a nonce would make each copy unique.
			.replace(NONCE_META, "")
			.replace(NONCE_ATTRIBUTE, "")
	);
}

/** The site's own script, once, before </body>. */
export function withSiteScript(html: string): string {
	if (html.includes(SITE_SCRIPT_TAG)) return html;
	const at = html.lastIndexOf("</body>");
	return at === -1 ? `${html}${SITE_SCRIPT_TAG}` : `${html.slice(0, at)}${SITE_SCRIPT_TAG}${html.slice(at)}`;
}

export interface StaticPagesEnv {
	dev: boolean;
	deploymentMode: string;
	posthogKey?: string;
	telemetryDisabled?: boolean;
	clarityProjectId?: string;
	crispWebsiteId?: string;
	/** Google Ads or Meta Pixel IDs are set (ad-tags.ts); demo mode counts every page view with them. */
	adTagsConfigured: boolean;
}

/**
 * Analytics, ads and the consent banner start from the React root, so while one is configured every page keeps it.
 * Crisp only matters in the demo, whose own launcher shows on every page; elsewhere it waits for the app's support button.
 */
export function staticPagesEnabled(env: StaticPagesEnv): boolean {
	const demo = env.deploymentMode === "demo";
	return (
		!env.dev &&
		!(env.posthogKey && !env.telemetryDisabled) &&
		!env.clarityProjectId &&
		!(demo && env.crispWebsiteId) &&
		!(demo && env.adTagsConfigured)
	);
}

/**
 * The policy for pages sent without React: inline scripts are refused but for the site script, by its hash.
 * Structured data (JSON-LD) is not run, so it needs no permission; analytics come by URL.
 */
export function staticPagePolicy(policy: string): string {
	return policy
		.split("; ")
		.map((directive) =>
			directive.startsWith("script-src ") ? directive.replace(" 'unsafe-inline'", ` ${SITE_SCRIPT_HASH}`) : directive,
		)
		.join("; ");
}

export interface PublicPageOptions {
	/** The request reached the public site (its own host, or a single-host install). */
	servesSite: boolean;
	/** Content pages are sent without the React runtime (see staticPagesEnabled). */
	staticPages: boolean;
	/** The Content-Security-Policy of a page sent without React (staticPagePolicy). */
	staticPolicy?: string;
}

function isPage(request: Request, response: Response): boolean {
	if (!response.headers.get("content-type")?.includes("text/html")) return false;
	// A form's answer drawn at once (server/public-tools.ts), whatever its status.
	if (request.method === "POST") return true;
	return (request.method === "GET" || request.method === "HEAD") && response.status === OK;
}

/** A page of the public site as sent: maybe without React, with the site script, its Markdown link and cache rules. */
export async function servePublicPage(
	request: Request,
	response: Response,
	{ servesSite, staticPages, staticPolicy }: PublicPageOptions,
): Promise<Response> {
	if (!servesSite || !isPage(request, response)) return response;
	if (!isKnownSitePage(normalizePath(new URL(request.url).pathname))) return response;
	const html = await response.text();
	const personal = PRIVATE_MARKER.test(html);
	const stripped = staticPages ? stripHydration(html) : null;
	const headers = new Headers(response.headers);
	headers.delete("content-length");
	if (personal || headers.has("set-cookie")) headers.set("cache-control", NOT_SHARED);
	// The same HTML for every visitor: browsers may reuse it briefly, then revalidate in the background.
	else if (stripped && !headers.has("cache-control")) headers.set("cache-control", STATIC_CACHE);
	if (stripped && staticPolicy) headers.set("content-security-policy", staticPolicy);
	// A page React will hydrate keeps its head as rendered, markers included, so hydration finds what it expects.
	const body = withSiteScript(stripped ? stripped.replace(PRIVATE_MARKER, "") : html);
	const page = new Response(request.method === "HEAD" ? null : body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
	return withMarkdownAlternate(request, page);
}
