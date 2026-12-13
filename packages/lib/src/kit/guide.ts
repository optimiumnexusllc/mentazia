/**
 * The downloadable kit: a step-by-step guide in plain language (where each
 * asset goes on WordPress, Wix, Shopify, Webflow or a custom site), the
 * checklist, the 30/60/90 plan, and every asset as a file.
 */

import type { KitAssetKind } from "../db/schema-kit";
import type { KitCategory, Text } from "./catalog";
import { type KitPayloads, SAFE_FILENAME } from "./contract";
import type { JsonLd } from "./jsonld";
import { slugify } from "./pages";
import { HORIZONS, type Plan, type PlanItem } from "./plan";
import type { KitLocale } from "./signals";
import { KIT_SOURCES } from "./sources";
import type { ZipEntry } from "./zip";

export interface ExportAsset {
	id: string;
	recommendationKey: string;
	kind: KitAssetKind;
	title: string;
	target: string | null;
	payload: Record<string, unknown>;
	notes: string | null;
	status: string;
}

type Platform = "wordpress" | "wix" | "shopify" | "webflow" | "custom";
const PLATFORMS: readonly Platform[] = ["wordpress", "wix", "shopify", "webflow", "custom"];
const PLATFORM_NAMES: Record<Platform, string> = {
	wordpress: "WordPress",
	wix: "Wix",
	shopify: "Shopify",
	webflow: "Webflow",
	custom: "Site sur mesure / Custom site",
};

const tx = (fr: string, en: string): Text => ({ fr, en });
const INDENT = 2;
const COUNTER_DIGITS = 2;
/** Each horizon covers the 30 days before it. */
const HORIZON_SPAN = 30;

/** Where each kind of asset goes, platform by platform. */
const PLACEMENT: Record<KitAssetKind, Record<Platform, Text>> = {
	jsonld: {
		wordpress: tx(
			"Avec l’extension Mentazia GEO : bouton « Appliquer ». Sinon, extension WPCode (« Insérer un extrait » → En-tête) ou le champ « Schema » de Rank Math / Yoast.",
			"With the Mentazia GEO plugin: the “Apply” button. Otherwise, WPCode (“Add snippet” → Header) or the Rank Math / Yoast “Schema” field.",
		),
		wix: tx(
			"Paramètres SEO de la page → Avancé → Balisage des données structurées → coller le JSON.",
			"Page SEO settings → Advanced → Structured data markup → paste the JSON.",
		),
		shopify: tx(
			"Boutique en ligne → Thèmes → Modifier le code → theme.liquid, juste avant </head> (ou le modèle de la page).",
			"Online Store → Themes → Edit code → theme.liquid, just before </head> (or the page template).",
		),
		webflow: tx(
			"Paramètres de la page → Custom code → Inside <head> tag.",
			"Page settings → Custom code → Inside <head> tag.",
		),
		custom: tx(
			'Coller le bloc <script type="application/ld+json"> dans le <head> de la page.',
			'Paste the <script type="application/ld+json"> block in the page <head>.',
		),
	},
	"local-business": {
		wordpress: tx(
			"Comme le JSON-LD : extension Mentazia GEO, WPCode, ou réglages « Local SEO » de Rank Math / Yoast.",
			"Like JSON-LD: Mentazia GEO plugin, WPCode, or Rank Math / Yoast “Local SEO” settings.",
		),
		wix: tx(
			"Paramètres SEO du site → Infos de l’entreprise, puis balisage avancé si besoin.",
			"Site SEO settings → Business info, then advanced markup if needed.",
		),
		shopify: tx("theme.liquid avant </head>.", "theme.liquid before </head>."),
		webflow: tx("Paramètres du site → Custom code → Head code.", "Site settings → Custom code → Head code."),
		custom: tx("Dans le <head> de l’accueil.", "In the homepage <head>."),
	},
	faq: {
		wordpress: tx(
			"Bloc « FAQ » de Yoast ou Rank Math en bas de la page (il ajoute FAQPage tout seul).",
			"Yoast or Rank Math “FAQ” block at the bottom of the page (it adds FAQPage by itself).",
		),
		wix: tx(
			"Ajouter l’application « FAQ » de Wix, ou une section texte, puis le JSON-LD FAQPage.",
			"Add Wix's “FAQ” app, or a text section, then the FAQPage JSON-LD.",
		),
		shopify: tx(
			"Section de texte ou « Contenu réductible » du thème, puis le JSON-LD FAQPage.",
			"Theme text or “Collapsible content” section, then the FAQPage JSON-LD.",
		),
		webflow: tx(
			"Section Rich Text en bas de page, puis le JSON-LD dans Custom code.",
			"Rich Text section at the bottom of the page, then the JSON-LD in Custom code.",
		),
		custom: tx("Insérer le HTML fourni en bas de page.", "Insert the provided HTML at the bottom of the page."),
	},
	page: {
		wordpress: tx(
			"Pages → Ajouter (ou bouton « Appliquer » : brouillon créé), coller le texte, relire, publier.",
			"Pages → Add New (or the “Apply” button: draft created), paste, proofread, publish.",
		),
		wix: tx("Pages → + Ajouter une page, coller le texte.", "Pages → + Add page, paste the text."),
		shopify: tx("Boutique en ligne → Pages → Ajouter une page.", "Online Store → Pages → Add page."),
		webflow: tx("Pages → nouvelle page (ou élément CMS), Rich Text.", "Pages → new page (or CMS item), Rich Text."),
		custom: tx(
			"Créer la page à l’adresse indiquée (slug) avec le texte fourni.",
			"Create the page at the given slug with the provided text.",
		),
	},
	"page-update": {
		wordpress: tx(
			"Modifier la page indiquée et ajouter la section fournie.",
			"Edit the given page and add the provided section.",
		),
		wix: tx("Ouvrir la page dans l’éditeur et ajouter la section.", "Open the page in the editor and add the section."),
		shopify: tx(
			"Modifier la page ou le produit et ajouter la section.",
			"Edit the page or product and add the section.",
		),
		webflow: tx("Modifier la page ou l’élément CMS.", "Edit the page or CMS item."),
		custom: tx("Modifier le gabarit ou le contenu de la page.", "Edit the page template or content."),
	},
	meta: {
		wordpress: tx(
			"Champs « Titre SEO » et « Méta description » de Yoast ou Rank Math.",
			"Yoast or Rank Math “SEO title” and “Meta description” fields.",
		),
		wix: tx("Paramètres SEO de la page → Bases du SEO.", "Page SEO settings → SEO basics."),
		shopify: tx(
			"En bas de la page ou du produit : « Aperçu dans les moteurs de recherche ».",
			"Bottom of the page or product: “Search engine listing”.",
		),
		webflow: tx("Paramètres de la page → SEO settings.", "Page settings → SEO settings."),
		custom: tx(
			'Balises <title> et <meta name="description"> dans le <head>.',
			'<title> and <meta name="description"> tags in the <head>.',
		),
	},
	"llms-txt": {
		wordpress: tx(
			"Extension Mentazia GEO (bouton « Appliquer »), ou déposer llms.txt à la racine par FTP.",
			"Mentazia GEO plugin (“Apply” button), or upload llms.txt to the root over FTP.",
		),
		wix: tx(
			"Wix ne permet pas de fichier libre à la racine : héberger le fichier (Médias) et créer une redirection 301 de /llms.txt.",
			"Wix doesn't allow free root files: host the file (Media) and add a 301 redirect from /llms.txt.",
		),
		shopify: tx(
			"Contenu → Fichiers : téléverser llms.txt, puis Navigation → Redirections : /llms.txt vers l’adresse du fichier.",
			"Content → Files: upload llms.txt, then Navigation → Redirects: /llms.txt to the file URL.",
		),
		webflow: tx(
			"Héberger le fichier puis Paramètres → Publishing → 301 redirects : /llms.txt.",
			"Host the file then Settings → Publishing → 301 redirects: /llms.txt.",
		),
		custom: tx(
			"Déposer llms.txt à la racine du site (même dossier que robots.txt).",
			"Upload llms.txt to the site root (same folder as robots.txt).",
		),
	},
	"robots-rules": {
		wordpress: tx(
			"Extension Mentazia GEO, ou Yoast → Outils → Éditeur de fichiers → robots.txt.",
			"Mentazia GEO plugin, or Yoast → Tools → File editor → robots.txt.",
		),
		wix: tx("Paramètres SEO → Éditeur robots.txt.", "SEO settings → robots.txt editor."),
		shopify: tx(
			"Modifier le code → Ajouter un modèle → robots.txt.liquid, ajouter les règles.",
			"Edit code → Add template → robots.txt.liquid, add the rules.",
		),
		webflow: tx("Paramètres du site → SEO → robots.txt.", "Site settings → SEO → robots.txt."),
		custom: tx("Fichier robots.txt à la racine du site.", "robots.txt file at the site root."),
	},
	redirect: {
		wordpress: tx("Extension Redirection, ou Mentazia GEO.", "Redirection plugin, or Mentazia GEO."),
		wix: tx("Paramètres SEO → Gestionnaire de redirections.", "SEO settings → URL redirect manager."),
		shopify: tx("Navigation → Redirections d’URL.", "Navigation → URL redirects."),
		webflow: tx("Paramètres → Publishing → 301 redirects.", "Settings → Publishing → 301 redirects."),
		custom: tx("Règle 301 du serveur (.htaccess, nginx).", "Server 301 rule (.htaccess, nginx)."),
	},
	"product-feed": {
		wordpress: tx(
			"WooCommerce : extension de flux (Google Listings & Ads, ou Mentazia GEO).",
			"WooCommerce: a feed plugin (Google Listings & Ads, or Mentazia GEO).",
		),
		wix: tx("Wix Stores → canal Google Shopping.", "Wix Stores → Google Shopping channel."),
		shopify: tx(
			"Application Google & YouTube ; flux ChatGPT via le canal d’application.",
			"Google & YouTube app; ChatGPT feed via the apply channel.",
		),
		webflow: tx(
			"Exporter le catalogue CMS en flux (outil tiers).",
			"Export the CMS catalog as a feed (third-party tool).",
		),
		custom: tx(
			"Générer le flux depuis la base produits au format indiqué.",
			"Generate the feed from the product database in the given format.",
		),
	},
	file: {
		wordpress: tx("Suivre les consignes du fichier.", "Follow the file's instructions."),
		wix: tx("Suivre les consignes du fichier.", "Follow the file's instructions."),
		shopify: tx("Suivre les consignes du fichier.", "Follow the file's instructions."),
		webflow: tx("Suivre les consignes du fichier.", "Follow the file's instructions."),
		custom: tx("Suivre les consignes du fichier.", "Follow the file's instructions."),
	},
};

const CATEGORY_NAMES: Record<KitCategory, Text> = {
	technical: tx("Technique", "Technical"),
	content: tx("Contenu", "Content"),
	entity: tx("Entité et autorité", "Entity and Authority"),
	offsite: tx("Hors site", "Off-Site"),
	local: tx("Local", "Local"),
	ecommerce: tx("E-commerce", "E-Commerce"),
	measurement: tx("Mesure", "Measurement"),
};

export function categoryName(category: KitCategory, locale: KitLocale): string {
	return CATEGORY_NAMES[category][locale];
}

const LEVEL_NAMES: Record<string, Text> = {
	high: tx("élevé", "high"),
	medium: tx("moyen", "medium"),
	low: tx("faible", "low"),
};
const DELAY_NAMES: Record<string, Text> = {
	days: tx("quelques jours", "a few days"),
	weeks: tx("2 à 6 semaines", "2 to 6 weeks"),
	months: tx("1 à 3 mois", "1 to 3 months"),
	quarter: tx("3 mois et plus", "3 months or more"),
};

export function levelName(level: string, locale: KitLocale): string {
	return LEVEL_NAMES[level]?.[locale] ?? level;
}

export function delayName(delay: string, locale: KitLocale): string {
	return DELAY_NAMES[delay]?.[locale] ?? delay;
}

function jsonLdScript(json: JsonLd): string {
	return `<script type="application/ld+json">\n${JSON.stringify(json, null, INDENT).split("<").join("\\u003c")}\n</script>\n`;
}

function escapeHtml(text: string): string {
	return text.split("&").join("&amp;").split("<").join("&lt;").split(">").join("&gt;").split('"').join("&quot;");
}

function faqHtml(payload: KitPayloads["faq"]): string {
	const items = payload.items
		.map((item) => `  <h3>${escapeHtml(item.question)}</h3>\n  <p>${escapeHtml(item.answer)}</p>`)
		.join("\n");
	return `<section class="faq">\n  <h2>${escapeHtml(payload.heading ?? "FAQ")}</h2>\n${items}\n</section>\n`;
}

type FileMaker = (payload: Record<string, unknown>, base: string) => ZipEntry[];

const asJson = (value: unknown): string => `${JSON.stringify(value, null, INDENT)}\n`;
const jsonFile: FileMaker = (payload, base) => [{ name: `${base}.json`, content: asJson(payload) }];
const scriptFile: FileMaker = (payload, base) => [
	{ name: `${base}.html`, content: jsonLdScript((payload as { json: JsonLd }).json) },
];

const FILE_MAKERS: Record<KitAssetKind, FileMaker> = {
	jsonld: scriptFile,
	"local-business": scriptFile,
	faq: (payload, base) => [
		{ name: `${base}.html`, content: faqHtml(payload as KitPayloads["faq"]) },
		{ name: `${base}.json`, content: asJson(payload) },
	],
	page: (payload, base) => {
		const page = payload as KitPayloads["page"];
		return [{ name: `${base}.md`, content: `# ${page.title}\n\n<!-- slug: /${page.slug} -->\n\n${page.markdown}\n` }];
	},
	"page-update": (payload, base) => {
		const update = payload as KitPayloads["page-update"];
		return [
			{
				name: `${base}.md`,
				content: `<!-- ${update.url} -->\n\n${update.notes ?? ""}\n\n${update.appendMarkdown ?? ""}\n`,
			},
		];
	},
	"llms-txt": (payload) => [{ name: "llms.txt", content: (payload as KitPayloads["llms-txt"]).content }],
	file: (payload, base) => {
		const file = payload as KitPayloads["file"];
		const name = SAFE_FILENAME.test(file.filename) ? file.filename : "file.txt";
		return [{ name: `${base}-${name}`, content: file.content }];
	},
	meta: jsonFile,
	"robots-rules": jsonFile,
	redirect: jsonFile,
	"product-feed": jsonFile,
};

/** The files one asset becomes in the archive, by kind. */
export function assetFiles(asset: ExportAsset, base: string): ZipEntry[] {
	return FILE_MAKERS[asset.kind](asset.payload, base);
}

function itemLine(item: PlanItem, locale: KitLocale): string {
	const done = item.status === "done" || item.status === "ok";
	const recommendation = item.recommendation;
	return `- [${done ? "x" : " "}] **${recommendation.title[locale]}** — ${item.evaluation.evidence?.[locale] ?? ""} (${locale === "en" ? "impact" : "impact"} ${levelName(recommendation.impact, locale)}, ${locale === "en" ? "effort" : "effort"} ${levelName(recommendation.effort, locale)})`;
}

export function checklistMarkdown(plan: Plan, locale: KitLocale, brandName: string): string {
	const title = locale === "en" ? `GEO Kit Checklist — ${brandName}` : `Checklist du Kit GEO — ${brandName}`;
	const sections = HORIZONS.flatMap((horizon) => {
		const items = plan.items.filter((item) => item.horizon === horizon && item.status !== "dismissed");
		if (!items.length) return [];
		const label = locale === "en" ? `Within ${horizon} Days` : `Sous ${horizon} jours`;
		return [`## ${label}`, "", ...items.map((item) => itemLine(item, locale)), ""];
	});
	const progress = locale === "en" ? `Progress: ${plan.progress}%` : `Progression : ${plan.progress} %`;
	return [`# ${title}`, "", progress, "", ...sections].join("\n");
}

function csvCell(value: string): string {
	return `"${value.split('"').join('""')}"`;
}

export function checklistCsv(plan: Plan, locale: KitLocale): string {
	const fr = locale !== "en";
	const header = fr
		? ["Horizon (jours)", "Catégorie", "Action", "Constat", "Impact", "Effort", "Délai d’effet", "Statut"]
		: ["Horizon (days)", "Category", "Action", "Finding", "Impact", "Effort", "Time to effect", "Status"];
	const rows = plan.items.map((item) => [
		String(item.horizon),
		categoryName(item.recommendation.category, locale),
		item.recommendation.title[locale],
		item.evaluation.evidence?.[locale] ?? "",
		levelName(item.recommendation.impact, locale),
		levelName(item.recommendation.effort, locale),
		delayName(item.recommendation.delay, locale),
		item.status,
	]);
	return `${[header, ...rows].map((row) => row.map(csvCell).join(";")).join("\n")}\n`;
}

function sourceLines(item: PlanItem): string[] {
	return item.recommendation.sources
		.map((id) => KIT_SOURCES[id])
		.filter((source) => source.url)
		.map((source) => `  - ${source.title} — ${source.url}`);
}

export function guideMarkdown(
	plan: Plan,
	assets: readonly ExportAsset[],
	locale: KitLocale,
	brandName: string,
): string {
	const fr = locale !== "en";
	const intro = fr
		? [
				`# Guide de mise en œuvre — ${brandName}`,
				"",
				"Ce kit contient tout ce qu’il faut pour que les IA (ChatGPT, Gemini, Perplexity, Copilot…) comprennent, croient et citent votre marque. Suivez l’ordre du plan : d’abord les actions des 30 premiers jours.",
				"",
				"**Règle d’or** : rien ici n’invente un fait. Tout passage « [à compléter : …] » doit être rempli avec une information vraie avant publication. Les données structurées (JSON-LD) ne contiennent que vos faits de référence.",
				"",
			]
		: [
				`# Implementation Guide — ${brandName}`,
				"",
				"This kit has everything AI assistants (ChatGPT, Gemini, Perplexity, Copilot…) need to understand, trust and cite your brand. Follow the plan's order: first the actions of the first 30 days.",
				"",
				"**Golden rule**: nothing here invents a fact. Every “[to complete: …]” passage must be filled with true information before publishing. Structured data (JSON-LD) only holds your reference facts.",
				"",
			];
	const steps = plan.items
		.filter((item) => item.status !== "dismissed" && item.status !== "ok")
		.flatMap((item, index) => {
			const own = assets.filter((asset) => asset.recommendationKey === item.id);
			const kinds = [...new Set(own.map((asset) => asset.kind))];
			return [
				`## ${index + 1}. ${item.recommendation.title[locale]}`,
				"",
				`${fr ? "Pourquoi" : "Why"} : ${item.recommendation.why[locale]}`,
				"",
				`${fr ? "À faire" : "To do"} : ${item.recommendation.action[locale]}`,
				"",
				...(own.length ? [`${fr ? "Fichiers" : "Files"} : ${own.map((asset) => asset.title).join(" · ")}`, ""] : []),
				...kinds.flatMap((kind) => [
					`**${fr ? "Où le mettre" : "Where it goes"}**`,
					"",
					...PLATFORMS.map((platform) => `- ${PLATFORM_NAMES[platform]} : ${PLACEMENT[kind][platform][locale]}`),
					"",
				]),
				`${fr ? "Sources" : "Sources"} :`,
				...sourceLines(item),
				"",
			];
		});
	return [...intro, ...steps].join("\n");
}

export function planMarkdown(plan: Plan, locale: KitLocale, brandName: string): string {
	const fr = locale !== "en";
	const blocks = HORIZONS.flatMap((horizon) => {
		const items = plan.items.filter(
			(item) => item.horizon === horizon && item.status !== "ok" && item.status !== "dismissed",
		);
		if (!items.length) return [];
		return [
			`## ${fr ? `Jours ${horizon - HORIZON_SPAN + 1} à ${horizon}` : `Days ${horizon - HORIZON_SPAN + 1} to ${horizon}`}`,
			"",
			...items.map((item) => {
				const waits = item.blockedBy.length ? ` — ${fr ? "après" : "after"} ${item.blockedBy.join(", ")}` : "";
				return `- ${item.recommendation.title[locale]} (${fr ? "effet" : "effect"} : ${delayName(item.recommendation.delay, locale)})${waits}`;
			}),
			"",
		];
	});
	return [`# ${fr ? "Plan d’action 30/60/90 jours" : "30/60/90-Day Action Plan"} — ${brandName}`, "", ...blocks].join(
		"\n",
	);
}

/** Every file of the kit, ready for buildZip. */
export function kitArchive(
	plan: Plan,
	assets: readonly ExportAsset[],
	locale: KitLocale,
	brandName: string,
): ZipEntry[] {
	const fr = locale !== "en";
	const categoryOf = new Map(plan.items.map((item) => [item.id, item.recommendation.category]));
	const counters = new Map<string, number>();
	const assetEntries = assets
		.filter((asset) => asset.status !== "dismissed")
		.flatMap((asset) => {
			const category = categoryOf.get(asset.recommendationKey) ?? "technical";
			const count = (counters.get(asset.recommendationKey) ?? 0) + 1;
			counters.set(asset.recommendationKey, count);
			const folder = `${fr ? "actifs" : "assets"}/${slugify(categoryName(category, locale))}/${asset.recommendationKey}`;
			const base = `${folder}/${String(count).padStart(COUNTER_DIGITS, "0")}-${slugify(asset.title)}`;
			const files = assetFiles(asset, base);
			const notes = asset.notes ? [{ name: `${base}-${fr ? "notes" : "notes"}.txt`, content: `${asset.notes}\n` }] : [];
			return [
				...files.map((file) => (file.name === "llms.txt" ? { ...file, name: `${folder}/llms.txt` } : file)),
				...notes,
			];
		});
	return [
		{ name: fr ? "LISEZ-MOI.md" : "README.md", content: guideMarkdown(plan, assets, locale, brandName) },
		{ name: fr ? "plan-30-60-90.md" : "plan-30-60-90.md", content: planMarkdown(plan, locale, brandName) },
		{ name: "checklist.md", content: checklistMarkdown(plan, locale, brandName) },
		{ name: "checklist.csv", content: checklistCsv(plan, locale) },
		...assetEntries,
	];
}
