/** Words and messages of the Contenus page. */

import { tl } from "@workspace/i18n";
import { dataForSeoMessage, formatNumber } from "@/components/search-engines/labels";

export type ContentKind = "faq" | "answer" | "comparison" | "update";
export type ContentStatus = "draft" | "review" | "published";

export function kindLabel(kind: string): string {
	const labels: Record<string, () => string> = {
		faq: () => tl("FAQ", "FAQ"),
		answer: () => tl("Page de réponse", "Answer page"),
		comparison: () => tl("Comparatif", "Comparison"),
		update: () => tl("Mise à jour", "Page update"),
	};
	return labels[kind]?.() ?? kind;
}

export function statusLabel(status: string): string {
	const labels: Record<string, () => string> = {
		draft: () => tl("Brouillon", "Draft"),
		review: () => tl("À relire", "To Review"),
		published: () => tl("Publié", "Published"),
	};
	return labels[status]?.() ?? status;
}

export const STATUS_STYLES: Record<string, string> = {
	draft: "bg-slate-100 text-slate-900",
	review: "bg-amber-100 text-amber-900",
	published: "bg-emerald-100 text-emerald-900",
};

export function sourceLabel(source: string): string {
	const labels: Record<string, () => string> = {
		google: () => tl("Search Console", "Search Console"),
		bing: () => tl("Bing", "Bing"),
		fanout: () => tl("Recherches des IA", "AI searches"),
	};
	return labels[source]?.() ?? source;
}

export function volumeText(volume: number | null): string {
	return volume === null ? "—" : formatNumber(volume);
}

/** "ai-invalid" (AI data failed, Google worked) and plain DataForSEO codes. */
export function demandMessage(code: string | null): string {
	if (!code) return "";
	if (code.startsWith("ai-")) {
		return tl(
			"Les volumes IA ne sont pas disponibles pour ce marché : seuls les volumes Google sont affichés.",
			"AI volumes are not available for this market: only Google volumes are shown.",
		);
	}
	if (code.startsWith("google-")) {
		return tl(
			"Les volumes Google n’ont pas pu être lus : seuls les volumes IA sont affichés.",
			"Google volumes could not be read: only AI volumes are shown.",
		);
	}
	if (code === "not-configured") {
		return tl(
			"Les volumes de demande demandent un compte DataForSEO, à configurer par l’administrateur de Mentazia (DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD).",
			"Demand volumes need a DataForSEO account, set up by Mentazia’s administrator (DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD).",
		);
	}
	return dataForSeoMessage(code);
}

export function wordpressMessage(code: string | null): string {
	const messages: Record<string, () => string> = {
		ok: () => tl("Connexion vérifiée.", "Connection checked."),
		"unsafe-url": () => tl("Adresse du site invalide.", "Invalid site address."),
		"https-required": () =>
			tl(
				"Le site doit être en HTTPS : WordPress n’accepte les mots de passe d’application qu’en HTTPS.",
				"The site must use HTTPS: WordPress only accepts application passwords over HTTPS.",
			),
		credentials: () =>
			tl(
				"Identifiant ou mot de passe d’application refusé par WordPress.",
				"WordPress refused the username or application password.",
			),
		forbidden: () =>
			tl(
				"Ce compte WordPress n’a pas le droit de créer des articles ou des pages.",
				"This WordPress account is not allowed to create posts or pages.",
			),
		"no-rest": () =>
			tl(
				"L’API REST de WordPress est introuvable à cette adresse (désactivée par une extension, ou mauvaise adresse).",
				"WordPress’s REST API cannot be found at this address (turned off by a plugin, or wrong address).",
			),
		redirect: () =>
			tl(
				"Le site redirige ailleurs : indiquez l’adresse exacte (avec ou sans www).",
				"The site redirects elsewhere: enter the exact address (with or without www).",
			),
		published: () =>
			tl(
				"Ce contenu est déjà publié sur WordPress : Mentazia ne le modifie pas. Créez-en une copie pour l’envoyer en brouillon.",
				"This content is already published on WordPress: Mentazia does not change it. Make a copy to send it as a draft.",
			),
		"password-required": () =>
			tl(
				"L’adresse du site ou l’identifiant a changé : saisissez à nouveau le mot de passe d’application.",
				"The site address or username changed: enter the application password again.",
			),
		gone: () => tl("Ce contenu a été supprimé de WordPress.", "This content was deleted from WordPress."),
		network: () => tl("Le site n’a pas pu être joint.", "The site could not be reached."),
		api: () => tl("WordPress a répondu par une erreur.", "WordPress answered with an error."),
	};
	return code ? (messages[code]?.() ?? code) : "";
}

export function downloadText(fileName: string, mime: string, content: string): void {
	const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
	const link = document.createElement("a");
	link.href = url;
	link.download = fileName;
	link.click();
	URL.revokeObjectURL(url);
}
