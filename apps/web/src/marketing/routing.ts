import { isMarketingPath } from "./paths";

/** First segments of the app's own pages and endpoints; on the public site's host they are sent to the app. */
export const APP_PATH_PREFIXES = [
	"/app",
	"/admin",
	"/auth",
	"/api",
	"/reports",
	"/legal",
	"/badge",
	"/partage",
	"/pitch",
	"/unsubscribe",
	"/choose-plan",
	"/change-password",
	"/accept-invitation",
	"/downloads",
	"/t.js",
	"/_serverFn",
] as const;

// Slashes at the end of a path: matches the "/" of "/tarifs/", nothing in "/tarifs".
const TRAILING_SLASHES = /\/+$/;

export function isAppPath(pathname: string): boolean {
	return APP_PATH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * The one address of a public page reached through a variant (trailing slash,
 * capitals), or null when the path is already canonical or is not a public page.
 */
export function canonicalMarketingPath(pathname: string): string | null {
	if (pathname === "/") return null;
	const normalized = pathname.replace(TRAILING_SLASHES, "").toLowerCase() || "/";
	if (normalized === pathname) return null;
	return isMarketingPath(normalized) ? normalized : null;
}
