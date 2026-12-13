/**
 * Doing it by hand: the exact blocks to copy for each asset and, for each
 * site builder, where they go. Static HTML in the page is what every AI
 * crawler reads, so this comes before the hosted script.
 */

import { tl } from "@workspace/i18n";
import { escapeHtml, faqJsonLd, jsonLdScript, markdownToHtml } from "../content/markdown";
import { hostedSupports, hostedUrl, LLMS_PATH } from "./hosted";
import type { ValidAsset } from "./validate";

export const PLATFORMS = ["wix", "shopify", "webflow", "squarespace", "custom"] as const;
export type Platform = (typeof PLATFORMS)[number];

/** Where a block belongs on the site, which decides the instructions. */
export type Placement = "head-site" | "head-page" | "content" | "llms" | "robots" | "redirect" | "file";

export interface CopyBlock {
	readonly label: string;
	readonly language: "html" | "text" | "json" | "nginx" | "apache";
	readonly content: string;
}

export interface ManualGuide {
	readonly placement: Placement;
	readonly blocks: readonly CopyBlock[];
	readonly steps: Readonly<Record<Platform, string>>;
	/** Shown above the steps when the result has a limit the customer should know about. */
	readonly caveat: string | null;
}

const PLATFORM_STEPS: { readonly [P in Placement]: () => Readonly<Record<Platform, string>> } = {
	"head-site": () => ({
		wix: tl(
			"Paramètres du site → Avancé → Code personnalisé → Ajouter un code : collez le bloc, « Toutes les pages », emplacement « Head ».",
			"Site settings → Advanced → Custom code → Add code: paste the block, “All pages”, place it in “Head”.",
		),
		shopify: tl(
			"Boutique en ligne → Thèmes → … → Modifier le code → layout/theme.liquid : collez le bloc juste avant </head>.",
			"Online store → Themes → … → Edit code → layout/theme.liquid: paste the block just before </head>.",
		),
		webflow: tl(
			"Site settings → Custom code → Head code : collez le bloc, puis publiez le site.",
			"Site settings → Custom code → Head code: paste the block, then publish the site.",
		),
		squarespace: tl(
			"Paramètres → Avancé → Injection de code → En-tête : collez le bloc et enregistrez.",
			"Settings → Advanced → Code injection → Header: paste the block and save.",
		),
		custom: tl(
			"Collez le bloc dans le <head> du gabarit commun à toutes les pages.",
			"Paste the block into the <head> of the template shared by every page.",
		),
	}),
	"head-page": () => ({
		wix: tl(
			"Paramètres du site → Avancé → Code personnalisé → Ajouter un code : collez le bloc, choisissez uniquement cette page, emplacement « Head ».",
			"Site settings → Advanced → Custom code → Add code: paste the block, choose this page only, place it in “Head”.",
		),
		shopify: tl(
			"Pour une page : ajoutez un bloc « Liquid personnalisé » dans l’éditeur de thème de ce modèle et collez-y le bloc.",
			"For one page: add a “Custom Liquid” block to that template in the theme editor and paste the block into it.",
		),
		webflow: tl(
			"Ouvrez la page → Page settings → Custom code → Inside <head> tag : collez le bloc, puis publiez.",
			"Open the page → Page settings → Custom code → Inside <head> tag: paste the block, then publish.",
		),
		squarespace: tl(
			"Paramètres de la page → Avancé → Injection de code d’en-tête de page : collez le bloc.",
			"Page settings → Advanced → Page header code injection: paste the block.",
		),
		custom: tl("Collez le bloc dans le <head> de cette page.", "Paste the block into this page’s <head>."),
	}),
	content: () => ({
		wix: tl(
			"Dans l’éditeur, ajoutez des zones de texte avec ce contenu (ou un élément « Intégrer du code HTML » pour le bloc HTML).",
			"In the editor, add text boxes with this content (or an “Embed HTML” element for the HTML block).",
		),
		shopify: tl(
			"Pages → la page → bouton « <> » de l’éditeur : collez le HTML à l’endroit voulu.",
			"Pages → the page → the editor’s “<>” button: paste the HTML where you want it.",
		),
		webflow: tl(
			"Ajoutez un élément « Embed » à la page et collez-y le HTML.",
			"Add an “Embed” element to the page and paste the HTML.",
		),
		squarespace: tl(
			"Ajoutez un bloc « Code » à la page et collez-y le HTML.",
			"Add a “Code” block to the page and paste the HTML.",
		),
		custom: tl("Ajoutez le HTML au contenu de la page.", "Add the HTML to the page’s content."),
	}),
	llms: () => ({
		wix: tl(
			"Wix ne permet pas de déposer un fichier à la racine : Paramètres → SEO → Redirections d’URL → nouvelle redirection 301 de /llms.txt vers l’adresse hébergée.",
			"Wix cannot place a file at the root: Settings → SEO → URL redirects → new 301 redirect from /llms.txt to the hosted address.",
		),
		shopify: tl(
			"Boutique en ligne → Navigation → Redirections d’URL → créer : de /llms.txt vers l’adresse hébergée.",
			"Online store → Navigation → URL redirects → create: from /llms.txt to the hosted address.",
		),
		webflow: tl(
			"Site settings → Publishing → 301 redirects : ancien chemin /llms.txt, nouveau chemin l’adresse hébergée.",
			"Site settings → Publishing → 301 redirects: old path /llms.txt, redirect to the hosted address.",
		),
		squarespace: tl(
			"Paramètres → Avancé → Mappages d’URL : ajoutez la ligne « /llms.txt -> adresse hébergée 301 ».",
			"Settings → Advanced → URL mappings: add the line “/llms.txt -> hosted address 301”.",
		),
		custom: tl(
			"Le mieux : déposez le fichier llms.txt à la racine du site. Sinon, ajoutez la redirection 301 correspondant à votre serveur (blocs ci-dessous).",
			"Best: put the llms.txt file at the site’s root. Otherwise, add the 301 redirect for your server (blocks below).",
		),
	}),
	robots: () => ({
		wix: tl(
			"Paramètres du site → SEO → Robots.txt → Modifier : ajoutez ces lignes à la fin.",
			"Site settings → SEO → Robots.txt → Edit: add these lines at the end.",
		),
		shopify: tl(
			"Modifier le code → ajoutez le modèle robots.txt.liquid et ces règles à la fin.",
			"Edit code → add the robots.txt.liquid template and these rules at the end.",
		),
		webflow: tl(
			"Site settings → SEO → Indexing → robots.txt : ajoutez ces lignes, puis publiez.",
			"Site settings → SEO → Indexing → robots.txt: add these lines, then publish.",
		),
		squarespace: tl(
			"Squarespace ne permet pas de modifier robots.txt : ses règles laissent déjà passer la plupart des robots des IA.",
			"Squarespace does not let you edit robots.txt: its rules already let most AI crawlers in.",
		),
		custom: tl(
			"Ajoutez ces lignes à la fin du fichier robots.txt à la racine du site.",
			"Add these lines at the end of robots.txt at the site’s root.",
		),
	}),
	redirect: () => ({
		wix: tl(
			"Paramètres → SEO → Redirections d’URL → nouvelle redirection.",
			"Settings → SEO → URL redirects → new redirect.",
		),
		shopify: tl(
			"Boutique en ligne → Navigation → Redirections d’URL → créer.",
			"Online store → Navigation → URL redirects → create.",
		),
		webflow: tl("Site settings → Publishing → 301 redirects.", "Site settings → Publishing → 301 redirects."),
		squarespace: tl("Paramètres → Avancé → Mappages d’URL.", "Settings → Advanced → URL mappings."),
		custom: tl(
			"Ajoutez la règle correspondant à votre serveur (blocs ci-dessous).",
			"Add the rule for your server (blocks below).",
		),
	}),
	file: () => ({
		wix: tl(
			"Téléversez le fichier dans le gestionnaire de médias et liez-le.",
			"Upload the file to the media manager and link to it.",
		),
		shopify: tl("Contenu → Fichiers → Téléverser, puis liez-le.", "Content → Files → Upload, then link to it."),
		webflow: tl(
			"Téléversez-le dans le panneau Assets, puis liez-le.",
			"Upload it in the Assets panel, then link to it.",
		),
		squarespace: tl("Ajoutez-le comme fichier dans un lien de page.", "Add it as a file in a page link."),
		custom: tl(
			"Déposez le fichier sur le serveur, ou liez l’adresse hébergée.",
			"Put the file on the server, or link to the hosted address.",
		),
	}),
};

const PERMANENT = 301;
const JSON_INDENT = 2;

function redirectBlocks(from: string, to: string, status: number): CopyBlock[] {
	return [
		{ label: "Apache (.htaccess)", language: "apache", content: `Redirect ${status} ${from} ${to}` },
		{ label: "Nginx", language: "nginx", content: `location = ${from} { return ${status} ${to}; }` },
		{ label: "Netlify (_redirects)", language: "text", content: `${from}  ${to}  ${status}` },
		{
			label: "Vercel (vercel.json)",
			language: "json",
			content: JSON.stringify(
				{ redirects: [{ source: from, destination: to, permanent: status === PERMANENT }] },
				null,
				JSON_INDENT,
			),
		},
	];
}

function robotsText(allow: readonly string[], disallow: readonly string[]): string {
	const group = (agent: string, rule: string) => `User-agent: ${agent}\n${rule}\n`;
	return [
		...allow.map((agent) => group(agent, "Allow: /")),
		...disallow.map((agent) => group(agent, "Disallow: /")),
	].join("\n");
}

function faqHtml(heading: string | undefined, items: readonly { question: string; answer: string }[]): string {
	const title = heading ? `<h2>${escapeHtml(heading)}</h2>\n` : "";
	const entries = items.map((item) => `<h3>${escapeHtml(item.question)}</h3>\n<p>${escapeHtml(item.answer)}</p>`);
	return `<section class="faq">\n${title}${entries.join("\n")}\n</section>`;
}

function metaHtml(title?: string, description?: string): string {
	const lines = [
		title ? `<title>${escapeHtml(title)}</title>` : "",
		description ? `<meta name="description" content="${escapeHtml(description)}">` : "",
	];
	return lines.filter(Boolean).join("\n");
}

type GuideBuilder<K extends ValidAsset["kind"]> = (
	asset: Extract<ValidAsset, { kind: K }>,
	token: string,
) => { placement: Placement; blocks: CopyBlock[]; caveat?: string };

const JSONLD_LABEL = "JSON-LD";

const GUIDES: { readonly [K in ValidAsset["kind"]]: GuideBuilder<K> } = {
	jsonld: (asset) => ({
		placement: asset.payload.scope === "site" ? "head-site" : "head-page",
		blocks: [{ label: JSONLD_LABEL, language: "html", content: jsonLdScript(asset.payload.json) }],
	}),
	"local-business": (asset) => ({
		placement: "head-site",
		blocks: [{ label: JSONLD_LABEL, language: "html", content: jsonLdScript(asset.payload.json) }],
	}),
	faq: (asset) => {
		const schema = faqJsonLd(asset.payload.items);
		return {
			placement: "content",
			blocks: [
				{
					label: tl("Bloc FAQ (HTML)", "FAQ block (HTML)"),
					language: "html",
					content: faqHtml(asset.payload.heading, asset.payload.items),
				},
				...(schema ? [{ label: JSONLD_LABEL, language: "html" as const, content: jsonLdScript(schema) }] : []),
			],
		};
	},
	page: (asset) => ({
		placement: "content",
		blocks: [
			{
				label: tl("Contenu (HTML)", "Content (HTML)"),
				language: "html",
				content: markdownToHtml(asset.payload.markdown),
			},
			{
				label: tl("Titre et description", "Title and description"),
				language: "html",
				content: metaHtml(asset.payload.title, asset.payload.metaDescription),
			},
			...(asset.payload.jsonld ?? []).map((json) => ({
				label: JSONLD_LABEL,
				language: "html" as const,
				content: jsonLdScript(json),
			})),
		],
	}),
	"page-update": (asset) => ({
		placement: "content",
		blocks: ([] as CopyBlock[])
			.concat(
				asset.payload.appendMarkdown
					? [
							{
								label: tl("Section à ajouter (HTML)", "Section to add (HTML)"),
								language: "html",
								content: markdownToHtml(asset.payload.appendMarkdown),
							},
						]
					: [],
				[
					{
						label: tl("Titre et description", "Title and description"),
						language: "html",
						content: metaHtml(asset.payload.title, asset.payload.metaDescription),
					},
				],
			)
			.filter((block) => block.content),
	}),
	meta: (asset) => ({
		placement: "head-page",
		blocks: [
			{
				label: tl("Titre et description", "Title and description"),
				language: "html",
				content: metaHtml(asset.payload.title, asset.payload.description),
			},
		],
	}),
	"llms-txt": (asset, token) => ({
		placement: "llms",
		blocks: [
			{ label: "llms.txt", language: "text", content: asset.payload.content },
			...redirectBlocks(`/${LLMS_PATH}`, hostedUrl(token, LLMS_PATH), PERMANENT),
		],
		caveat: tl(
			"Une redirection fonctionne pour la plupart des lecteurs de llms.txt, mais le fichier déposé à la racine reste le plus sûr.",
			"A redirect works for most llms.txt readers, but the file placed at the root stays the safest.",
		),
	}),
	"robots-rules": (asset) => ({
		placement: "robots",
		blocks: [
			{ label: "robots.txt", language: "text", content: robotsText(asset.payload.allow, asset.payload.disallow) },
		],
	}),
	redirect: (asset) => ({
		placement: "redirect",
		blocks: redirectBlocks(asset.payload.from, asset.payload.to, asset.payload.status),
	}),
	"product-feed": (asset) => ({
		placement: "file",
		blocks: [
			{ label: tl("Format", "Format"), language: "text", content: `${asset.payload.format} — ${asset.payload.source}` },
		],
		caveat: tl(
			"Sans WooCommerce, exportez le flux depuis votre plateforme (Shopify, Wix et Squarespace en proposent un) et déclarez son adresse.",
			"Without WooCommerce, export the feed from your platform (Shopify, Wix and Squarespace offer one) and submit its address.",
		),
	}),
	file: (asset, token) => ({
		placement: "file",
		blocks: [
			hostedSupports(asset)
				? {
						label: tl("Adresse hébergée", "Hosted address"),
						language: "text",
						content: hostedUrl(token, `files/${asset.payload.filename}`),
					}
				: {
						label: asset.payload.filename,
						language: asset.payload.mimeType === "text/html" ? "html" : "text",
						content: asset.payload.content,
					},
		],
	}),
};

export function manualGuide(asset: ValidAsset, hostedToken: string): ManualGuide {
	// Each builder reads only its own kind's payload; the Record keeps them paired.
	const build = GUIDES[asset.kind] as GuideBuilder<ValidAsset["kind"]>;
	const guide = build(asset, hostedToken);
	return {
		placement: guide.placement,
		blocks: guide.blocks,
		steps: PLATFORM_STEPS[guide.placement](),
		caveat: guide.caveat ?? null,
	};
}
