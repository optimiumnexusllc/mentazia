/**
 * Answers in place of the app while maintenance mode is on. Administrators
 * still see everything, so they can check the platform before reopening it.
 * Visitors get the maintenance page (status 503); API clients get JSON.
 */

import { createHash } from "node:crypto";
import type { Locale } from "@workspace/i18n";
import { pageOfMarkdownPath } from "@workspace/lib/edge";
import {
	MAINTENANCE_SCRIPT,
	type MaintenanceSettings,
	maintenanceBlocks,
	maintenanceMessage,
	maintenancePageHtml,
	retryAfterSeconds,
} from "@workspace/lib/maintenance";
import { isMarketingPath } from "@/marketing/paths";
import { isSiteAsset } from "./site-routing";

/** The maintenance page's inline script, allowed by hash: the page carries no nonce. */
export const MAINTENANCE_SCRIPT_HASH = `'sha256-${createHash("sha256").update(MAINTENANCE_SCRIPT).digest("base64")}'`;

export interface GateInput {
	request: Request;
	settings: MaintenanceSettings;
	/** Whether the request reached the public site's own host. */
	onSite: boolean;
	locale: Locale;
	/** Checked only for requests maintenance would stop, since it reads the session. */
	isAdmin: (request: Request) => Promise<boolean>;
	contactEmail?: string;
	now?: Date;
}

function refererPath(request: Request): string | null {
	const referer = request.headers.get("referer");
	if (!referer) return null;
	try {
		const from = new URL(referer);
		return from.host === new URL(request.url).host ? from.pathname : null;
	} catch {
		return null;
	}
}

export async function maintenanceResponse(input: GateInput): Promise<Response | null> {
	const { request, settings, onSite, isAdmin, contactEmail } = input;
	const now = input.now ?? new Date();
	const url = new URL(request.url);
	// "/" is the app's entry except on the public site's own host.
	const isPublicPage = (path: string) => isMarketingPath(path) && (path !== "/" || onSite);
	// A page's Markdown (/tarifs.md), its share image and the site's own files stay up with the site.
	const isPublicPath = (path: string) =>
		isPublicPage(pageOfMarkdownPath(path) ?? path) || (isSiteAsset(path) && !path.startsWith("/_serverFn"));
	if (!maintenanceBlocks(settings, { pathname: url.pathname, refererPath: refererPath(request), isPublicPath }, now)) {
		return null;
	}
	if (await isAdmin(request).catch(() => false)) return null;

	const locale = input.locale === "en" ? "en" : "fr";
	const headers = new Headers({ "Cache-Control": "no-store" });
	const retry = retryAfterSeconds(settings, now);
	if (retry) headers.set("Retry-After", String(retry));

	const wantsJson =
		url.pathname.startsWith("/api/") ||
		url.pathname.startsWith("/_serverFn/") ||
		!(request.headers.get("accept") ?? "text/html").includes("text/html");
	if (wantsJson) {
		headers.set("Content-Type", "application/json; charset=utf-8");
		return new Response(
			JSON.stringify({
				error: "maintenance",
				message: maintenanceMessage(settings, locale),
				endsAt: settings.endsAt?.toISOString() ?? null,
			}),
			{ status: 503, headers },
		);
	}
	headers.set("Content-Type", "text/html; charset=utf-8");
	return new Response(request.method === "HEAD" ? null : maintenancePageHtml({ settings, locale, now, contactEmail }), {
		status: 503,
		headers,
	});
}
