import { tl } from "@workspace/i18n";

export const APPLY_ERROR_CODES = [
	"forbidden",
	"not-found",
	"invalid",
	"unverified",
	"domain-mismatch",
	"https-required",
	"not-paired",
	"unsupported",
	"consent-required",
	"publish-not-allowed",
	"rate-limited",
	"busy",
	"too-large",
	"unsafe-text",
	"network",
	"not-applied",
	"wp-disabled",
	"wp-signature",
	"wp-replay",
	"wp-invalid",
	"wp-refused",
	"wp-redirect",
	"wp-unreachable",
	"edge-unavailable",
	"edge-publish-only",
] as const;

export type ApplyErrorCode = (typeof APPLY_ERROR_CODES)[number];

/** Why an apply, undo or check was refused or failed; `message` is for the customer. */
export class ApplyError extends Error {
	readonly detail: string | undefined;
	constructor(
		public readonly code: ApplyErrorCode,
		options: { cause?: unknown; detail?: string } = {},
	) {
		super(applyErrorMessage(code), { cause: options.cause });
		this.detail = options.detail;
	}
}

const MESSAGES: { readonly [K in ApplyErrorCode]: () => string } = {
	forbidden: () =>
		tl(
			"Seuls les administrateurs de l’organisation peuvent appliquer des modifications.",
			"Only organization admins can apply changes.",
		),
	"not-found": () => tl("Élément introuvable.", "Item not found."),
	invalid: () => tl("Cet élément n’est pas valide et n’a pas été envoyé.", "This item is not valid and was not sent."),
	unverified: () =>
		tl(
			"Vérifiez d’abord que le site vous appartient (Référencement → Connexions).",
			"First verify that you own the site (Search engines → Connections).",
		),
	"domain-mismatch": () =>
		tl(
			"Cette adresse n’est pas sur le domaine vérifié de la marque.",
			"This address is not on the brand’s verified domain.",
		),
	"https-required": () => tl("Le site doit être servi en HTTPS.", "The site must be served over HTTPS."),
	"not-paired": () =>
		tl(
			"L’extension WordPress n’est pas encore connectée à Mentazia.",
			"The WordPress plugin is not connected to Mentazia yet.",
		),
	unsupported: () =>
		tl("Ce canal ne peut pas appliquer ce type d’élément.", "This channel cannot apply this kind of item."),
	"consent-required": () => tl("Confirmez la publication avant de continuer.", "Confirm publishing before continuing."),
	"publish-not-allowed": () =>
		tl(
			"Le site n’autorise pas la publication directe : activez-la dans Réglages → Mentazia GEO, ou enregistrez un brouillon.",
			"The site does not allow direct publishing: turn it on in Settings → Mentazia GEO, or save a draft.",
		),
	"rate-limited": () =>
		tl(
			"Trop de modifications en peu de temps. Réessayez dans quelques minutes.",
			"Too many changes in a short time. Try again in a few minutes.",
		),
	busy: () => tl("Une modification de cet élément est déjà en cours.", "A change to this item is already in progress."),
	"too-large": () => tl("Cet élément est trop volumineux.", "This item is too large."),
	"unsafe-text": () =>
		tl(
			"Les données structurées contiennent « < », « > » ou un séparateur de ligne Unicode, refusés pour protéger le site : retirez-les, puis réessayez.",
			"The structured data contains “<”, “>” or a Unicode line separator, refused to protect the site: remove them, then try again.",
		),
	network: () =>
		tl("Le site n’a pas pu être joint. Réessayez plus tard.", "The site could not be reached. Try again later."),
	"not-applied": () => tl("Cet élément n’est pas appliqué.", "This item is not applied."),
	"wp-disabled": () =>
		tl(
			"L’application à distance est désactivée dans l’extension WordPress (Réglages → Mentazia GEO).",
			"Remote changes are turned off in the WordPress plugin (Settings → Mentazia GEO).",
		),
	"wp-signature": () =>
		tl(
			"L’extension a refusé la signature : recollez le code de connexion dans WordPress.",
			"The plugin refused the signature: paste the connection code into WordPress again.",
		),
	"wp-replay": () => tl("Requête refusée comme doublon. Réessayez.", "Request refused as a duplicate. Try again."),
	"wp-invalid": () => tl("L’extension a refusé cet élément.", "The plugin refused this item."),
	"wp-refused": () => tl("L’extension a refusé la modification.", "The plugin refused the change."),
	"wp-redirect": () =>
		tl(
			"Le site redirige ses requêtes : vérifiez l’adresse de la marque.",
			"The site redirects its requests: check the brand’s address.",
		),
	"wp-unreachable": () =>
		tl(
			"L’extension Mentazia GEO (version 1.3.0 ou plus) ne répond pas sur ce site.",
			"The Mentazia GEO plugin (version 1.3.0 or later) does not answer on this site.",
		),
	"edge-unavailable": () =>
		tl(
			"Mentazia Edge n’est pas installé sur ce site, ou son intercepteur ne sait pas appliquer ce type d’élément (page Edge IA).",
			"Mentazia Edge is not installed on this site, or its interceptor cannot apply this kind of item (Edge AI page).",
		),
	"edge-publish-only": () =>
		tl(
			"Avec Mentazia Edge, il n’y a pas de brouillon : le contenu est visible dès l’application. Choisissez « Publier » et confirmez.",
			"With Mentazia Edge there is no draft: the content is visible as soon as it is applied. Choose “Publish” and confirm.",
		),
};

export function applyErrorMessage(code: ApplyErrorCode): string {
	return MESSAGES[code]();
}
