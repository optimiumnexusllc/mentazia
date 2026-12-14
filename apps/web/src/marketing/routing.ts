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
	"/mobile-money",
	"/change-password",
	"/accept-invitation",
	"/downloads",
	"/t.js",
	"/_serverFn",
] as const;

// Slashes at the end of a path: matches the "/" of "/tarifs/", nothing in "/tarifs".
const TRAILING_SLASHES = /\/+$/;

// A percent escape, or a run of anything else: "/caf%C3%A9/X" → "/caf", "%C3", "%A9", "/X".
// https://regex101.com/?flavor=javascript&regex=%25%5B0-9a-f%5D%7B2%7D%7C%5B%5E%25%5D%2B%7C%25&flags=gi&testString=%2Fcaf%25C3%25A9%2FTARIFS%0A%2Fa%252
const ESCAPE_OR_TEXT = /%[0-9a-f]{2}|[^%]+|%/gi;

/** Lower case, except inside percent escapes, whose hex digits are case-insensitive already ("%C3" = "%c3"). */
function lowerOutsideEscapes(path: string): string {
	return path.replace(ESCAPE_OR_TEXT, (part) => (part.startsWith("%") ? part : part.toLowerCase()));
}

export function isAppPath(pathname: string): boolean {
	return APP_PATH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * The one address of a public page reached through a variant (trailing slash,
 * capitals), or null when the path is already canonical or is not a public page.
 */
export function canonicalMarketingPath(pathname: string): string | null {
	if (pathname === "/") return null;
	const normalized = lowerOutsideEscapes(pathname.replace(TRAILING_SLASHES, "")) || "/";
	if (normalized === pathname) return null;
	return isMarketingPath(normalized) ? normalized : null;
}
