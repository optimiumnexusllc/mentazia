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

/** Why a Google property (Search Console or GA4) is refused or paused. */
export function ownershipMessage(code: string | null): string | null {
	const messages: Record<string, () => string> = {
		unverified: () =>
			tl(
				"Vérifiez d’abord votre site (carte « Vérifier votre site ») : en attendant, rien n’est lu et la synchronisation est en pause. Vos données déjà relevées sont conservées.",
				"Verify your site first (“Verify Your Site” card): until then nothing is read and syncing is paused. Data already collected is kept.",
			),
		"domain-mismatch": () =>
			tl(
				"Cette propriété ne correspond pas au site vérifié de la marque. Indiquez une propriété de ce domaine (ou de l’un de ses sous-domaines).",
				"This property doesn’t match the brand’s verified site. Enter a property for that domain (or one of its subdomains).",
			),
		"linked-elsewhere": () =>
			tl(
				"Cette propriété est déjà reliée à une marque d’une autre organisation. Contactez le support si elle vous appartient.",
				"This property is already linked to a brand in another organization. Contact support if it is yours.",
			),
	};
	return code ? (messages[code]?.() ?? null) : null;
}

export function googleMessage(code: string | null): string {
	const ownership = ownershipMessage(code);
	if (ownership) return ownership;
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

/** A page's state in the coverage table, in plain words. */
export function stateLabel(state: string | null): { text: string; tone: string } {
	if (state === "indexed") return { text: tl("Indexée", "Indexed"), tone: "bg-emerald-100 text-emerald-900" };
	if (state === "not-indexed") return { text: tl("Non indexée", "Not indexed"), tone: "bg-rose-100 text-rose-900" };
	if (state === "excluded") return { text: tl("Exclue", "Excluded"), tone: "bg-amber-100 text-amber-900" };
	if (state === "unknown")
		return { text: tl("Inconnue de Google", "Unknown to Google"), tone: "bg-slate-200 text-slate-800" };
	return { text: tl("Pas encore vérifiée", "Not checked yet"), tone: "bg-muted text-muted-foreground" };
}

/** Codes from DataForSEO (positions and links). */
export function dataForSeoMessage(code: string | null): string {
	const messages: Record<string, () => string> = {
		"not-configured": () =>
			tl(
				"Le suivi de positions et l’index de liens demandent un compte DataForSEO, à configurer par l’administrateur de Mentazia.",
				"Position tracking and the link index need a DataForSEO account, set up by Mentazia’s administrator.",
			),
		credentials: () =>
			tl("DataForSEO refuse les identifiants du serveur.", "DataForSEO refuses the server’s credentials."),
		balance: () =>
			tl(
				"Le crédit DataForSEO du serveur est épuisé. Nouvel essai à la prochaine vérification.",
				"The server’s DataForSEO balance is used up. Next try at the next check.",
			),
		access: () =>
			tl(
				"Ce service DataForSEO n’est pas activé sur le compte du serveur.",
				"This DataForSEO service is not activated on the server’s account.",
			),
		invalid: () =>
			tl(
				"Ce pays ou cette langue n’est pas couvert par ce moteur.",
				"This country or language is not covered by this engine.",
			),
		"no-keywords": () => tl("Ajoutez des mots-clés à suivre.", "Add keywords to follow."),
		api: () =>
			tl(
				"DataForSEO a répondu par une erreur. Réessayez plus tard.",
				"DataForSEO answered with an error. Try again later.",
			),
		network: () => tl("DataForSEO n’a pas pu être joint.", "DataForSEO could not be reached."),
	};
	return code ? (messages[code]?.() ?? code) : "";
}
