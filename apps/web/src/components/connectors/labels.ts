/** Words for the site connections: platforms, what each can apply, the fields to fill, the checks shown. */

import { tl } from "@workspace/i18n";

export const PLATFORMS = ["shopify", "webflow", "ghost", "github", "webhook"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_NAMES: Readonly<Record<Platform, () => string>> = {
	shopify: () => "Shopify",
	webflow: () => "Webflow",
	ghost: () => "Ghost",
	github: () => tl("GitHub (sites statiques)", "GitHub (Static Sites)"),
	webhook: () => tl("Webhook (headless)", "Webhook (Headless)"),
};

/** What Mentazia can apply through each platform, in plain words. */
export const PLATFORM_CAN: Readonly<Record<Platform, () => string[]>> = {
	shopify: () => [
		tl("Pages et articles de blog (brouillon par défaut)", "Pages and blog articles (draft by default)"),
		tl(
			"Titres et descriptions SEO des produits, collections, pages et articles",
			"SEO titles and descriptions of products, collections, pages and articles",
		),
		tl(
			"Sections ajoutées aux descriptions produit et aux pages, après votre confirmation",
			"Sections added to product descriptions and pages, after you confirm",
		),
		tl("FAQ avec données structurées FAQPage", "FAQs with FAQPage structured data"),
		tl(
			"Données structurées (Organization, Product, LocalBusiness) via l’extrait Liquid",
			"Structured data (Organization, Product, LocalBusiness) through the Liquid snippet",
		),
		tl("Redirections d’URL (301)", "URL redirects (301)"),
	],
	webflow: () => [
		tl("Pages et FAQ comme éléments d’une collection CMS", "Pages and FAQs as items of a CMS collection"),
		tl("Titres et descriptions SEO des pages statiques", "SEO titles and descriptions of static pages"),
		tl("Publication du site, seulement à votre demande", "Site publishing, only when you ask"),
	],
	ghost: () => [
		tl("Articles et pages (brouillon par défaut)", "Posts and pages (draft by default)"),
		tl("Titres et descriptions SEO", "SEO titles and descriptions"),
		tl(
			"Données structurées d’un article ou d’une page (injection de code)",
			"Structured data of a post or page (code injection)",
		),
	],
	github: () => [
		tl("llms.txt, robots.txt et fichiers publics", "llms.txt, robots.txt and public files"),
		tl("Pages et FAQ en Markdown ou MDX", "Pages and FAQs in Markdown or MDX"),
		tl("Données structurées en fichiers JSON", "Structured data as JSON files"),
		tl(
			"Toujours par demande de fusion : rien ne change avant que vous la fusionniez",
			"Always through a pull request: nothing changes until you merge it",
		),
	],
	webhook: () => [
		tl(
			"Chaque élément du Kit envoyé, signé, à votre adresse (Contentful, Sanity, Strapi, back-office maison…)",
			"Each kit item sent, signed, to your address (Contentful, Sanity, Strapi, custom back office…)",
		),
		tl("Annulation envoyée de la même façon", "Undo sent the same way"),
	],
};

export interface FieldSpec {
	readonly key: string;
	readonly target: "settings" | "credentials";
	readonly label: () => string;
	readonly type: "text" | "password" | "url";
	readonly placeholder?: string;
	readonly hint?: () => string;
}

const text = (key: string, label: () => string, placeholder?: string, hint?: () => string): FieldSpec => ({
	key,
	target: "settings",
	label,
	type: "text",
	placeholder,
	hint,
});

const secret = (key: string, label: () => string, hint?: () => string): FieldSpec => ({
	key,
	target: "credentials",
	label,
	type: "password",
	hint,
});

export type ShopifyMode = "client-credentials" | "token";

export const SHOPIFY_FIELDS: Readonly<Record<ShopifyMode, FieldSpec[]>> = {
	"client-credentials": [
		text("shop", () => tl("Boutique", "Store"), "ma-boutique.myshopify.com"),
		secret("clientId", () => tl("Identifiant client (Client ID)", "Client ID")),
		secret("clientSecret", () => tl("Secret client", "Client Secret")),
	],
	token: [
		text("shop", () => tl("Boutique", "Store"), "ma-boutique.myshopify.com"),
		secret("accessToken", () => tl("Jeton d’accès Admin API (shpat_…)", "Admin API Access Token (shpat_…)")),
	],
};

export const FIELDS: Readonly<Record<Exclude<Platform, "shopify">, FieldSpec[]>> = {
	webflow: [
		text(
			"siteId",
			() => tl("Identifiant du site", "Site ID"),
			"580e63e98c9a982ac9b8b741",
			() => tl("Webflow → Réglages du site → Général → Site ID.", "Webflow → Site settings → General → Site ID."),
		),
		secret("token", () => tl("Jeton d’API du site", "Site API Token")),
	],
	ghost: [
		{
			...text(
				"adminUrl",
				() => tl("Adresse d’administration Ghost", "Ghost Admin Address"),
				"https://blog.exemple.com",
			),
			type: "url",
		},
		secret("key", () => tl("Clé Admin API (id:secret)", "Admin API Key (id:secret)")),
	],
	github: [
		text("owner", () => tl("Propriétaire (compte ou organisation)", "Owner (Account or Organization)"), "acme"),
		text("repo", () => tl("Dépôt", "Repository"), "site-web"),
		secret("token", () => tl("Jeton d’accès à portée fine", "Fine-Grained Access Token")),
	],
	webhook: [
		{
			...text(
				"url",
				() => tl("Adresse HTTPS de réception", "HTTPS Receiving Address"),
				"https://cms.exemple.com/mentazia",
			),
			type: "url",
		},
	],
};

/** How to create the credentials, with the least permissions that work. */
export const HOW_TO: Readonly<Record<Platform, () => string>> = {
	shopify: () =>
		tl(
			"Dans le Dev Dashboard de Shopify, créez une application, donnez-lui les accès write_content, write_products et write_online_store_navigation, installez-la sur votre boutique, puis collez son identifiant et son secret client. Une ancienne application personnalisée (jeton shpat_) fonctionne aussi.",
			"In Shopify’s Dev Dashboard, create an app, give it write_content, write_products and write_online_store_navigation access, install it on your store, then paste its client ID and secret. An older custom app (shpat_ token) works too.",
		),
	webflow: () =>
		tl(
			"Webflow → Réglages du site → Apps & intégrations → Accès API → « Générer un jeton », avec CMS, Pages et Sites en lecture et écriture.",
			"Webflow → Site settings → Apps & integrations → API access → “Generate API token”, with CMS, Pages and Sites read and write.",
		),
	ghost: () =>
		tl(
			"Ghost → Réglages → Intégrations → « Ajouter une intégration personnalisée », puis copiez la clé Admin API.",
			"Ghost → Settings → Integrations → “Add custom integration”, then copy the Admin API key.",
		),
	github: () =>
		tl(
			"GitHub → Settings → Developer settings → Fine-grained tokens : limitez le jeton à ce dépôt, avec Contents et Pull requests en lecture et écriture (Metadata en lecture est ajouté d’office).",
			"GitHub → Settings → Developer settings → Fine-grained tokens: limit the token to this repository, with Contents and Pull requests read and write (Metadata read is added automatically).",
		),
	webhook: () =>
		tl(
			"Mentazia crée un secret de signature, affiché une seule fois : votre point de réception vérifie l’en-tête x-mentazia-signature avant d’agir.",
			"Mentazia creates a signing secret, shown once: your endpoint checks the x-mentazia-signature header before acting.",
		),
};

/** Where to revoke the credentials on the platform itself, said when disconnecting. */
export const REVOKE_WHERE: Readonly<Record<Platform, () => string>> = {
	shopify: () =>
		tl(
			"Désinstallez aussi l’application dans Shopify (Réglages → Applications) pour révoquer l’accès.",
			"Also uninstall the app in Shopify (Settings → Apps) to revoke its access.",
		),
	webflow: () =>
		tl("Supprimez aussi le jeton dans Webflow (Accès API).", "Also delete the token in Webflow (API access)."),
	ghost: () => tl("Supprimez aussi l’intégration dans Ghost.", "Also delete the integration in Ghost."),
	github: () => tl("Révoquez aussi le jeton dans GitHub.", "Also revoke the token in GitHub."),
	webhook: () => tl("Votre point de réception peut oublier le secret.", "Your endpoint can forget the secret."),
};

const CHECKS: Readonly<Record<string, () => string>> = {
	domain: () => tl("Rattaché au domaine vérifié de la marque", "Tied to the brand’s verified domain"),
	pages: () => tl("Créer et modifier des pages", "Create and edit pages"),
	articles: () => tl("Créer des articles de blog", "Create blog articles"),
	products: () => tl("Modifier produits et collections", "Edit products and collections"),
	redirects: () => tl("Créer des redirections", "Create redirects"),
	site: () => tl("Jeton valable pour ce site", "Token valid for this site"),
	cms: () => tl("Écrire dans le CMS", "Write to the CMS"),
	publish: () => tl("Publier le site", "Publish the site"),
	collection: () => tl("Collection choisie et utilisable", "Collection chosen and usable"),
	posts: () => tl("Lire et écrire les articles", "Read and write posts"),
	version: () => tl("Version de Ghost", "Ghost version"),
	branch: () => tl("Branche de base trouvée", "Base branch found"),
	archived: () => tl("Dépôt actif (non archivé)", "Active repository (not archived)"),
	contents: () => tl("Écrire des fichiers (sur une branche à part)", "Write files (on a separate branch)"),
	pulls: () => tl("Ouvrir des demandes de fusion", "Open pull requests"),
	reachable: () => tl("Adresse joignable", "Address reachable"),
	signature: () => tl("Signature vérifiée par le destinataire", "Signature checked by the receiver"),
};

export function checkLabel(key: string): string {
	return CHECKS[key]?.() ?? key;
}

const STATUS: Readonly<Record<string, () => string>> = {
	connected: () => tl("Connecté", "Connected"),
	pending: () => tl("En attente du test", "Waiting for the test"),
	error: () => tl("Erreur", "Error"),
};

export function statusText(status: string | null): string {
	return status ? (STATUS[status]?.() ?? status) : tl("Non connecté", "Not connected");
}

const ERRORS: Readonly<Record<string, () => string>> = {
	"domain-mismatch": () =>
		tl(
			"Ce compte n’est pas rattaché au domaine vérifié de la marque : rien ne sera écrit.",
			"This account is not tied to the brand’s verified domain: nothing will be written.",
		),
	"connector-auth": () => tl("Jeton refusé : remplacez-le.", "Token refused: replace it."),
	"connector-scope": () => tl("Permission manquante sur la plateforme.", "Permission missing on the platform."),
	"connector-unreachable": () => tl("La plateforme n’a pas répondu.", "The platform did not answer."),
	"connector-throttled": () => tl("Limite de requêtes atteinte : réessayez.", "Request limit reached: try again."),
	"not-found": () => tl("Site, dépôt ou collection introuvable.", "Site, repository or collection not found."),
};

export function lastErrorText(code: string | null): string | null {
	return code ? (ERRORS[code]?.() ?? code) : null;
}

const ACTIONS: Readonly<Record<string, () => string>> = {
	connect: () => tl("Connexion", "Connect"),
	test: () => tl("Test", "Test"),
	rotate: () => tl("Jeton remplacé", "Token replaced"),
	settings: () => tl("Réglages", "Settings"),
	revoke: () => tl("Déconnexion", "Disconnect"),
	publish: () => tl("Publication du site", "Site publish"),
};

export function connectorActionLabel(action: string): string {
	return ACTIONS[action]?.() ?? action;
}

export const GITHUB_PRESETS = {
	next: { label: "Next.js", contentDir: "content", publicDir: "public", dataDir: "data", format: "mdx" },
	astro: { label: "Astro", contentDir: "src/content/pages", publicDir: "public", dataDir: "src/data", format: "md" },
	hugo: { label: "Hugo", contentDir: "content", publicDir: "static", dataDir: "data", format: "md" },
	jekyll: { label: "Jekyll", contentDir: "_pages", publicDir: "", dataDir: "_data", format: "md" },
	eleventy: { label: "Eleventy", contentDir: "src", publicDir: "src", dataDir: "src/_data", format: "md" },
} as const;
