/** Messages for the codes the search-engine sync stores, and number formats. */

import { getLocale, tl } from "@workspace/i18n";

export function lang(): "fr" | "en" {
	return getLocale() === "en" ? "en" : "fr";
}

export function formatNumber(value: number): string {
	return value.toLocaleString(lang() === "en" ? "en-GB" : "fr-FR");
}

export function formatPercent(ratio: number): string {
	return `${(ratio * 100).toLocaleString(lang() === "en" ? "en-GB" : "fr-FR", { maximumFractionDigits: 1 })} %`;
}

export function formatWhen(iso: string | null): string {
	if (!iso) return "—";
	return new Date(iso).toLocaleString(lang() === "en" ? "en-GB" : "fr-FR", {
		day: "numeric",
		month: "short",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

export function indexNowMessage(code: string | null, count = 0): string {
	const messages: Record<string, () => string> = {
		accepted: () => tl(`${count} page(s) envoyée(s) et acceptée(s).`, `${count} page(s) sent and accepted.`),
		pending: () =>
			tl(
				`${count} page(s) envoyée(s). Bing vérifie votre clé, c’est normal la première fois.`,
				`${count} page(s) sent. Bing is checking your key, which is normal the first time.`,
			),
		"nothing-new": () =>
			tl("Aucune page modifiée depuis le dernier envoi.", "No page changed since the last submission."),
		"key-file": () =>
			tl(
				"Le fichier de clé est introuvable sur votre site. Mettez-le en ligne à l’adresse indiquée, puis réessayez.",
				"The key file cannot be found on your site. Put it online at the address shown, then try again.",
			),
		"no-sitemap": () =>
			tl(
				"Aucun sitemap trouvé : IndexNow a besoin de la liste de vos pages (sitemap.xml).",
				"No sitemap found: IndexNow needs the list of your pages (sitemap.xml).",
			),
		"key-rejected": () =>
			tl("Bing a refusé la clé : vérifiez le contenu du fichier.", "Bing refused the key: check the file’s content."),
		"wrong-host": () =>
			tl("Des adresses du sitemap ne sont pas sur votre domaine.", "Some sitemap addresses are not on your domain."),
		"rate-limited": () => tl("Trop d’envois : Bing demande d’attendre.", "Too many submissions: Bing asks to wait."),
		invalid: () => tl("Envoi refusé : format invalide.", "Submission refused: invalid format."),
		"no-key": () => tl("Activez IndexNow pour obtenir votre clé.", "Turn on IndexNow to get your key."),
		error: () => tl("Bing n’a pas répondu. Réessayez plus tard.", "Bing did not answer. Try again later."),
	};
	return code ? (messages[code]?.() ?? code) : "";
}

export function googleMessage(code: string | null): string {
	const messages: Record<string, () => string> = {
		"no-access": () =>
			tl(
				"Mentazia n’a pas accès à cette propriété. Ajoutez l’adresse ci-dessus comme utilisateur dans Search Console, puis réessayez.",
				"Mentazia cannot read this property. Add the address above as a user in Search Console, then try again.",
			),
		quota: () =>
			tl(
				"Quota Google atteint pour aujourd’hui. Nouvel essai cette nuit.",
				"Google quota reached for today. Next try tonight.",
			),
		token: () =>
			tl(
				"La clé du compte de service est refusée par Google (configuration du serveur).",
				"Google refuses the service account key (server configuration).",
			),
		"not-configured": () =>
			tl("Search Console n’est pas configuré sur ce serveur.", "Search Console is not set up on this server."),
		api: () =>
			tl(
				"Google a répondu par une erreur. Nouvel essai cette nuit.",
				"Google answered with an error. Next try tonight.",
			),
		network: () =>
			tl("Google n’a pas pu être joint. Nouvel essai cette nuit.", "Google could not be reached. Next try tonight."),
	};
	return code ? (messages[code]?.() ?? code) : "";
}

export function bingMessage(code: string | null): string {
	const messages: Record<string, () => string> = {
		"no-access": () => tl("Bing refuse cette clé API.", "Bing refuses this API key."),
		"no-site": () =>
			tl(
				"Votre site n’est pas vérifié dans ce compte Bing Webmaster Tools. Ajoutez-le et vérifiez-le (l’import depuis Search Console prend une minute).",
				"Your site is not verified in this Bing Webmaster Tools account. Add and verify it (importing from Search Console takes a minute).",
			),
		"key-unreadable": () => tl("Saisissez à nouveau votre clé API Bing.", "Enter your Bing API key again."),
		api: () =>
			tl("Bing a répondu par une erreur. Nouvel essai cette nuit.", "Bing answered with an error. Next try tonight."),
		network: () =>
			tl("Bing n’a pas pu être joint. Nouvel essai cette nuit.", "Bing could not be reached. Next try tonight."),
	};
	return code ? (messages[code]?.() ?? code) : "";
}

/** Google's index verdict in plain words. */
export function verdictLabel(verdict: string): { text: string; tone: string } {
	if (verdict === "PASS") return { text: tl("Indexée", "Indexed"), tone: "bg-emerald-100 text-emerald-900" };
	if (verdict === "FAIL") return { text: tl("Non indexée", "Not indexed"), tone: "bg-rose-100 text-rose-900" };
	if (verdict === "NEUTRAL") return { text: tl("Exclue", "Excluded"), tone: "bg-amber-100 text-amber-900" };
	return { text: tl("Inconnue de Google", "Unknown to Google"), tone: "bg-slate-100 text-slate-700" };
}
