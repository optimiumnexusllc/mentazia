import "../instrument.server.mjs";
import * as Sentry from "@sentry/tanstackstart-react";
import handler, { createServerEntry } from "@tanstack/react-start/server-entry";
import { BRAND } from "@workspace/config/brand";
import { CRISP_WEBSITE_ID } from "@workspace/config/constants";
import { getDeploymentModeFromEnv } from "@workspace/config/env";
import { runWithLocale } from "@workspace/i18n/server";
import { cachedMaintenance } from "@workspace/lib/maintenance/store";
import { startCredentialRefresh } from "@workspace/lib/secrets";
import { AD_TAG_CSP, AD_TAGS_CONFIGURED } from "@workspace/ui/lib/ad-tags";
import { auth } from "./lib/auth/server";
import { maintenanceResponse } from "./lib/maintenance-gate";
import { decideHost, hostsFromEnv, requestLocale } from "./lib/site-routing";
import { markdownLocation, markdownRequestOf, markdownResponse, routingUrl } from "./marketing/brand/markdown";
import { isOgPath, ogImageResponse, ogPageOf } from "./marketing/og-image";
import { localeOfPath } from "./marketing/paths";
import { servePublicPage, staticPagePolicy, staticPagesEnabled } from "./marketing/static-html";

const HOSTS = hostsFromEnv();

const STATIC_MARKETING_PAGES = staticPagesEnabled({
	dev: import.meta.env.DEV,
	deploymentMode: getDeploymentModeFromEnv(),
	posthogKey: process.env.VITE_POSTHOG_KEY,
	telemetryDisabled: Boolean(process.env.DISABLE_TELEMETRY),
	clarityProjectId: process.env.VITE_CLARITY_PROJECT_ID,
	crispWebsiteId: process.env.VITE_CRISP_WEBSITE_ID || CRISP_WEBSITE_ID,
	adTagsConfigured: AD_TAGS_CONFIGURED,
});

// Not awaited: the app has to serve sign-in and settings whether or not the
// credential store is reachable.
void startCredentialRefresh();

// HSTS asserts HTTPS-only for the host that served the response. Whitelabel
// deployments run on customer-controlled custom domains, where `includeSubDomains`
// would wrongly assert HTTPS across subdomains we don't own — so that directive
// is scoped to our own deployments. Browsers ignore HSTS received over plain
// HTTP, so it stays inert on localhost.
const strictTransportSecurity =
	process.env.DEPLOYMENT_MODE === "whitelabel" ? "max-age=63072000" : "max-age=63072000; includeSubDomains";

const SECURITY_HEADERS: Record<string, string> = {
	"Content-Security-Policy": [
		"default-src 'self'",
		`script-src 'self' 'unsafe-inline' https://*.clarity.ms https://*.posthog.com https://*.crisp.chat https://challenges.cloudflare.com ${AD_TAG_CSP.script}`,
		`style-src 'self' 'unsafe-inline' https://*.crisp.chat ${AD_TAG_CSP.style}`,
		"img-src 'self' data: https: https://c.bing.com",
		`font-src 'self' data: https://*.crisp.chat ${AD_TAG_CSP.font}`,
		"media-src 'self' https://*.crisp.chat",
		// The chatbox runs its background work in a blob worker.
		"worker-src 'self' blob: https://*.crisp.chat",
		`frame-src 'self' https://*.crisp.chat https://challenges.cloudflare.com ${AD_TAG_CSP.frame}`,
		`connect-src 'self' https://*.posthog.com https://*.sentry.io https://*.clarity.ms https://c.bing.com https://*.crisp.chat wss://*.relay.crisp.chat wss://*.relay.rescue.crisp.chat ${AD_TAG_CSP.connect}`,
		"object-src 'none'",
		"frame-ancestors 'none'",
		"base-uri 'self'",
		"form-action 'self'",
	].join("; "),
	"Strict-Transport-Security": strictTransportSecurity,
	"X-Frame-Options": "DENY",
	"X-Content-Type-Options": "nosniff",
	"Referrer-Policy": "strict-origin-when-cross-origin",
	// same-origin-allow-popups (not same-origin) keeps OAuth/SSO popups that rely on
	// window.opener working while still isolating us from cross-origin openers.
	"Cross-Origin-Opener-Policy": "same-origin-allow-popups",
	"Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
};

const CSP = "Content-Security-Policy";
const STATIC_PAGE_POLICY = staticPagePolicy(SECURITY_HEADERS[CSP] ?? "");

/** The policy hosted-route.ts gives files served from a customer token: nothing may run. */
const SANDBOXED_POLICY = "default-src 'none'; sandbox";

function addSecurityHeaders(response: Response): Response {
	// A response that set its own, stricter policy keeps it: pages sent without React (no inline
	// script but the site's own) and sandboxed hosted files (`default-src 'none'; sandbox`).
	const own = response.headers.get(CSP);
	const keepPolicy = own === STATIC_PAGE_POLICY || own === SANDBOXED_POLICY;
	for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
		if (key === CSP && keepPolicy) continue;
		response.headers.set(key, value);
	}
	return response;
}

/** Mentazia's own IndexNow key file (/{INDEXNOW_KEY}.txt), so Bing trusts the pages the update script sends. */
function indexNowKeyFile(request: Request): Response | null {
	const key = process.env.INDEXNOW_KEY;
	if (!key || !/^[a-zA-Z0-9-]{8,128}$/.test(key) || new URL(request.url).pathname !== `/${key}.txt`) return null;
	return new Response(key, {
		headers: {
			"Content-Type": "text/plain; charset=utf-8",
			"Cache-Control": "public, max-age=3600",
			"X-Content-Type-Options": "nosniff",
		},
	});
}

const renderPage = (inner: Request) => handler.fetch(inner);

async function isAdminRequest(request: Request): Promise<boolean> {
	const session = await auth.api.getSession({ headers: request.headers });
	return session?.user.role === "admin";
}

export default createServerEntry(
	Sentry.wrapFetchWithSentry({
		// The first request a server instance handles runs before Sentry isolates requests from
		// each other, so without its own scope the user set on it would stick to every later one.
		fetch: (request: Request) =>
			Sentry.withIsolationScope(() => {
				// Before any host redirect: Bing fetches the key file on the public site's own host.
				const keyFile = indexNowKeyFile(request);
				if (keyFile) return addSecurityHeaders(keyFile);
				const markdown = markdownRequestOf(request);
				const decision = decideHost(routingUrl(request, markdown), HOSTS);
				if (decision.redirect) {
					const location = markdown?.suffix ? markdownLocation(decision.redirect.location) : decision.redirect.location;
					return addSecurityHeaders(
						new Response(null, { status: decision.redirect.status, headers: { Location: location } }),
					);
				}
				const servesSite = decision.onSite || !HOSTS;
				const pathname = new URL(request.url).pathname;
				const ogPage = servesSite && isOgPath(pathname) ? ogPageOf(pathname) : null;
				const page = markdown?.page ?? ogPage;
				const locale = page ? localeOfPath(page) : requestLocale(request, decision.onSite);
				return runWithLocale(locale, async () => {
					const paused = await maintenanceResponse({
						request,
						settings: await cachedMaintenance(),
						onSite: decision.onSite,
						locale,
						isAdmin: isAdminRequest,
						contactEmail: BRAND.supportEmail,
					});
					if (paused) return addSecurityHeaders(paused);
					if (servesSite && isOgPath(pathname)) {
						return addSecurityHeaders(await ogImageResponse(request, ogPage, renderPage));
					}
					if (markdown && servesSite) {
						const rendered = await markdownResponse(request, markdown, renderPage);
						if (rendered) return addSecurityHeaders(rendered);
					}
					const response = await handler.fetch(request);
					return addSecurityHeaders(
						await servePublicPage(request, response, {
							servesSite,
							staticPages: STATIC_MARKETING_PAGES,
							staticPolicy: STATIC_PAGE_POLICY,
						}),
					);
				});
			}),
	}),
);
