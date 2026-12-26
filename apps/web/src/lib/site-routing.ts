/**
 * One container serves two hosts: the public site (www) and the app. When
 * PUBLIC_SITE_URL names a host other than APP_URL's, each request is kept on
 * the host it belongs to, so search engines see one address per page. With no
 * PUBLIC_SITE_URL (local development, self-hosting) everything is served
 * everywhere, as before.
 */

import { isLocale, type Locale, resolveLocale } from "@workspace/i18n";
import { isMarketingPath, localeOfPath } from "@/marketing/paths";
import { canonicalMarketingPath, isAppPath } from "@/marketing/routing";

export interface Hosts {
	site: URL;
	app: URL;
}

export function hostsFromEnv(env: Record<string, string | undefined> = process.env): Hosts | null {
	if (!env.PUBLIC_SITE_URL || !env.APP_URL) return null;
	try {
		const site = new URL(env.PUBLIC_SITE_URL);
		const app = new URL(env.APP_URL);
		return site.host === app.host ? null : { site, app };
	} catch {
		return null;
	}
}

/** Files and endpoints the public site needs besides its pages. */
const SITE_ASSET_PREFIXES = ["/_serverFn", "/assets/", "/icons/", "/.well-known/", "/og/"];
const SITE_ASSET_EXACT = new Set([
	"/robots.txt",
	"/sitemap.xml",
	"/llms.txt",
	"/llms-full.txt",
	"/brand-facts.json",
	"/favicon.ico",
	"/api/health",
	"/api/manifest",
	"/api/site-icon",
]);

const MOVED_PERMANENTLY = 301;

/**
 * Feed readers, mail clients and some robots ask for /favicon.ico without reading the page's icon links.
 * Only the separate site host answers: the app's icons stay under /icons/ so a whitelabel's probe finds nothing of ours.
 */
export function siteFaviconRedirect(request: Request, hosts: Hosts | null): Response | null {
	const url = new URL(request.url);
	if (!hosts || url.host !== hosts.site.host || url.pathname !== "/favicon.ico") return null;
	return new Response(null, {
		status: MOVED_PERMANENTLY,
		headers: { Location: "/icons/favicon.ico", "Cache-Control": "public, max-age=86400" },
	});
}

/** A file or endpoint the public site needs besides its pages (share images, sitemap, llms.txt…). */
export function isSiteAsset(pathname: string): boolean {
	return SITE_ASSET_EXACT.has(pathname) || SITE_ASSET_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function servedBySite(pathname: string): boolean {
	return (
		isMarketingPath(pathname) ||
		SITE_ASSET_EXACT.has(pathname) ||
		SITE_ASSET_PREFIXES.some((prefix) => pathname.startsWith(prefix))
	);
}

/** Robots, sitemap and llms files exist on both hosts, with host-specific content. */
const BOTH = new Set(["/robots.txt", "/sitemap.xml", "/llms.txt", "/llms-full.txt"]);

export interface HostDecision {
	/** Absolute URL to redirect to, with its status. */
	redirect?: { location: string; status: 301 | 302 };
	/** Whether this request is the public site. */
	onSite: boolean;
}

export function decideHost(url: URL, hosts: Hosts | null): HostDecision {
	if (!hosts) return { onSite: false };
	const { pathname, search } = url;
	const host = url.host;
	const bareSite = hosts.site.host.replace(/^www\./, "");
	if (host === bareSite && host !== hosts.site.host) {
		return { onSite: true, redirect: { location: `${hosts.site.origin}${pathname}${search}`, status: 301 } };
	}
	if (host === hosts.site.host) {
		const canonical = canonicalMarketingPath(pathname);
		if (canonical)
			return { onSite: true, redirect: { location: `${hosts.site.origin}${canonical}${search}`, status: 301 } };
		if (servedBySite(pathname)) return { onSite: true };
		// Anything else that is not the app's is a missing page of the site: a real 404 here, not a redirect.
		if (!isAppPath(pathname)) return { onSite: true };
		// Sign-in, the app and its API live on the app host; temporary, so it can change.
		return { onSite: true, redirect: { location: `${hosts.app.origin}${pathname}${search}`, status: 302 } };
	}
	if (host === hosts.app.host && pathname !== "/" && !BOTH.has(pathname) && isMarketingPath(pathname)) {
		return { onSite: false, redirect: { location: `${hosts.site.origin}${pathname}${search}`, status: 301 } };
	}
	return { onSite: false };
}

/**
 * Marketing pages take their language from the URL (/en/…), so each language
 * is its own indexable page; server functions follow the page that called them.
 * Everything else keeps the visitor's cookie or browser language.
 */
/** The language a legal page's address asks for, if any (?lang=fr or ?lang=en; see legalPagePath). */
function legalPageLocale(url: URL): Locale | undefined {
	if (!url.pathname.startsWith("/legal/")) return undefined;
	const lang = url.searchParams.get("lang");
	return isLocale(lang) ? lang : undefined;
}

export function requestLocale(request: Request, onSite: boolean): Locale {
	const url = new URL(request.url);
	// "/" is the app's entry except on the public site's own host.
	const marketing = (path: string) => isMarketingPath(path) && (path !== "/" || onSite);
	if (marketing(url.pathname)) return localeOfPath(url.pathname);
	const legal = legalPageLocale(url);
	if (legal) return legal;
	if (url.pathname.startsWith("/_serverFn")) {
		const referer = request.headers.get("referer");
		if (referer) {
			try {
				const from = new URL(referer).pathname;
				if (from !== "/" && isMarketingPath(from)) return localeOfPath(from);
			} catch {
				// Not a URL; fall back to the cookie.
			}
		}
	}
	return resolveLocale({
		cookie: request.headers.get("cookie"),
		acceptLanguage: request.headers.get("accept-language"),
	});
}
