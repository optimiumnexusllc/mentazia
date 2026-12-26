/** Words for the Edge IA page. */

import { tl } from "@workspace/i18n";
import { catalogEntry } from "@workspace/lib/ai-bots/catalog";
import type { EdgePlatform } from "@workspace/lib/db/schema-edge";

export const GOOGLE_CLOAKING_URL = "https://developers.google.com/search/docs/essentials/spam-policies#cloaking";
export const GOOGLE_DYNAMIC_RENDERING_URL =
	"https://developers.google.com/search/docs/crawling-indexing/javascript/dynamic-rendering";

const PLATFORM_LABELS: Readonly<Record<EdgePlatform, string>> = {
	cloudflare: "Cloudflare Workers",
	vercel: "Vercel / Next.js",
	netlify: "Netlify Edge Functions",
	fastly: "Fastly Compute",
	nginx: "nginx",
	caddy: "Caddy",
	apache: "Apache",
};

export function platformLabel(platform: EdgePlatform): string {
	return PLATFORM_LABELS[platform];
}

const PLATFORM_HELP: Readonly<Record<EdgePlatform, () => string>> = {
	cloudflare: () =>
		tl(
			"Un seul Worker fait tout : version IA, données structurées, FAQ, titres, llms.txt, robots.txt, redirections et collecte des passages de robots. Convient à tout site derrière Cloudflare (Shopify, Wix, Webflow compris si le domaine passe par Cloudflare).",
			"One Worker does it all: AI version, structured data, FAQ, titles, llms.txt, robots.txt, redirects and crawler collection. Works for any site behind Cloudflare (Shopify, Wix, Webflow included when the domain goes through Cloudflare).",
		),
	vercel: () =>
		tl(
			"Le proxy Next.js sert la version IA, llms.txt, robots.txt et les redirections ; un petit composant ajoute le JSON-LD. Les titres, descriptions et FAQ restent à faire dans votre code.",
			"The Next.js proxy serves the AI version, llms.txt, robots.txt and redirects; a small component adds the JSON-LD. Titles, descriptions and FAQs stay in your code.",
		),
	netlify: () =>
		tl(
			"Une Edge Function fait tout, comme le Worker Cloudflare, et se désactive d’elle-même en cas d’erreur.",
			"One Edge Function does it all, like the Cloudflare Worker, and steps aside by itself if it ever fails.",
		),
	fastly: () =>
		tl(
			"Un programme Compute (JavaScript) fait tout, avec deux backends et un secret à déclarer dans le service.",
			"A Compute program (JavaScript) does it all, with two backends and a secret to declare in the service.",
		),
	nginx: () =>
		tl(
			"nginx envoie les robots IA vers la version IA (300 ms au plus, sinon la page normale) et sert /<page>.md et llms.txt. Pas d’injection dans le HTML.",
			"nginx sends AI crawlers to the AI version (300 ms at most, otherwise the normal page) and serves /<page>.md and llms.txt. No injection into the HTML.",
		),
	caddy: () =>
		tl(
			"Un script copie toutes les 15 minutes la version IA à côté du site ; Caddy la sert aux robots IA sans jamais attendre Mentazia.",
			"A script copies the AI version next to the site every 15 minutes; Caddy serves it to AI crawlers without ever waiting for Mentazia.",
		),
	apache: () =>
		tl(
			"Un script copie toutes les 15 minutes la version IA à côté du site ; quelques règles .htaccess la servent aux robots IA sans jamais attendre Mentazia.",
			"A script copies the AI version next to the site every 15 minutes; a few .htaccess rules serve it to AI crawlers without ever waiting for Mentazia.",
		),
};

export function platformHelp(platform: EdgePlatform): string {
	return PLATFORM_HELP[platform]();
}

const STATE_LABELS: Readonly<Record<string, () => string>> = {
	"not-set-up": () => tl("Pas encore configuré", "Not set up yet"),
	waiting: () =>
		tl(
			"Configuré, en attente de l’intercepteur (aucun signal ni test réussi depuis 7 jours)",
			"Set up, waiting for the interceptor (no signal or passing test in 7 days)",
		),
	installed: () => tl("Installé et actif", "Installed and active"),
	paused: () => tl("En pause : l’intercepteur laisse tout passer", "Paused: the interceptor lets everything through"),
	"plan-required": () => tl("Disponible avec une offre payante", "Available with a paid plan"),
};

export function edgeStateLabel(state: string): string {
	return STATE_LABELS[state]?.() ?? state;
}

const PAGE_STATUS: Readonly<Record<string, () => string>> = {
	live: () => tl("Servie aux IA", "Served to AI"),
	"live-update": () => tl("Servie, mise à jour à valider", "Served, update to review"),
	review: () => tl("À valider", "To review"),
	new: () => tl("Pas encore lue", "Not read yet"),
	error: () => tl("Erreur de lecture", "Read error"),
	removed: () => tl("Retirée", "Removed"),
};

export function pageStatusLabel(status: string): string {
	return PAGE_STATUS[status]?.() ?? status;
}

const READ_ERRORS: Readonly<Record<string, () => string>> = {
	unreachable: () => tl("page injoignable", "page unreachable"),
	"not-html": () => tl("pas une page HTML", "not an HTML page"),
	"too-little-text": () => tl("trop peu de texte sans JavaScript", "too little text without JavaScript"),
	"too-complex": () => tl("page trop lourde ou trop imbriquée", "page too large or too deeply nested"),
	"off-domain": () => tl("hors du domaine vérifié", "off the verified domain"),
};

export function readErrorLabel(code: string | null): string | null {
	return code ? (READ_ERRORS[code]?.() ?? code) : null;
}

export function botName(botId: string): string {
	if (botId === "other") return tl("Autre (a demandé du Markdown)", "Other (asked for Markdown)");
	const entry = catalogEntry(botId);
	return entry ? `${entry.name} (${entry.owner})` : botId;
}
