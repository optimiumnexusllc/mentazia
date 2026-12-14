/**
 * Content pages of the public site are complete in their server HTML: links,
 * menus and FAQs are plain anchors and <details>. Sending them the React
 * runtime and the app's route tree only delays the first paint on mobile, so
 * the server takes the scripts out. A page that needs JavaScript (a form, a
 * calculator, a currency picker) declares it with `interactive: true` in its
 * head and keeps everything.
 */

/** Written by marketingHead on pages that can be served without JavaScript; removed before sending. */
export const STATIC_META = { name: "mentazia:static", content: "1" } as const;
export const STATIC_MARKER = `<meta name="${STATIC_META.name}" content="${STATIC_META.content}"/>`;

/** The one behaviour the static pages still need: remembering the language a visitor picks. */
const LANGUAGE_COOKIE_SCRIPT =
	"<script>document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[hreflang][lang]');if(a)document.cookie='mentazia_locale='+a.lang+'; path=/; max-age=31536000; samesite=lax'})</script>";

// A module preload link: matches '<link rel="modulepreload" href="/assets/a.js"/>', not '<link rel="stylesheet" href="/a.css"/>'.
const MODULE_PRELOAD = /<link\b[^>]*\brel="modulepreload"[^>]*>/g;
// A whole script element, capturing its attributes: matches '<script type="module" src="/a.js"></script>', not '<noscript></noscript>'.
const SCRIPT = /<script\b([^>]*)>[\s\S]*?<\/script>/g;
// Structured data: matches ' type="application/ld+json"', not ' type="module"'.
const JSON_LD_TYPE = /type="application\/ld\+json"/;
// A script loaded by URL: matches ' src="/api/plausible/js/script"', not ' data-src="x"'.
const HAS_SRC = /\ssrc="/;
// An ES module script: matches ' type="module" async=""', not ' type="text/javascript"'.
const MODULE_TYPE = /type="module"/;
const OK = 200;
const STATIC_CACHE = "public, max-age=300, stale-while-revalidate=86400";

function keepsScript(attributes: string): boolean {
	// Structured data and analytics loaded by URL (Plausible) stay; the app runtime and its hydration state go.
	return JSON_LD_TYPE.test(attributes) || (HAS_SRC.test(attributes) && !MODULE_TYPE.test(attributes));
}

/** The page without the React runtime, or null when the page did not ask for it. */
export function stripHydration(html: string): string | null {
	if (!html.includes(STATIC_MARKER)) return null;
	const stripped = html
		.replace(STATIC_MARKER, "")
		.replace(MODULE_PRELOAD, "")
		.replace(SCRIPT, (tag, attributes: string) => (keepsScript(attributes) ? tag : ""));
	return stripped.replace("</body>", `${LANGUAGE_COOKIE_SCRIPT}</body>`);
}

/** Only successful HTML pages are rewritten. */
export async function serveStatic(response: Response): Promise<Response> {
	if (response.status !== OK || !response.headers.get("content-type")?.includes("text/html")) return response;
	const html = await response.text();
	const stripped = stripHydration(html);
	const headers = new Headers(response.headers);
	headers.delete("content-length");
	// The same HTML for every visitor: browsers may reuse it briefly, then revalidate in the background.
	if (stripped && !headers.has("cache-control")) headers.set("cache-control", STATIC_CACHE);
	return new Response(stripped ?? html, { status: response.status, statusText: response.statusText, headers });
}
