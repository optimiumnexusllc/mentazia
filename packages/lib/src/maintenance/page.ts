/**
 * The page visitors see during maintenance: a self-contained HTML document
 * (inline styles, one small script for the local time) answered with status 503, so search engines
 * keep the pages indexed and come back later.
 */

import { type MaintenanceSettings, maintenanceMessage, retryAfterSeconds } from "./state";

const TEXT = {
	fr: {
		title: "Maintenance en cours",
		heading: "Nous revenons très vite",
		back: "Retour prévu",
		soon: "Retour prévu dans quelques instants.",
		retry: "Réessayer",
		contact: "Une question ?",
		admin: "Administrateur ? Se connecter",
	},
	en: {
		title: "Maintenance in progress",
		heading: "We’ll be right back",
		back: "Expected back",
		soon: "Back in a few moments.",
		retry: "Try again",
		contact: "A question?",
		admin: "Administrator? Sign in",
	},
} as const;

/**
 * The page's only script: shows the expected end in the visitor's own time zone. Its CSP hash is
 * allowed by the app's policy (apps/web/src/server.ts), so it runs under the nonce-based policy too.
 */
export const MAINTENANCE_SCRIPT = `
document.querySelectorAll("time[data-local]").forEach(function (el) {
	try {
		var text = new Intl.DateTimeFormat(document.documentElement.lang === "en" ? "en-GB" : "fr-FR", {
			weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZoneName: "shortOffset"
		}).format(new Date(el.getAttribute("datetime")));
		el.textContent = text.replace("GMT", "UTC").replace(/UTC[+\\u2212-]0(?![0-9:])/, "UTC");
	} catch (e) {}
});
`;

export function escapeHtml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

/** "mercredi 2 décembre à 18:00 UTC" in the visitor's language, in the given time zone. */
export function formatEnd(date: Date, locale: "fr" | "en", timeZone = "UTC"): string {
	const formatted = new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", {
		weekday: "long",
		day: "numeric",
		month: "long",
		hour: "2-digit",
		minute: "2-digit",
		timeZone,
		timeZoneName: "shortOffset",
	}).format(date);
	return formatted.replace("GMT", "UTC").replace(/UTC[+−-]0(?!\d|:)/, "UTC");
}

export interface MaintenancePageOptions {
	settings: MaintenanceSettings;
	locale: "fr" | "en";
	now: Date;
	contactEmail?: string;
	iconUrl?: string;
	brandName?: string;
	/** Reload on its own until the platform is back (off for previews). */
	autoReload?: boolean;
}

export function maintenancePageHtml(options: MaintenancePageOptions): string {
	const {
		settings,
		locale,
		now,
		contactEmail,
		iconUrl = "/icons/mentazia-icon.svg",
		brandName = "Mentazia",
		autoReload = true,
	} = options;
	const t = TEXT[locale];
	const message = escapeHtml(maintenanceMessage(settings, locale)).replaceAll("\n", "<br>");
	const end = settings.endsAt && settings.endsAt > now ? settings.endsAt : null;
	// Written in UTC, then shown in the visitor's own time zone by the small script below.
	const when = end
		? `${t.back} : <time datetime="${end.toISOString()}" data-local>${escapeHtml(formatEnd(end, locale))}</time>`
		: t.soon;
	const contact = contactEmail
		? `<p class="small">${t.contact} <a href="mailto:${escapeHtml(contactEmail)}">${escapeHtml(contactEmail)}</a></p>`
		: "";
	const refresh = retryAfterSeconds(settings, now);
	// Reload on its own at the expected end (at most every 10 minutes, at least every minute).
	const reload = Math.min(600, Math.max(60, refresh ?? 120));
	return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
${autoReload ? `<meta http-equiv="refresh" content="${reload}">` : ""}
<title>${t.title} · ${escapeHtml(brandName)}</title>
<link rel="icon" href="${escapeHtml(iconUrl)}">
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;
font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1e1b4b;
background:radial-gradient(ellipse at top,#eef2ff,#ffffff 60%)}
main{max-width:560px;width:100%;text-align:center}
.brand{display:inline-flex;align-items:center;gap:10px;font-size:26px;font-weight:800;letter-spacing:-.02em}
.brand img{width:34px;height:34px}
.card{margin-top:28px;background:#fff;border:1px solid #e0e7ff;border-radius:18px;padding:32px 28px;
box-shadow:0 10px 30px -12px rgba(67,56,202,.25)}
.badge{display:inline-flex;align-items:center;gap:8px;font-size:13px;font-weight:600;color:#4338ca;
background:#eef2ff;border-radius:999px;padding:6px 12px}
.dot{width:8px;height:8px;border-radius:50%;background:#f59e0b;animation:p 1.6s ease-in-out infinite}
@keyframes p{50%{opacity:.35}}
h1{font-size:28px;line-height:1.2;margin:18px 0 12px}
.msg{font-size:17px;line-height:1.6;color:#374151;margin:0}
.when{margin:20px 0 0;font-size:15px;font-weight:600;color:#4338ca}
.btn{display:inline-block;margin-top:24px;background:#4338ca;color:#fff;text-decoration:none;font-weight:600;
padding:11px 22px;border-radius:10px}
.small{font-size:13px;color:#6b7280;margin:18px 0 0}
.small a{color:#4338ca}
.admin{display:inline-block;margin-top:26px;font-size:12px;color:#9ca3af}
@media (prefers-reduced-motion:reduce){.dot{animation:none}}
</style>
</head>
<body>
<main>
<div class="brand"><img src="${escapeHtml(iconUrl)}" alt="">${escapeHtml(brandName)}</div>
<div class="card">
<span class="badge"><span class="dot"></span>${t.title}</span>
<h1>${t.heading}</h1>
<p class="msg">${message}</p>
<p class="when">${when}</p>
<a class="btn" href="">${t.retry}</a>
${contact}
</div>
<a class="admin" href="/auth/login">${t.admin}</a>
</main>
<script>${MAINTENANCE_SCRIPT}</script>
</body>
</html>`;
}
