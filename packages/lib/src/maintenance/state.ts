/**
 * Maintenance mode rules, with no I/O: when it is on, which requests it stops,
 * and what each audience sees. The web server and the admin page share them.
 */

export type MaintenanceScope = "app" | "all";

export interface MaintenanceSettings {
	enabled: boolean;
	scope: MaintenanceScope;
	messageFr: string;
	messageEn: string;
	startsAt: Date | null;
	endsAt: Date | null;
}

export const MAINTENANCE_OFF: MaintenanceSettings = {
	enabled: false,
	scope: "app",
	messageFr: "",
	messageEn: "",
	startsAt: null,
	endsAt: null,
};

/** Messages longer than this are cut: the page has to stay readable. */
export const MAINTENANCE_MESSAGE_MAX = 600;

/** A scheduled maintenance is announced in the app this long before it starts. */
export const ANNOUNCE_BEFORE_MS = 7 * 24 * 60 * 60 * 1000;

export const DEFAULT_MESSAGES = {
	fr: "Nous améliorons Mentazia. La plateforme revient très vite ; vos données et vos suivis sont conservés.",
	en: "We are improving Mentazia. The platform will be back shortly; your data and tracking are safe.",
} as const;

/** Whether maintenance applies right now: switched on by hand, or inside its scheduled window. */
export function isMaintenanceActive(settings: MaintenanceSettings, now: Date): boolean {
	if (settings.enabled) return true;
	if (!settings.startsAt || settings.startsAt > now) return false;
	return !settings.endsAt || now < settings.endsAt;
}

/** A scheduled maintenance that starts within the announcement window, to warn signed-in users. */
export function upcomingMaintenance(settings: MaintenanceSettings, now: Date): Date | null {
	if (isMaintenanceActive(settings, now) || !settings.startsAt) return null;
	const until = settings.startsAt.getTime() - now.getTime();
	return until > 0 && until <= ANNOUNCE_BEFORE_MS ? settings.startsAt : null;
}

export function maintenanceMessage(settings: MaintenanceSettings, locale: "fr" | "en"): string {
	const own = (locale === "fr" ? settings.messageFr : settings.messageEn).trim();
	const other = (locale === "fr" ? settings.messageEn : settings.messageFr).trim();
	return own || other || DEFAULT_MESSAGES[locale];
}

/**
 * Paths that keep working during maintenance, for everyone:
 * - sign-in, so an administrator can still get in;
 * - Stripe webhooks (under /api/auth), so no payment event is lost;
 * - static files, the health check, unsubscribe links and the badges embedded on customers' sites.
 */
const ALWAYS_OPEN = [
	/^\/api\/auth\//,
	/^\/auth\//,
	/^\/assets\//,
	/^\/icons\//,
	/^\/downloads\//,
	/^\/favicon/,
	/^\/api\/health/,
	/^\/(api\/)?unsubscribe/,
	/^\/api\/badge/,
	/^\/badge\//,
	/^\/robots\.txt$/,
	/^\/[^/]+\.(?:png|svg|ico|webmanifest|woff2?)$/,
];

export function isAlwaysOpen(pathname: string): boolean {
	return ALWAYS_OPEN.some((pattern) => pattern.test(pathname));
}

/** Server-function calls carry the page that made them in Referer. */
const SERVER_FN = /^\/_serverFn\//;

export interface MaintenanceRequest {
	pathname: string;
	/** Path of the page that sent the request (from Referer), if any. */
	refererPath: string | null;
	/** Whether a path belongs to the public site rather than the app. */
	isPublicPath: (pathname: string) => boolean;
}

/**
 * Whether maintenance stops this request (before checking if the visitor is an
 * administrator, which needs the session and so is left to the caller).
 */
export function maintenanceBlocks(settings: MaintenanceSettings, request: MaintenanceRequest, now: Date): boolean {
	if (!isMaintenanceActive(settings, now)) return false;
	const { pathname, refererPath, isPublicPath } = request;
	if (isAlwaysOpen(pathname)) return false;
	if (SERVER_FN.test(pathname)) {
		// The sign-in page needs its server functions to let an administrator in.
		if (refererPath && /^\/auth\//.test(refererPath)) return false;
		// With the public site still up, its free audit and AI check keep working.
		return !(settings.scope === "app" && refererPath && isPublicPath(refererPath));
	}
	if (settings.scope === "app" && isPublicPath(pathname)) return false;
	return true;
}

/** Seconds until the expected end, for the Retry-After header; null when unknown. */
export function retryAfterSeconds(settings: MaintenanceSettings, now: Date): number | null {
	if (!settings.endsAt || settings.endsAt <= now) return null;
	return Math.ceil((settings.endsAt.getTime() - now.getTime()) / 1000);
}
