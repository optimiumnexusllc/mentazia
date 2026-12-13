/** Words for the apply feature, shared by the button, the history and the settings. */

import { tl } from "@workspace/i18n";

/** A built-in channel or a connector's id (shopify, webflow, ghost, github, webhook, edge…). */
export type ApplyChannelName = string;
export type KitStatus = "proposed" | "approved" | "applied" | "dismissed" | "failed" | "reverted";

const KIND_LABELS: Readonly<Record<string, () => string>> = {
	jsonld: () => tl("Données structurées", "Structured data"),
	faq: () => tl("FAQ", "FAQ"),
	page: () => tl("Nouvelle page", "New page"),
	"page-update": () => tl("Mise à jour de page", "Page update"),
	meta: () => tl("Titre et description", "Title and description"),
	"llms-txt": () => "llms.txt",
	"robots-rules": () => "robots.txt",
	redirect: () => tl("Redirection", "Redirect"),
	"local-business": () => tl("Fiche établissement", "Local business"),
	"product-feed": () => tl("Flux produits", "Product feed"),
	file: () => tl("Fichier", "File"),
};

export function kindLabel(kind: string): string {
	return KIND_LABELS[kind]?.() ?? kind;
}

const CHANNEL_LABELS: Readonly<Record<string, () => string>> = {
	wordpress: () => tl("Extension WordPress", "WordPress plugin"),
	edge: () => tl("Mentazia Edge (CDN ou serveur)", "Mentazia Edge (CDN or server)"),
	hosted: () => tl("Hébergé par Mentazia", "Hosted by Mentazia"),
	manual: () => tl("À la main", "By hand"),
	shopify: () => "Shopify",
	webflow: () => "Webflow",
	ghost: () => "Ghost",
	github: () => tl("GitHub (demande de fusion)", "GitHub (pull request)"),
	webhook: () => tl("Webhook signé", "Signed webhook"),
};

export function channelLabel(channel: ApplyChannelName): string {
	return CHANNEL_LABELS[channel]?.() ?? channel;
}

const STATUS_LABELS: Readonly<Record<KitStatus, () => string>> = {
	proposed: () => tl("Proposé", "Proposed"),
	approved: () => tl("Approuvé", "Approved"),
	applied: () => tl("Appliqué", "Applied"),
	dismissed: () => tl("Écarté", "Dismissed"),
	failed: () => tl("Échec", "Failed"),
	reverted: () => tl("Annulé", "Undone"),
};

export function statusLabel(status: KitStatus): string {
	return STATUS_LABELS[status]();
}

const ACTION_LABELS: Readonly<Record<string, () => string>> = {
	apply: () => tl("Application", "Apply"),
	revert: () => tl("Annulation", "Undo"),
	verify: () => tl("Vérification", "Check"),
};

export function actionLabel(action: string): string {
	return ACTION_LABELS[action]?.() ?? action;
}

const OUTCOME_LABELS: Readonly<Record<string, () => string>> = {
	ok: () => tl("Réussi", "Done"),
	failed: () => tl("Échec", "Failed"),
	unchanged: () => tl("Déjà en place", "Already in place"),
};

export function outcomeLabel(outcome: string): string {
	return OUTCOME_LABELS[outcome]?.() ?? outcome;
}

const VERIFY_LABELS: Readonly<Record<string, () => string>> = {
	ok: () => tl("Présent sur le site", "Present on the site"),
	partial: () => tl("En partie présent", "Partly present"),
	missing: () => tl("Absent de la page publique", "Missing from the public page"),
	unreachable: () => tl("Page injoignable", "Page unreachable"),
	skipped: () => tl("Rien à vérifier publiquement", "Nothing to check publicly"),
};

export function verificationLabel(status: string): string {
	return VERIFY_LABELS[status]?.() ?? status;
}

/** Why the WordPress channel is not usable yet, in words; null once connected. */
const WORDPRESS_STATES: Readonly<Record<string, () => string>> = {
	unverified: () =>
		tl(
			"Vérifiez d’abord que le site vous appartient (Référencement → Connexions).",
			"First verify that you own the site (Search engines → Connections).",
		),
	"not-paired": () => tl("Extension non connectée.", "Plugin not connected."),
	pending: () =>
		tl(
			"Code créé : collez-le dans WordPress, puis testez la connexion.",
			"Code created: paste it into WordPress, then test the connection.",
		),
	error: () => tl("La dernière connexion a échoué.", "The last connection failed."),
	disabled: () =>
		tl(
			"L’extension est connectée mais refuse les modifications (case « Accepter les modifications de Mentazia » décochée).",
			"The plugin is connected but refuses changes (“Accept changes from Mentazia” is unticked).",
		),
	connected: () => tl("Connectée.", "Connected."),
};

export function wordPressStateLabel(state: string): string {
	return WORDPRESS_STATES[state]?.() ?? state;
}

export { formatWhen } from "@/components/search-engines/labels";
