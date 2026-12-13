/**
 * The GEO kit's catalog: every recommendation, why it matters, the condition
 * computed from the brand's data that triggers it, the concrete action, and the
 * assets that carry it out. Ids are stable: checklists and assets point at them.
 */

import type { DeliverableKind } from "@workspace/config/geo-services";
import {
	type AssetBuilder,
	aboutAssets,
	accuracyAssets,
	answerPageAssets,
	articleAssets,
	articlesWithoutMarkup,
	bestOfAssets,
	breadcrumbAssets,
	citedPagesOutreach,
	cityPageAssets,
	comparisonAssets,
	contentPages,
	correctionAssets,
	datesAssets,
	definitionQuestions,
	directoriesAssets,
	fanoutAssets,
	faqBlockAssets,
	faqPageAssets,
	gapsOfShape,
	gbpAssets,
	glossaryAssets,
	linkGapOutreach,
	llmsAssets,
	localBusinessAssets,
	mentionsOutreach,
	metaAssets,
	openGraphAssets,
	organizationAssets,
	pagesWithout,
	pagesWithoutFaq,
	peopleAssets,
	policiesAssets,
	pressAssets,
	pressPageAssets,
	pricingAssets,
	productAssets,
	productFeedAssets,
	questionHeadingAssets,
	quotationAssets,
	refreshCitedAssets,
	reviewAssets,
	robotsAssets,
	searchQuestionAssets,
	serviceAssets,
	socialBioAssets,
	sourcesAssets,
	statisticsAssets,
	THIN_WORDS,
	tableAssets,
	thinAssets,
	uncoveredSearches,
	weakSearchQuestions,
	websiteJsonLdAssets,
	wikidataAssets,
} from "./assets";
import { placeKind, placesFor } from "./directories";
import { sameAsLinks } from "./jsonld";
import {
	auditCheck,
	businessType,
	domainOf,
	fact,
	factsOf,
	gapPrompts,
	gapShare,
	hasJsonLd,
	hasPage,
	type KitSignals,
	onDomains,
	pagesOf,
} from "./signals";
import type { KitSourceId } from "./sources";

export type Text = { readonly fr: string; readonly en: string };
export type KitCategory = "technical" | "content" | "entity" | "offsite" | "local" | "ecommerce" | "measurement";
export type Level = "high" | "medium" | "low";
/** When an effect can show in AI answers once the action is live. */
export type Delay = "days" | "weeks" | "months" | "quarter";

export type EvaluationState = "triggered" | "ok" | "unknown" | "na";

export interface Evaluation {
	state: EvaluationState;
	evidence?: Text;
	/** Prompts whose visibility measures the effect; none means all of them. */
	promptIds?: string[];
}

export interface Recommendation {
	id: string;
	category: KitCategory;
	title: Text;
	why: Text;
	condition: Text;
	action: Text;
	impact: Level;
	effort: Level;
	delay: Delay;
	sources: KitSourceId[];
	dependsOn?: string[];
	service: DeliverableKind;
	evaluate: (signals: KitSignals) => Evaluation;
	assets?: AssetBuilder;
}

const HIGH_SCORE = 3;
const MEDIUM_SCORE = 2;
const LOW_SCORE = 1;
export const LEVEL_SCORE: Record<Level, number> = { high: HIGH_SCORE, medium: MEDIUM_SCORE, low: LOW_SCORE };

const t = (fr: string, en: string): Text => ({ fr, en });
const OK: Evaluation = { state: "ok" };
const NA: Evaluation = { state: "na" };
const UNKNOWN: Evaluation = { state: "unknown" };
const hit = (fr: string, en: string, promptIds?: string[]): Evaluation => ({
	state: "triggered",
	evidence: t(fr, en),
	...(promptIds ? { promptIds } : {}),
});

const FAILING = new Set(["fail", "warn"]);

/** Nothing found: fine when the data was there to look, unknown otherwise. */
const okIf = (known: boolean): Evaluation => (known ? OK : UNKNOWN);

/** A recommendation that follows one check of the technical audit. */
function auditRule(id: string, fr: string, en: string): (signals: KitSignals) => Evaluation {
	return (signals) => {
		if (!signals.audit) return UNKNOWN;
		const check = auditCheck(signals, id);
		if (!check) return UNKNOWN;
		return FAILING.has(check.status) ? hit(fr, en) : OK;
	};
}

function siteRule(test: (signals: KitSignals) => Evaluation): (signals: KitSignals) => Evaluation {
	return (signals) => (signals.site?.pages.length ? test(signals) : UNKNOWN);
}

function onlyFor(types: ReturnType<typeof businessType>[], test: (signals: KitSignals) => Evaluation) {
	return (signals: KitSignals): Evaluation => (types.includes(businessType(signals)) ? test(signals) : NA);
}

function list(items: readonly string[], max = LIST_MAX): string {
	const shown = items.slice(0, max).join(", ");
	return items.length > max ? `${shown}…` : shown;
}

const LIST_MAX = 3;
const ORGANIZATION_TYPES = ["Organization", "Corporation", "LocalBusiness", "OnlineBusiness", "OnlineStore", "NGO"];
const LOCAL_TYPES = ["LocalBusiness", "Store", "Restaurant", "ProfessionalService", "MedicalBusiness"];
const MIN_FACTS = 5;
const CORE_FACTS = ["legal-name", "founded", "address", "phone", "website"];
const MIN_PROFILES = 2;
const MIN_REVIEWS = 20;
const MIN_PROMPTS = 15;
const MIN_RIVALS = 2;
const MIN_CITATION_PRESS = 2;
const IMAGES_WITHOUT_ALT = 3;
const SINGLE_H1 = 1;
const MIN_AREAS = 2;
const PERCENT = 100;

function ids(rows: readonly { promptId: string }[]): string[] {
	return rows.map((row) => row.promptId);
}

function percentOf(part: number, whole: number): number {
	return whole ? Math.round((part / whole) * PERCENT) : 0;
}

function phoneDigits(value: string): string {
	return [...value].filter((char) => char >= "0" && char <= "9").join("");
}

const PHONE_TAIL = 8;

/** Phones match when their last eight digits do (country codes and spacing vary). */
export function samePhone(a: string, b: string): boolean {
	const left = phoneDigits(a);
	const right = phoneDigits(b);
	return (
		left.length >= PHONE_TAIL && right.length >= PHONE_TAIL && left.slice(-PHONE_TAIL) === right.slice(-PHONE_TAIL)
	);
}

function citedOfKind(signals: KitSignals, kind: ReturnType<typeof placesFor>[number]["kind"]) {
	return placesFor(signals).filter((place) => place.kind === kind && place.citations !== null);
}

// ── Technical ──────────────────────────────────────────────────────────────

const technical: Recommendation[] = [
	{
		id: "tech-answer-crawlers",
		category: "technical",
		title: t("Laisser entrer les robots des IA", "Let AI Crawlers In"),
		why: t(
			"Si robots.txt bloque ChatGPT, Perplexity ou Claude, ils ne peuvent ni lire ni citer votre site.",
			"If robots.txt blocks ChatGPT, Perplexity or Claude, they can neither read nor cite your site.",
		),
		condition: t(
			"Au moins un robot de réponse IA est bloqué par robots.txt.",
			"At least one AI answer crawler is blocked by robots.txt.",
		),
		action: t(
			"Autoriser OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot, Googlebot et Bingbot dans robots.txt.",
			"Allow OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot, Googlebot and Bingbot in robots.txt.",
		),
		impact: "high",
		effort: "low",
		delay: "days",
		sources: ["openai-bots", "perplexity-bots", "anthropic-bots", "google-ai-features", "bing-guidelines"],
		service: "technical",
		evaluate: (signals) => {
			if (!signals.audit) return UNKNOWN;
			const check = auditCheck(signals, "answer-crawlers");
			const blocked = Array.isArray(check?.details.blocked) ? (check.details.blocked as string[]) : [];
			return blocked.length
				? hit(
						`Bloqués aujourd’hui : ${list(blocked, blocked.length)}.`,
						`Blocked today: ${list(blocked, blocked.length)}.`,
					)
				: OK;
		},
		assets: robotsAssets,
	},
	{
		id: "tech-robots-txt",
		category: "technical",
		title: t("Publier un fichier robots.txt", "Publish a robots.txt File"),
		why: t(
			"Il dit clairement aux robots ce qu’ils peuvent lire et où trouver vos pages.",
			"It tells crawlers clearly what they may read and where your pages are.",
		),
		condition: t("Aucun robots.txt trouvé à la racine du site.", "No robots.txt found at the site root."),
		action: t(
			"Déposer le fichier robots.txt fourni à la racine du site.",
			"Upload the provided robots.txt to the site root.",
		),
		impact: "low",
		effort: "low",
		delay: "days",
		sources: ["google-sitemaps", "bing-guidelines"],
		service: "technical",
		evaluate: auditRule("robots-txt", "Pas de robots.txt.", "No robots.txt."),
		assets: robotsAssets,
	},
	{
		id: "tech-sitemap",
		category: "technical",
		title: t("Publier un plan du site (sitemap)", "Publish a Sitemap"),
		why: t(
			"Les moteurs découvrent toutes vos pages, et les nouvelles plus vite.",
			"Engines discover all your pages, and new ones faster.",
		),
		condition: t("Aucun sitemap XML trouvé.", "No XML sitemap found."),
		action: t(
			"Activer le sitemap de votre CMS (Yoast, Rank Math, Wix, Shopify le font) et l’annoncer dans robots.txt, Search Console et Bing.",
			"Turn on your CMS sitemap (Yoast, Rank Math, Wix, Shopify do it) and list it in robots.txt, Search Console and Bing.",
		),
		impact: "medium",
		effort: "low",
		delay: "days",
		sources: ["google-sitemaps", "bing-guidelines"],
		service: "technical",
		evaluate: auditRule("sitemap", "Pas de sitemap XML.", "No XML sitemap."),
		assets: robotsAssets,
	},
	{
		id: "tech-llms-txt",
		category: "technical",
		title: t("Publier un llms.txt complet", "Publish a Complete llms.txt"),
		why: t(
			"Un résumé de votre site et de vos pages clés, que certains assistants lisent directement.",
			"A summary of your site and key pages that some assistants read directly.",
		),
		condition: t("Pas de /llms.txt sur le site.", "No /llms.txt on the site."),
		action: t("Déposer le llms.txt fourni à la racine du site.", "Upload the provided llms.txt to the site root."),
		impact: "low",
		effort: "low",
		delay: "weeks",
		sources: ["llmstxt", "google-ai-features"],
		service: "technical",
		evaluate: auditRule("llms-txt", "Pas de llms.txt.", "No llms.txt."),
		assets: llmsAssets,
	},
	{
		id: "tech-server-rendered",
		category: "technical",
		title: t("Rendre le texte lisible sans JavaScript", "Make Text Readable Without JavaScript"),
		why: t(
			"La plupart des robots IA n’exécutent pas JavaScript : une page vide pour eux n’existe pas.",
			"Most AI crawlers don't run JavaScript: a page that looks empty to them doesn't exist.",
		),
		condition: t(
			"Moins de 150 mots lisibles sans JavaScript sur l’accueil.",
			"Fewer than 150 words readable without JavaScript on the homepage.",
		),
		action: t(
			"Activer le rendu côté serveur ou le pré-rendu des pages (SSR, génération statique).",
			"Turn on server-side rendering or pre-rendering (SSR, static generation).",
		),
		impact: "high",
		effort: "high",
		delay: "weeks",
		sources: ["google-javascript", "google-ai-features"],
		service: "technical",
		evaluate: auditRule(
			"server-rendered",
			"Texte peu lisible sans JavaScript.",
			"Little text readable without JavaScript.",
		),
	},
	{
		id: "tech-https",
		category: "technical",
		title: t("Passer tout le site en HTTPS", "Move the Whole Site to HTTPS"),
		why: t(
			"Un site non sécurisé inspire moins confiance aux moteurs comme aux visiteurs.",
			"An insecure site earns less trust from engines and visitors alike.",
		),
		condition: t("Le site ne répond pas en HTTPS.", "The site doesn't answer over HTTPS."),
		action: t(
			"Installer un certificat (gratuit chez la plupart des hébergeurs) et rediriger HTTP vers HTTPS.",
			"Install a certificate (free at most hosts) and redirect HTTP to HTTPS.",
		),
		impact: "medium",
		effort: "medium",
		delay: "weeks",
		sources: ["bing-guidelines"],
		service: "technical",
		evaluate: auditRule("https", "Site sans HTTPS.", "Site without HTTPS."),
	},
	{
		id: "tech-indexable",
		category: "technical",
		title: t("Retirer le « noindex » de l’accueil", "Remove “noindex” From the Homepage"),
		why: t(
			"Une page marquée noindex est exclue de Google et Bing, donc des IA qui s’appuient sur eux.",
			"A noindex page is excluded from Google and Bing, so from the AI built on them.",
		),
		condition: t("L’accueil porte une consigne noindex.", "The homepage carries a noindex directive."),
		action: t(
			"Retirer noindex de la balise robots (souvent une case « décourager les moteurs » dans WordPress).",
			"Remove noindex from the robots tag (often a “discourage search engines” box in WordPress).",
		),
		impact: "high",
		effort: "low",
		delay: "days",
		sources: ["google-ai-features", "bing-guidelines"],
		service: "technical",
		evaluate: auditRule("indexable", "L’accueil est en noindex.", "The homepage is noindex."),
	},
	{
		id: "tech-canonical",
		category: "technical",
		title: t("Déclarer l’adresse canonique des pages", "Declare Canonical URLs"),
		why: t(
			"Évite que les moteurs hésitent entre plusieurs versions d’une même page.",
			"Stops engines hesitating between several versions of a page.",
		),
		condition: t(
			"Balise canonical absente ou incohérente sur l’accueil.",
			"Canonical tag missing or inconsistent on the homepage.",
		),
		action: t(
			'Ajouter <link rel="canonical"> (fait par les extensions SEO).',
			'Add <link rel="canonical"> (SEO plugins do it).',
		),
		impact: "low",
		effort: "low",
		delay: "weeks",
		sources: ["bing-guidelines"],
		service: "technical",
		evaluate: auditRule("canonical", "Canonical à corriger.", "Canonical to fix."),
	},
	{
		id: "tech-hreflang",
		category: "technical",
		title: t("Relier les versions linguistiques (hreflang)", "Link Language Versions (hreflang)"),
		why: t(
			"Chaque marché reçoit la bonne langue, et les IA citent la bonne version.",
			"Each market gets the right language, and AI cites the right version.",
		),
		condition: t(
			"Le site a plusieurs langues sans hreflang correct.",
			"The site has several languages without correct hreflang.",
		),
		action: t(
			"Déclarer hreflang pour chaque version (extension multilingue ou balises).",
			"Declare hreflang for each version (multilingual plugin or tags).",
		),
		impact: "low",
		effort: "medium",
		delay: "weeks",
		sources: ["bing-guidelines"],
		service: "technical",
		evaluate: auditRule("hreflang", "hreflang à corriger.", "hreflang to fix."),
	},
	{
		id: "tech-broken-links",
		category: "technical",
		title: t("Réparer les liens cassés", "Fix Broken Links"),
		why: t(
			"Les liens morts gaspillent l’exploration et donnent une image négligée.",
			"Dead links waste crawling and look neglected.",
		),
		condition: t("Liens internes en erreur depuis l’accueil.", "Internal links failing from the homepage."),
		action: t(
			"Corriger ou rediriger (301) chaque lien listé dans l’Audit technique.",
			"Fix or redirect (301) each link listed in the Technical Audit.",
		),
		impact: "low",
		effort: "low",
		delay: "weeks",
		sources: ["bing-guidelines"],
		service: "technical",
		evaluate: auditRule("broken-links", "Liens cassés trouvés.", "Broken links found."),
	},
	{
		id: "tech-page-speed",
		category: "technical",
		title: t("Accélérer le site sur mobile", "Speed Up the Site on Mobile"),
		why: t(
			"Un site lent est moins bien exploré et moins bien classé.",
			"A slow site is crawled less and ranked lower.",
		),
		condition: t("Score PageSpeed mobile insuffisant.", "Low mobile PageSpeed score."),
		action: t(
			"Compresser les images, activer le cache, retirer les scripts inutiles.",
			"Compress images, turn on caching, remove unneeded scripts.",
		),
		impact: "medium",
		effort: "high",
		delay: "weeks",
		sources: ["google-ai-features"],
		service: "technical",
		evaluate: auditRule("page-speed", "Site lent sur mobile.", "Slow site on mobile."),
	},
	{
		id: "tech-open-graph",
		category: "technical",
		title: t("Ajouter les balises Open Graph", "Add Open Graph Tags"),
		why: t(
			"Titre, description et image propres quand votre site est partagé ou résumé.",
			"A clean title, description and image when your site is shared or summarized.",
		),
		condition: t(
			"Balises og:title / og:description absentes de l’accueil.",
			"og:title / og:description missing on the homepage.",
		),
		action: t(
			"Coller le bloc fourni dans <head> (ou le remplir dans l’extension SEO).",
			"Paste the provided block in <head> (or fill it in your SEO plugin).",
		),
		impact: "low",
		effort: "low",
		delay: "days",
		sources: ["open-graph"],
		service: "technical",
		evaluate: auditRule("open-graph", "Open Graph incomplet.", "Incomplete Open Graph."),
		assets: openGraphAssets,
	},
	{
		id: "tech-markdown-version",
		category: "technical",
		title: t("Proposer une version texte des pages clés", "Offer Plain-Text Versions of Key Pages"),
		why: t(
			"Une version Markdown sans menu ni publicité est plus simple à lire pour un agent IA.",
			"A Markdown version without menus or ads is easier for an AI agent to read.",
		),
		condition: t(
			"Aucune version .md des pages listées dans llms.txt.",
			"No .md version of the pages listed in llms.txt.",
		),
		action: t(
			"Publier une version .md des pages clés et la lier dans llms.txt.",
			"Publish a .md version of key pages and link it in llms.txt.",
		),
		impact: "low",
		effort: "medium",
		delay: "months",
		sources: ["llmstxt"],
		dependsOn: ["tech-llms-txt"],
		service: "technical",
		evaluate: auditRule("markdown-version", "Pas de version Markdown.", "No Markdown version."),
	},
	{
		id: "tech-unindexed-pages",
		category: "technical",
		title: t("Faire indexer vos pages clés", "Get Your Key Pages Indexed"),
		why: t(
			"Une page absente de Google ou Bing n’apparaît pas dans AI Overviews, Copilot ni ChatGPT.",
			"A page missing from Google or Bing won't show in AI Overviews, Copilot or ChatGPT.",
		),
		condition: t(
			"Pages clés non indexées d’après Search Console ou Bing.",
			"Key pages not indexed according to Search Console or Bing.",
		),
		action: t(
			"Corriger la cause, puis demander l’indexation dans Search Console et soumettre via IndexNow.",
			"Fix the cause, then request indexing in Search Console and submit via IndexNow.",
		),
		impact: "high",
		effort: "low",
		delay: "weeks",
		sources: ["google-ai-features", "indexnow", "bing-guidelines"],
		service: "technical",
		evaluate: (signals) =>
			signals.unindexedPages.length
				? hit(
						`${signals.unindexedPages.length} page(s) non indexée(s), dont ${list(signals.unindexedPages)}.`,
						`${signals.unindexedPages.length} page(s) not indexed, including ${list(signals.unindexedPages)}.`,
					)
				: okIf(signals.connections.searchConsole || signals.connections.bing),
	},
	{
		id: "tech-indexnow",
		category: "technical",
		title: t("Activer IndexNow", "Turn On IndexNow"),
		why: t(
			"Bing (donc Copilot et ChatGPT) apprend vos nouvelles pages en minutes, pas en semaines.",
			"Bing (so Copilot and ChatGPT) learns about new pages in minutes, not weeks.",
		),
		condition: t("IndexNow n’est pas activé dans Référencement.", "IndexNow isn't on in Search Engines."),
		action: t(
			"Activer IndexNow dans Référencement (un clic avec l’extension WordPress Mentazia).",
			"Turn on IndexNow in Search Engines (one click with the Mentazia WordPress plugin).",
		),
		impact: "medium",
		effort: "low",
		delay: "days",
		sources: ["indexnow", "bing-guidelines"],
		service: "technical",
		evaluate: (signals) => (signals.connections.indexNow ? OK : hit("IndexNow désactivé.", "IndexNow off.")),
	},
	{
		id: "tech-meta-pages",
		category: "technical",
		title: t("Écrire titre et description de chaque page clé", "Write a Title and Description for Each Key Page"),
		why: t(
			"C’est souvent le premier texte que lisent moteurs et assistants pour comprendre une page.",
			"It's often the first text engines and assistants read to understand a page.",
		),
		condition: t(
			"Pages lues sans balise <title> ou sans meta description.",
			"Pages read without a <title> or meta description.",
		),
		action: t(
			"Coller les titres et descriptions proposés, repris du texte de chaque page.",
			"Paste the proposed titles and descriptions, taken from each page's text.",
		),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["google-title-snippets"],
		service: "page-update",
		evaluate: siteRule((signals) => {
			const missing = (signals.site?.pages ?? []).filter((page) => !page.title || !page.metaDescription);
			return missing.length
				? hit(
						`${missing.length} page(s) sans titre ou description.`,
						`${missing.length} page(s) without a title or description.`,
					)
				: OK;
		}),
		assets: metaAssets,
	},
	{
		id: "tech-h1",
		category: "technical",
		title: t("Un seul titre principal (H1) par page", "One Main Heading (H1) per Page"),
		why: t(
			"Le H1 dit de quoi parle la page ; zéro ou plusieurs brouillent le message.",
			"The H1 says what the page is about; none or several blur it.",
		),
		condition: t("Pages lues avec zéro ou plusieurs H1.", "Pages read with zero or several H1s."),
		action: t(
			"Garder un H1 clair par page, les autres titres en H2/H3.",
			"Keep one clear H1 per page, other headings as H2/H3.",
		),
		impact: "low",
		effort: "low",
		delay: "weeks",
		sources: ["google-title-snippets"],
		service: "page-update",
		evaluate: siteRule((signals) => {
			const wrong = (signals.site?.pages ?? []).filter((page) => page.h1.length !== SINGLE_H1);
			return wrong.length ? hit(`${wrong.length} page(s) concernée(s).`, `${wrong.length} page(s) affected.`) : OK;
		}),
	},
	{
		id: "tech-image-alt",
		category: "technical",
		title: t("Décrire les images (texte alternatif)", "Describe Images (Alt Text)"),
		why: t(
			"Les IA ne voient pas vos images : le texte alternatif leur dit ce qu’elles montrent.",
			"AI can't see your images: alt text tells it what they show.",
		),
		condition: t(
			"Plus de 3 images sans attribut alt sur les pages lues.",
			"More than 3 images without alt on the pages read.",
		),
		action: t(
			"Ajouter une description courte et factuelle à chaque image utile.",
			"Add a short, factual description to each meaningful image.",
		),
		impact: "low",
		effort: "low",
		delay: "weeks",
		sources: ["google-ai-features"],
		service: "page-update",
		evaluate: siteRule((signals) => {
			const count = (signals.site?.pages ?? []).reduce((sum, page) => sum + page.imagesWithoutAlt, 0);
			return count > IMAGES_WITHOUT_ALT
				? hit(`${count} images sans texte alternatif.`, `${count} images without alt text.`)
				: OK;
		}),
	},
	{
		id: "tech-website-jsonld",
		category: "technical",
		title: t("Déclarer le site (WebSite)", "Declare the Site (WebSite)"),
		why: t(
			"Donne aux moteurs le nom officiel du site et le relie à votre organisation.",
			"Gives engines the site's official name and ties it to your organization.",
		),
		condition: t("Aucune donnée structurée WebSite.", "No WebSite structured data."),
		action: t(
			"Coller le JSON-LD WebSite fourni dans <head> de l’accueil.",
			"Paste the provided WebSite JSON-LD in the homepage <head>.",
		),
		impact: "low",
		effort: "low",
		delay: "weeks",
		sources: ["schema-org", "google-structured-data"],
		service: "technical",
		evaluate: siteRule((signals) => (hasJsonLd(signals, "WebSite") ? OK : hit("Pas de WebSite.", "No WebSite."))),
		assets: websiteJsonLdAssets,
	},
	{
		id: "tech-breadcrumb-jsonld",
		category: "technical",
		title: t("Ajouter le fil d’Ariane structuré", "Add Structured Breadcrumbs"),
		why: t(
			"Montre où se situe chaque page dans votre site et clarifie sa thématique.",
			"Shows where each page sits in your site and clarifies its topic.",
		),
		condition: t("Pages intérieures sans BreadcrumbList.", "Inner pages without BreadcrumbList."),
		action: t(
			"Coller le JSON-LD BreadcrumbList fourni sur chaque page (ou l’activer dans l’extension SEO).",
			"Paste the provided BreadcrumbList JSON-LD on each page (or turn it on in your SEO plugin).",
		),
		impact: "low",
		effort: "low",
		delay: "weeks",
		sources: ["google-breadcrumb", "schema-org"],
		service: "technical",
		evaluate: siteRule((signals) => {
			const missing = (signals.site?.pages ?? []).filter(
				(page) => page.kind !== "home" && !page.jsonLdTypes.includes("BreadcrumbList"),
			);
			return missing.length
				? hit(`${missing.length} page(s) sans fil d’Ariane.`, `${missing.length} page(s) without breadcrumbs.`)
				: OK;
		}),
		assets: breadcrumbAssets,
	},
	{
		id: "tech-article-jsonld",
		category: "technical",
		title: t("Baliser les articles (Article)", "Mark Up Articles (Article)"),
		why: t(
			"Titre, auteur et dates explicites aident les IA à juger la fraîcheur et la fiabilité.",
			"Explicit headline, author and dates help AI judge freshness and reliability.",
		),
		condition: t("Articles sans données structurées Article.", "Articles without Article structured data."),
		action: t(
			"Coller le JSON-LD Article fourni, compléter auteur et dates.",
			"Paste the provided Article JSON-LD, complete author and dates.",
		),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["google-article", "schema-org"],
		service: "technical",
		evaluate: siteRule((signals) => {
			if (!pagesOf(signals, "article").length) return NA;
			const missing = articlesWithoutMarkup(signals);
			return missing.length
				? hit(`${missing.length} article(s) sans balisage.`, `${missing.length} article(s) without markup.`)
				: OK;
		}),
		assets: articleAssets,
	},
];

// ── Content ────────────────────────────────────────────────────────────────

const content: Recommendation[] = [
	{
		id: "content-answer-pages",
		category: "content",
		title: t("Écrire une page de réponse pour chaque question perdue", "Write an Answer Page for Each Lost Question"),
		why: t(
			"Là où les IA citent vos concurrents et pas vous, il manque une page qui répond directement.",
			"Where AI names competitors and not you, a page that answers directly is missing.",
		),
		condition: t(
			"Questions où un concurrent est cité dans au moins 25 % des réponses et vous dans 25 % au plus.",
			"Questions where a competitor is named in at least 25% of answers and you in 25% at most.",
		),
		action: t(
			"Publier une page par question : réponse en 2–3 phrases en tête, sections, chiffres sourcés, FAQ.",
			"Publish one page per question: 2–3 sentence answer up top, sections, sourced figures, FAQ.",
		),
		impact: "high",
		effort: "medium",
		delay: "months",
		sources: ["princeton", "google-ai-features", "google-helpful-content"],
		service: "page",
		evaluate: (signals) => {
			if (!signals.prompts.length) return UNKNOWN;
			const share = gapShare(signals);
			const rows = gapsOfShape(signals, "answer", "howto");
			return rows.length
				? hit(
						`Absente sur ${share.percent} % des questions où un concurrent est cité (${share.gaps} sur ${share.contested}).`,
						`Missing on ${share.percent}% of the questions where a competitor is named (${share.gaps} of ${share.contested}).`,
						ids(rows),
					)
				: OK;
		},
		assets: answerPageAssets,
	},
	{
		id: "content-comparison-pages",
		category: "content",
		title: t("Publier des comparatifs « vous vs concurrent »", "Publish “You vs Competitor” Comparisons"),
		why: t(
			"Les assistants répondent aux « X ou Y ? » avec les pages qui comparent ; sans la vôtre, ils citent celle des autres.",
			"Assistants answer “X or Y?” from pages that compare; without yours, they cite others'.",
		),
		condition: t(
			"Questions comparatives perdues, ou aucune page comparative face au concurrent le plus cité.",
			"Lost comparison questions, or no comparison page against the most-named competitor.",
		),
		action: t(
			"Publier une page comparative factuelle avec tableau de critères et sources.",
			"Publish a factual comparison page with a criteria table and sources.",
		),
		impact: "high",
		effort: "medium",
		delay: "months",
		sources: ["princeton", "google-helpful-content"],
		service: "page",
		evaluate: (signals) => {
			const rows = gapsOfShape(signals, "comparison");
			if (rows.length)
				return hit(
					`${rows.length} question(s) comparative(s) perdue(s).`,
					`${rows.length} lost comparison question(s).`,
					ids(rows),
				);
			if (!signals.site) return UNKNOWN;
			const rivals = signals.prompts.some((row) => row.competitors.length);
			return rivals && !hasPage(signals, "comparison")
				? hit("Aucune page comparative sur le site.", "No comparison page on the site.")
				: OK;
		},
		assets: comparisonAssets,
	},
	{
		id: "content-best-of-local",
		category: "content",
		title: t("Répondre aux « meilleur … à [ville] »", "Answer “Best … in [City]”"),
		why: t(
			"Ces questions décident des achats ; les IA y citent des listes et des guides.",
			"These questions drive purchases; AI answers them with lists and guides.",
		),
		condition: t(
			"Questions « meilleur / top / recommandez » où vous êtes absente.",
			"“Best / top / recommend” questions where you're missing.",
		),
		action: t(
			"Publier un guide honnête des critères de choix, avec votre offre située parmi les options.",
			"Publish an honest guide to choosing, with your offer placed among the options.",
		),
		impact: "high",
		effort: "medium",
		delay: "months",
		sources: ["google-helpful-content", "princeton"],
		service: "page",
		evaluate: (signals) => {
			if (!signals.prompts.length) return UNKNOWN;
			const rows = gapsOfShape(signals, "best");
			return rows.length
				? hit(
						`${rows.length} question(s) « meilleur … » perdue(s).`,
						`${rows.length} lost “best …” question(s).`,
						ids(rows),
					)
				: OK;
		},
		assets: bestOfAssets,
	},
	{
		id: "content-pricing-page",
		category: "content",
		title: t("Publier une page tarifs", "Publish a Pricing Page"),
		why: t(
			"Sans prix publics, les IA répondent « sur devis » ou citent les prix d’un concurrent.",
			"Without public prices, AI says “on quote” or cites a competitor's prices.",
		),
		condition: t("Aucune page tarifs trouvée.", "No pricing page found."),
		action: t(
			"Publier vos prix (ou fourchettes) et ce qu’ils incluent, en texte et en tableau.",
			"Publish your prices (or ranges) and what they include, as text and a table.",
		),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["google-helpful-content"],
		dependsOn: ["entity-reference-facts"],
		service: "page",
		evaluate: siteRule((signals) =>
			hasPage(signals, "pricing") ? OK : hit("Page tarifs absente.", "No pricing page."),
		),
		assets: pricingAssets,
	},
	{
		id: "content-about-entity",
		category: "content",
		title: t("Créer une page À propos orientée entité", "Create an Entity-Focused About Page"),
		why: t(
			"Les IA y vérifient qui vous êtes : nom légal, date, lieu, dirigeants, profils officiels.",
			"AI checks who you are there: legal name, date, place, leaders, official profiles.",
		),
		condition: t("Aucune page À propos trouvée.", "No About page found."),
		action: t(
			"Publier la page fournie, avec les faits de référence et les liens vers vos profils.",
			"Publish the provided page, with reference facts and links to your profiles.",
		),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["google-organization", "google-helpful-content"],
		dependsOn: ["entity-reference-facts"],
		service: "page",
		evaluate: siteRule((signals) => (hasPage(signals, "about") ? OK : hit("Page À propos absente.", "No About page."))),
		assets: aboutAssets,
	},
	{
		id: "content-faq-page",
		category: "content",
		title: t("Publier une page FAQ", "Publish an FAQ Page"),
		why: t(
			"Des questions-réponses courtes sont le format le plus facile à reprendre pour une IA.",
			"Short questions and answers are the easiest format for AI to reuse.",
		),
		condition: t("Ni page FAQ ni données FAQPage sur le site.", "Neither an FAQ page nor FAQPage data on the site."),
		action: t(
			"Publier la FAQ fournie : questions réellement posées, réponses vérifiées.",
			"Publish the provided FAQ: questions people really ask, verified answers.",
		),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["princeton", "google-faq-howto-changes", "schema-org"],
		service: "page",
		evaluate: siteRule((signals) =>
			hasPage(signals, "faq") || hasJsonLd(signals, "FAQPage")
				? OK
				: hit("Pas de FAQ ni de FAQPage.", "No FAQ and no FAQPage."),
		),
		assets: faqPageAssets,
	},
	{
		id: "content-faq-blocks",
		category: "content",
		title: t("Ajouter une FAQ aux pages clés", "Add an FAQ to Key Pages"),
		why: t(
			"Chaque page répond alors aux questions précises que les clients posent aux IA.",
			"Each page then answers the precise questions customers ask AI.",
		),
		condition: t(
			"Pages d’accueil, services, produits ou tarifs sans bloc FAQ.",
			"Home, service, product or pricing pages without an FAQ block.",
		),
		action: t(
			"Coller le bloc FAQ fourni en bas de chaque page, avec son FAQPage.",
			"Paste the provided FAQ block at the bottom of each page, with its FAQPage.",
		),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["princeton", "schema-org", "google-faq-howto-changes"],
		service: "page-update",
		evaluate: siteRule((signals) => {
			const pages = pagesWithoutFaq(signals);
			return pages.length
				? hit(`${pages.length} page(s) clé(s) sans FAQ.`, `${pages.length} key page(s) without an FAQ.`)
				: OK;
		}),
		assets: faqBlockAssets,
	},
	{
		id: "content-glossary",
		category: "content",
		title: t("Publier un glossaire de votre métier", "Publish a Glossary of Your Trade"),
		why: t(
			"Les « c’est quoi … ? » sont fréquents ; la marque qui définit les termes est citée.",
			"“What is …?” questions are common; the brand that defines the terms gets cited.",
		),
		condition: t(
			"Questions de définition suivies ou cherchées par les IA, et pas de glossaire.",
			"Definition questions tracked or searched by AI, and no glossary.",
		),
		action: t(
			"Publier un glossaire : une définition courte par terme, liée à vos pages.",
			"Publish a glossary: one short definition per term, linked to your pages.",
		),
		impact: "low",
		effort: "medium",
		delay: "months",
		sources: ["google-helpful-content"],
		service: "page",
		evaluate: (signals) => {
			const questions = definitionQuestions(signals);
			if (!questions.length) return NA;
			if (!signals.site) return UNKNOWN;
			return hasPage(signals, "glossary")
				? OK
				: hit(`${questions.length} question(s) de définition.`, `${questions.length} definition question(s).`);
		},
		assets: glossaryAssets,
	},
	{
		id: "content-update-dates",
		category: "content",
		title: t("Afficher la date de mise à jour", "Show the Update Date"),
		why: t(
			"Les IA privilégient l’information récente ; sans date, elles ne peuvent pas en juger.",
			"AI favors recent information; without a date, it can't tell.",
		),
		condition: t(
			"Contenus sans date de mise à jour visible ni dateModified.",
			"Content without a visible update date or dateModified.",
		),
		action: t(
			"Afficher « Mis à jour le … » et renseigner dateModified, à chaque révision réelle.",
			"Show “Updated on …” and set dateModified at each real review.",
		),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["google-ai-features", "google-article"],
		service: "page-update",
		evaluate: siteRule((signals) => {
			const pages = pagesWithout(
				signals,
				(page) => page.hasDateModified,
				"article",
				"service",
				"product",
				"pricing",
				"faq",
			);
			return pages.length
				? hit(`${pages.length} contenu(s) sans date.`, `${pages.length} item(s) without a date.`)
				: OK;
		}),
		assets: datesAssets,
	},
	{
		id: "content-statistics",
		category: "content",
		title: t("Ajouter des statistiques sourcées", "Add Sourced Statistics"),
		why: t(
			"Selon l’étude GEO de Princeton, ajouter des chiffres est l’un des leviers les plus efficaces.",
			"Per Princeton's GEO study, adding figures is one of the most effective levers.",
		),
		condition: t("Pages clés sans aucun chiffre en pourcentage.", "Key pages without a single percentage figure."),
		action: t(
			"Ajouter 2–3 statistiques précises, chacune avec sa source et sa date.",
			"Add 2–3 precise statistics, each with its source and date.",
		),
		impact: "high",
		effort: "medium",
		delay: "weeks",
		sources: ["princeton"],
		service: "page-update",
		evaluate: siteRule((signals) => {
			const pages = pagesWithout(signals, (page) => page.statistics > 0);
			return pages.length
				? hit(`${pages.length} page(s) sans statistique.`, `${pages.length} page(s) without statistics.`)
				: OK;
		}),
		assets: statisticsAssets,
	},
	{
		id: "content-cite-sources",
		category: "content",
		title: t("Citer vos sources", "Cite Your Sources"),
		why: t(
			"Un contenu qui renvoie à des sources fiables est jugé plus crédible et plus souvent repris.",
			"Content that links to reliable sources is judged more credible and reused more.",
		),
		condition: t(
			"Articles et pages de service sans aucun lien vers une source externe.",
			"Articles and service pages without a single external source link.",
		),
		action: t(
			"Ajouter une section « Sources » avec liens vers études, organismes publics, presse.",
			"Add a “Sources” section linking to studies, public bodies, press.",
		),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["princeton", "google-helpful-content"],
		service: "page-update",
		evaluate: siteRule((signals) => {
			const pages = pagesWithout(
				signals,
				(page) => page.outboundLinks > 0,
				"article",
				"service",
				"product",
				"comparison",
			);
			return pages.length
				? hit(`${pages.length} page(s) sans source.`, `${pages.length} page(s) without sources.`)
				: OK;
		}),
		assets: sourcesAssets,
	},
	{
		id: "content-quotations",
		category: "content",
		title: t("Ajouter des citations d’experts", "Add Expert Quotes"),
		why: t(
			"L’étude de Princeton mesure un gain net de visibilité avec des citations attribuées.",
			"Princeton's study measured a clear visibility gain from attributed quotes.",
		),
		condition: t(
			"Articles et services sans citation (blockquote).",
			"Articles and services without a quote (blockquote).",
		),
		action: t(
			"Ajouter une citation réelle, attribuée par nom et fonction.",
			"Add a real quote, attributed by name and title.",
		),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["princeton"],
		service: "page-update",
		evaluate: siteRule((signals) => {
			const pages = pagesWithout(signals, (page) => page.quotations > 0, "article", "service");
			return pages.length
				? hit(`${pages.length} page(s) sans citation.`, `${pages.length} page(s) without quotes.`)
				: OK;
		}),
		assets: quotationAssets,
	},
	{
		id: "content-comparison-tables",
		category: "content",
		title: t("Résumer offres et critères en tableau", "Summarize Offers and Criteria in Tables"),
		why: t(
			"Les assistants reprennent volontiers un tableau clair de prix ou de critères.",
			"Assistants readily reuse a clear table of prices or criteria.",
		),
		condition: t(
			"Pages tarifs, comparatifs, services ou produits sans tableau.",
			"Pricing, comparison, service or product pages without a table.",
		),
		action: t(
			"Ajouter un tableau HTML (pas une image) des offres ou critères.",
			"Add an HTML table (not an image) of offers or criteria.",
		),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["google-helpful-content"],
		service: "page-update",
		evaluate: siteRule((signals) => {
			const pages = pagesWithout(signals, (page) => page.tables > 0, "pricing", "comparison", "service", "product");
			return pages.length
				? hit(`${pages.length} page(s) sans tableau.`, `${pages.length} page(s) without a table.`)
				: NA;
		}),
		assets: tableAssets,
	},
	{
		id: "content-thin-pages",
		category: "content",
		title: t("Étoffer les pages trop courtes", "Expand Thin Pages"),
		why: t(
			"Une page de quelques lignes ne répond à aucune question précise.",
			"A few-line page answers no specific question.",
		),
		condition: t(`Pages clés de moins de ${THIN_WORDS} mots.`, `Key pages under ${THIN_WORDS} words.`),
		action: t(
			"Compléter avec les réponses aux questions des clients, exemples et chiffres sourcés.",
			"Expand with answers to customers' questions, examples and sourced figures.",
		),
		impact: "medium",
		effort: "medium",
		delay: "months",
		sources: ["google-helpful-content", "princeton"],
		service: "page-update",
		evaluate: siteRule((signals) => {
			const pages = pagesWithout(signals, (page) => page.words >= THIN_WORDS).filter((page) => page.kind !== "home");
			return pages.length ? hit(`${pages.length} page(s) courte(s).`, `${pages.length} thin page(s).`) : OK;
		}),
		assets: thinAssets,
	},
	{
		id: "content-refresh-cited",
		category: "content",
		title: t("Entretenir les pages que les IA citent déjà", "Maintain the Pages AI Already Cites"),
		why: t(
			"Ce sont vos meilleurs atouts : une page datée ou erronée perd sa place.",
			"They're your best assets: an outdated or wrong page loses its place.",
		),
		condition: t(
			"Pages de votre site citées par les IA ces 60 derniers jours.",
			"Pages of your site cited by AI over the last 60 days.",
		),
		action: t(
			"Vérifier chaque information, ajouter date de mise à jour et FAQ.",
			"Check every statement, add an update date and an FAQ.",
		),
		impact: "medium",
		effort: "medium",
		delay: "weeks",
		sources: ["google-ai-features", "mentazia"],
		service: "page-update",
		evaluate: (signals) =>
			signals.ownCitedPages.length
				? hit(
						`${signals.ownCitedPages.length} page(s) citée(s) par les IA.`,
						`${signals.ownCitedPages.length} page(s) cited by AI.`,
					)
				: NA,
		assets: refreshCitedAssets,
	},
	{
		id: "content-fanout-coverage",
		category: "content",
		title: t("Couvrir les recherches que lancent les IA", "Cover the Searches AI Runs"),
		why: t(
			"Pour répondre, les assistants lancent leurs propres recherches ; vos pages doivent y répondre.",
			"To answer, assistants run their own searches; your pages must answer them.",
		),
		condition: t(
			"Requêtes générées par les IA absentes des titres et intertitres du site.",
			"AI-generated queries missing from the site's titles and headings.",
		),
		action: t(
			"Ajouter ces questions en FAQ ou en sections des pages concernées.",
			"Add these questions as FAQ entries or sections of the relevant pages.",
		),
		impact: "medium",
		effort: "medium",
		delay: "weeks",
		sources: ["google-ai-features", "mentazia"],
		service: "page-update",
		evaluate: (signals) => {
			if (!signals.fanout.length) return NA;
			if (!signals.site) return UNKNOWN;
			const missing = uncoveredSearches(signals);
			return missing.length ? hit(`Non couvertes : ${list(missing)}.`, `Not covered: ${list(missing)}.`) : OK;
		},
		assets: fanoutAssets,
	},
	{
		id: "content-search-questions",
		category: "content",
		title: t("Répondre aux questions de Search Console", "Answer Search Console Questions"),
		why: t(
			"Ce sont des questions réelles où Google vous montre déjà, mais trop bas.",
			"These are real questions where Google already shows you, but too low.",
		),
		condition: t(
			"Requêtes Search Console avec impressions et position au-delà de 10.",
			"Search Console queries with impressions and a position beyond 10.",
		),
		action: t(
			"Répondre à chacune dans une FAQ ou une section dédiée.",
			"Answer each in an FAQ or a dedicated section.",
		),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["google-ai-features"],
		dependsOn: ["measure-search-console"],
		service: "page-update",
		evaluate: (signals) => {
			if (!signals.connections.searchConsole && !signals.connections.bing) return UNKNOWN;
			const questions = weakSearchQuestions(signals);
			return questions.length
				? hit(`${questions.length} requête(s) à travailler.`, `${questions.length} query(ies) to work on.`)
				: OK;
		},
		assets: searchQuestionAssets,
	},
	{
		id: "content-fix-accuracy",
		category: "content",
		title: t("Écrire noir sur blanc les faits que les IA déforment", "State the Facts AI Gets Wrong"),
		why: t(
			"Une IA qui se trompe sur vos prix ou coordonnées fait perdre des clients.",
			"An AI that gets your prices or contact details wrong loses you customers.",
		),
		condition: t("Erreurs ouvertes sur la page Exactitude.", "Open errors on the Accuracy page."),
		action: t(
			"Écrire la valeur exacte, en texte, sur la page À propos, la page concernée et le pied de page.",
			"State the exact value, as text, on the About page, the relevant page and the footer.",
		),
		impact: "high",
		effort: "low",
		delay: "weeks",
		sources: ["google-ai-features", "mentazia"],
		service: "correction",
		evaluate: (signals) =>
			signals.accuracyErrors.length
				? hit(
						`${signals.accuracyErrors.length} erreur(s) : ${list(signals.accuracyErrors.map((error) => error.factLabel))}.`,
						`${signals.accuracyErrors.length} error(s): ${list(signals.accuracyErrors.map((error) => error.factLabel))}.`,
					)
				: OK,
		assets: accuracyAssets,
	},
	{
		id: "content-language",
		category: "content",
		title: t("Déclarer la bonne langue", "Declare the Right Language"),
		why: t(
			"Une langue mal déclarée peut faire écarter vos pages des réponses de votre marché.",
			"A wrongly declared language can keep your pages out of your market's answers.",
		),
		condition: t(
			"Attribut lang de l’accueil absent ou différent de la langue du marché.",
			"Homepage lang attribute missing or different from the market language.",
		),
		action: t("Corriger <html lang> (réglage de langue du CMS).", "Fix <html lang> (the CMS language setting)."),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["bing-guidelines"],
		service: "technical",
		evaluate: siteRule((signals) => {
			const home = pagesOf(signals, "home")[0];
			if (!home) return UNKNOWN;
			return home.lang.startsWith(signals.brand.marketLanguage ?? signals.brand.language)
				? OK
				: hit(`lang="${home.lang || "—"}".`, `lang="${home.lang || "—"}".`);
		}),
	},
	{
		id: "content-author-bios",
		category: "content",
		title: t("Signer les contenus avec des auteurs présentés", "Sign Content With Introduced Authors"),
		why: t(
			"Un auteur identifié et compétent rend le contenu plus fiable aux yeux des moteurs.",
			"An identified, qualified author makes content more trustworthy to engines.",
		),
		condition: t("Articles sans auteur ni biographie.", "Articles without an author or bio."),
		action: t(
			"Afficher l’auteur, une courte bio et une page auteur, avec le balisage Person.",
			"Show the author, a short bio and an author page, with Person markup.",
		),
		impact: "medium",
		effort: "medium",
		delay: "months",
		sources: ["google-helpful-content", "google-article"],
		service: "page-update",
		evaluate: siteRule((signals) => {
			const articles = pagesOf(signals, "article");
			if (!articles.length) return NA;
			const unsigned = articles.filter((page) => !page.hasAuthor);
			return unsigned.length
				? hit(`${unsigned.length} article(s) sans auteur.`, `${unsigned.length} article(s) without an author.`)
				: OK;
		}),
		assets: peopleAssets,
	},
	{
		id: "content-question-headings",
		category: "content",
		title: t("Formuler les intertitres en questions", "Phrase Headings as Questions"),
		why: t(
			"Les IA cherchent une phrase qui répond à la question : l’intertitre la leur désigne.",
			"AI looks for a sentence that answers the question: the heading points it out.",
		),
		condition: t(
			"Pages de contenu sans aucun intertitre en question.",
			"Content pages without a single question heading.",
		),
		action: t(
			"Reprendre les questions des clients en H2 et répondre dès la première phrase.",
			"Use customers' questions as H2s and answer in the first sentence.",
		),
		impact: "low",
		effort: "low",
		delay: "weeks",
		sources: ["princeton", "google-helpful-content"],
		service: "page-update",
		evaluate: siteRule((signals) => {
			const pages = contentPages(signals).filter((page) => !page.questionHeadings && page.kind !== "home");
			return pages.length ? hit(`${pages.length} page(s) concernée(s).`, `${pages.length} page(s) affected.`) : OK;
		}),
		assets: questionHeadingAssets,
	},
	{
		id: "content-press-page",
		category: "content",
		title: t("Ouvrir un espace presse", "Open a Press Room"),
		why: t(
			"Journalistes et IA y trouvent les faits officiels, prêts à reprendre.",
			"Journalists and AI find the official facts there, ready to reuse.",
		),
		condition: t("Aucune page presse trouvée.", "No press page found."),
		action: t(
			"Publier la page fournie : faits clés, logos, contact presse.",
			"Publish the provided page: key facts, logos, press contact.",
		),
		impact: "low",
		effort: "low",
		delay: "months",
		sources: ["google-organization"],
		dependsOn: ["entity-reference-facts"],
		service: "page",
		evaluate: siteRule((signals) => (hasPage(signals, "press") ? OK : hit("Pas d’espace presse.", "No press room."))),
		assets: pressPageAssets,
	},
];

// ── Entity ─────────────────────────────────────────────────────────────────

const entity: Recommendation[] = [
	{
		id: "entity-reference-facts",
		category: "entity",
		title: t("Compléter vos faits de référence", "Complete Your Reference Facts"),
		why: t(
			"Tout le kit s’appuie dessus : sans eux, les textes restent « à compléter ».",
			"The whole kit relies on them: without them, texts stay “to complete”.",
		),
		condition: t(
			"Moins de 5 faits, ou nom légal, date, adresse, téléphone ou site manquant.",
			"Fewer than 5 facts, or legal name, date, address, phone or website missing.",
		),
		action: t("Remplir la fiche de faits sur la page Exactitude.", "Fill in the fact sheet on the Accuracy page."),
		impact: "high",
		effort: "low",
		delay: "days",
		sources: ["mentazia"],
		service: "correction",
		evaluate: (signals) => {
			const missing = CORE_FACTS.filter((category) => !fact(signals, category));
			const count = signals.facts.filter((item) => item.value.trim()).length;
			return count < MIN_FACTS || missing.length
				? hit(
						`${count} fait(s) ; manquent : ${list(missing, missing.length) || "—"}.`,
						`${count} fact(s); missing: ${list(missing, missing.length) || "—"}.`,
					)
				: OK;
		},
	},
	{
		id: "entity-organization-jsonld",
		category: "entity",
		title: t("Déclarer votre organisation (Organization)", "Declare Your Organization (Organization)"),
		why: t(
			"C’est la carte d’identité lisible par machine de votre marque : nom, logo, coordonnées, profils.",
			"It's your brand's machine-readable ID card: name, logo, contact, profiles.",
		),
		condition: t(
			"Aucune donnée structurée Organization sur les pages lues.",
			"No Organization structured data on the pages read.",
		),
		action: t(
			"Coller le JSON-LD Organization fourni dans <head> de l’accueil.",
			"Paste the provided Organization JSON-LD in the homepage <head>.",
		),
		impact: "high",
		effort: "low",
		delay: "weeks",
		sources: ["google-organization", "schema-org"],
		dependsOn: ["entity-reference-facts"],
		service: "technical",
		evaluate: siteRule((signals) =>
			hasJsonLd(signals, ...ORGANIZATION_TYPES) ? OK : hit("Pas d’Organization.", "No Organization."),
		),
		assets: organizationAssets,
	},
	{
		id: "entity-sameas",
		category: "entity",
		title: t("Relier vos profils officiels au site", "Link Your Official Profiles to the Site"),
		why: t(
			"Les liens réciproques site ↔ profils prouvent aux IA que ces comptes sont bien les vôtres.",
			"Two-way site ↔ profile links prove to AI these accounts are really yours.",
		),
		condition: t(
			"Moins de 2 profils officiels liés depuis le site.",
			"Fewer than 2 official profiles linked from the site.",
		),
		action: t(
			"Lier LinkedIn, Facebook, etc. depuis le pied de page et dans sameAs.",
			"Link LinkedIn, Facebook, etc. from the footer and in sameAs.",
		),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["google-organization", "schema-org"],
		service: "social",
		evaluate: siteRule((signals) => {
			const links = sameAsLinks(signals);
			return links.length < MIN_PROFILES
				? hit(`${links.length} profil(s) lié(s).`, `${links.length} profile(s) linked.`)
				: OK;
		}),
		assets: socialBioAssets,
	},
	{
		id: "entity-person-jsonld",
		category: "entity",
		title: t("Présenter vos dirigeants (Person)", "Introduce Your Leaders (Person)"),
		why: t(
			"Des personnes réelles et reconnues renforcent la crédibilité de la marque.",
			"Real, recognized people strengthen the brand's credibility.",
		),
		condition: t(
			"Dirigeants dans les faits, sans donnée structurée Person.",
			"Executives in the facts, without Person structured data.",
		),
		action: t(
			"Publier leur bio et coller le JSON-LD Person fourni.",
			"Publish their bios and paste the provided Person JSON-LD.",
		),
		impact: "low",
		effort: "low",
		delay: "months",
		sources: ["google-helpful-content", "schema-org"],
		service: "page-update",
		evaluate: (signals) => {
			if (!factsOf(signals, "executive").length) return NA;
			if (!signals.site) return UNKNOWN;
			return hasJsonLd(signals, "Person") ? OK : hit("Pas de Person.", "No Person.");
		},
		assets: peopleAssets,
	},
	{
		id: "entity-service-jsonld",
		category: "entity",
		title: t("Décrire vos services (Service)", "Describe Your Services (Service)"),
		why: t(
			"Les IA comprennent précisément ce que vous proposez et où.",
			"AI understands precisely what you offer and where.",
		),
		condition: t(
			"Offres dans les faits, sans donnée structurée Service ni Product.",
			"Offers in the facts, without Service or Product structured data.",
		),
		action: t(
			"Coller le JSON-LD Service fourni sur chaque page de service.",
			"Paste the provided Service JSON-LD on each service page.",
		),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["schema-org"],
		service: "technical",
		evaluate: onlyFor(["services", "saas", "local"], (signals) => {
			if (!factsOf(signals, "product").length) return NA;
			if (!signals.site) return UNKNOWN;
			return hasJsonLd(signals, "Service", "Product") ? OK : hit("Pas de Service.", "No Service.");
		}),
		assets: serviceAssets,
	},
	{
		id: "entity-wikidata",
		category: "entity",
		title: t("Créer votre fiche Wikidata", "Create Your Wikidata Item"),
		why: t(
			"Wikidata alimente les graphes de connaissances que consultent moteurs et IA.",
			"Wikidata feeds the knowledge graphs engines and AI consult.",
		),
		condition: t("Aucun élément Wikidata lié au domaine de la marque.", "No Wikidata item tied to the brand's domain."),
		action: t(
			"Vérifier la notoriété, puis importer le brouillon QuickStatements fourni (jamais publié automatiquement).",
			"Check notability, then import the provided QuickStatements draft (never published automatically).",
		),
		impact: "medium",
		effort: "medium",
		delay: "quarter",
		sources: ["wikidata", "quickstatements"],
		dependsOn: ["entity-reference-facts", "entity-organization-jsonld"],
		service: "listing",
		evaluate: (signals) => {
			if (signals.profile.wikidataId || signals.wikidata) return OK;
			return signals.wikidata === false ? hit("Absente de Wikidata.", "Not on Wikidata.") : UNKNOWN;
		},
		assets: wikidataAssets,
	},
	{
		id: "entity-wikipedia",
		category: "entity",
		title: t("Préparer une présence sur Wikipédia", "Prepare for a Wikipedia Presence"),
		why: t(
			"Wikipédia est l’une des sources les plus utilisées par les IA, mais exige une notoriété prouvée.",
			"Wikipedia is one of AI's most used sources, but requires proven notability.",
		),
		condition: t("Pas d’article Wikipédia déclaré.", "No Wikipedia article declared."),
		action: t(
			"Accumuler d’abord des articles de presse indépendants ; ne jamais écrire soi-même son article (conflit d’intérêts), passer par la page de discussion.",
			"First gather independent press coverage; never write your own article (conflict of interest), use the talk page.",
		),
		impact: "medium",
		effort: "high",
		delay: "quarter",
		sources: ["wikipedia-coi"],
		dependsOn: ["offsite-press-release", "entity-wikidata"],
		service: "press",
		evaluate: (signals) => (signals.profile.wikipediaUrl ? OK : hit("Absente de Wikipédia.", "Not on Wikipedia.")),
	},
	{
		id: "entity-social-bios",
		category: "entity",
		title: t("Harmoniser vos bios sur les réseaux", "Align Your Social Media Bios"),
		why: t(
			"Des descriptions identiques partout aident les IA à relier vos profils à la même entité.",
			"Identical descriptions everywhere help AI tie your profiles to one entity.",
		),
		condition: t(
			"Profils sociaux non déclarés ou non liés depuis le site.",
			"Social profiles not declared or not linked from the site.",
		),
		action: t(
			"Copier les bios fournies, au même nom et au même lien, sur chaque réseau.",
			"Copy the provided bios, same name and link, to each network.",
		),
		impact: "low",
		effort: "low",
		delay: "weeks",
		sources: ["google-organization"],
		service: "social",
		evaluate: (signals) =>
			signals.profile.socialProfiles?.length && sameAsLinks(signals).length >= MIN_PROFILES
				? OK
				: hit("Profils à harmoniser.", "Profiles to align."),
		assets: socialBioAssets,
	},
	{
		id: "entity-linkedin",
		category: "entity",
		title: t("Créer ou compléter la page LinkedIn", "Create or Complete the LinkedIn Page"),
		why: t(
			"LinkedIn est très cité par les IA pour décrire une entreprise et ses dirigeants.",
			"LinkedIn is widely cited by AI to describe a company and its leaders.",
		),
		condition: t("Aucun lien LinkedIn trouvé ni déclaré.", "No LinkedIn link found or declared."),
		action: t(
			"Créer la page entreprise, la compléter avec la bio fournie et la lier au site.",
			"Create the company page, fill it with the provided bio and link it to the site.",
		),
		impact: "low",
		effort: "low",
		delay: "weeks",
		sources: ["google-organization"],
		service: "social",
		evaluate: siteRule((signals) =>
			sameAsLinks(signals).some((link) => onDomains(link, ["linkedin.com"]))
				? OK
				: hit("Pas de LinkedIn lié.", "No linked LinkedIn."),
		),
		assets: socialBioAssets,
	},
];

// ── Off-site ───────────────────────────────────────────────────────────────

const offsite: Recommendation[] = [
	{
		id: "offsite-cited-pages",
		category: "offsite",
		title: t("Entrer dans les pages que les IA citent", "Get Into the Pages AI Cites"),
		why: t(
			"Ces pages nourrissent déjà les réponses : y figurer est le gain GEO le plus direct.",
			"These pages already feed the answers: being in them is the most direct GEO win.",
		),
		condition: t(
			"Pages citées par les IA qui nomment vos concurrents mais pas vous.",
			"Pages AI cites that name your competitors but not you.",
		),
		action: t(
			"Contacter chaque site avec le message fourni et une information utile à ajouter.",
			"Contact each site with the provided message and useful information to add.",
		),
		impact: "high",
		effort: "medium",
		delay: "months",
		sources: ["mentazia", "bing-guidelines"],
		service: "listing",
		evaluate: (signals) => {
			const pages = signals.citedSources.filter((page) => page.verdict === "absent" && page.competitors.length);
			return pages.length
				? hit(
						`Absente de ${pages.length} page(s) citée(s), dont ${list(pages.map((page) => page.domain))}.`,
						`Missing from ${pages.length} cited page(s), including ${list(pages.map((page) => page.domain))}.`,
					)
				: okIf(signals.citedSources.length > 0);
		},
		assets: citedPagesOutreach,
	},
	{
		id: "offsite-mentions-link",
		category: "offsite",
		title: t("Transformer les mentions en liens", "Turn Mentions Into Links"),
		why: t(
			"Un lien vers votre site confirme aux moteurs que la mention parle bien de vous.",
			"A link to your site confirms to engines the mention is about you.",
		),
		condition: t("Pages citées par les IA qui vous nomment sans lien.", "Pages AI cites that name you without a link."),
		action: t("Envoyer la demande de lien fournie à chaque site.", "Send the provided link request to each site."),
		impact: "medium",
		effort: "low",
		delay: "months",
		sources: ["mentazia", "bing-guidelines"],
		service: "listing",
		evaluate: (signals) => {
			const pages = signals.citedSources.filter((page) => page.verdict === "mention");
			if (!pages.length) return okIf(signals.citedSources.length > 0);
			return hit(`${pages.length} mention(s) sans lien.`, `${pages.length} mention(s) without a link.`);
		},
		assets: mentionsOutreach,
	},
	{
		id: "offsite-link-gap",
		category: "offsite",
		title: t("Obtenir des liens des sites qui citent vos concurrents", "Win Links From Sites That Cite Competitors"),
		why: t(
			"Ces sites parlent déjà de votre secteur : ils peuvent parler de vous.",
			"These sites already cover your sector: they can cover you.",
		),
		condition: t(
			"Sites qui font un lien vers un concurrent et pas vers vous.",
			"Sites linking to a competitor and not to you.",
		),
		action: t(
			"Proposer un contenu utile ou une information à jour à chacun.",
			"Offer each useful content or up-to-date information.",
		),
		impact: "medium",
		effort: "medium",
		delay: "quarter",
		sources: ["bing-guidelines"],
		service: "listing",
		evaluate: (signals) =>
			signals.linkGap.length
				? hit(
						`${signals.linkGap.length} site(s), dont ${list(signals.linkGap.map((site) => site.domain))}.`,
						`${signals.linkGap.length} site(s), including ${list(signals.linkGap.map((site) => site.domain))}.`,
					)
				: UNKNOWN,
		assets: linkGapOutreach,
	},
	{
		id: "offsite-directories",
		category: "offsite",
		title: t("S’inscrire dans les annuaires que lisent les IA", "Get Listed in the Directories AI Reads"),
		why: t(
			"Des fiches cohérentes multiplient les sources qui confirment qui vous êtes.",
			"Consistent listings multiply the sources confirming who you are.",
		),
		condition: t(
			"Annuaires et cartes cités ou de référence où vous n’êtes pas déclarée.",
			"Cited or reference directories and maps where you're not declared.",
		),
		action: t(
			"Créer chaque fiche avec le bloc NAP fourni, à l’identique.",
			"Create each listing with the provided NAP block, identically.",
		),
		impact: "medium",
		effort: "medium",
		delay: "months",
		sources: ["bing-places", "apple-business-connect", "mentazia"],
		dependsOn: ["entity-reference-facts"],
		service: "listing",
		evaluate: (signals) => {
			const places = placesFor(signals).filter((place) => place.kind === "directory" || place.kind === "map");
			return places.length
				? hit(
						`${places.length} annuaire(s) à vérifier : ${list(places.map((place) => place.domain))}.`,
						`${places.length} directory(ies) to check: ${list(places.map((place) => place.domain))}.`,
					)
				: OK;
		},
		assets: directoriesAssets,
	},
	{
		id: "offsite-press-release",
		category: "offsite",
		title: t("Obtenir des articles dans les médias cités", "Get Coverage in the Media AI Cites"),
		why: t(
			"Les IA s’appuient sur la presse pour juger qu’une marque compte.",
			"AI relies on press to judge that a brand matters.",
		),
		condition: t(
			"Moins de 2 médias cités par les IA qui parlent de vous.",
			"Fewer than 2 AI-cited media outlets mentioning you.",
		),
		action: t(
			"Compléter le communiqué fourni et l’envoyer avec le pitch aux médias listés.",
			"Complete the provided release and send it with the pitch to the listed media.",
		),
		impact: "medium",
		effort: "medium",
		delay: "quarter",
		sources: ["google-helpful-content", "mentazia"],
		dependsOn: ["entity-reference-facts", "content-press-page"],
		service: "press",
		evaluate: (signals) => {
			const pressHits = signals.citedSources.filter(
				(page) => (page.verdict === "link" || page.verdict === "mention") && placeKind(page.domain) === "press",
			);
			return pressHits.length < MIN_CITATION_PRESS
				? hit(
						`${pressHits.length} média(s) cité(s) parlent de vous.`,
						`${pressHits.length} cited media outlet(s) mention you.`,
					)
				: OK;
		},
		assets: pressAssets,
	},
	{
		id: "offsite-review-platforms",
		category: "offsite",
		title: t("Être présent sur les sites d’avis cités", "Be on the Review Sites AI Cites"),
		why: t(
			"Les IA résument souvent les avis de ces plateformes pour recommander une marque.",
			"AI often summarizes these platforms' reviews to recommend a brand.",
		),
		condition: t("Sites d’avis cités par les IA pour vos questions.", "Review sites cited by AI for your questions."),
		action: t(
			"Revendiquer votre profil sur chacun et y inviter vos clients.",
			"Claim your profile on each and invite customers there.",
		),
		impact: "medium",
		effort: "medium",
		delay: "months",
		sources: ["google-reviews-policy", "mentazia"],
		service: "review",
		evaluate: (signals) => {
			const sites = citedOfKind(signals, "review");
			return sites.length
				? hit(
						`Cités : ${list(sites.map((place) => place.domain))}.`,
						`Cited: ${list(sites.map((place) => place.domain))}.`,
					)
				: NA;
		},
		assets: reviewAssets,
	},
	{
		id: "offsite-community",
		category: "offsite",
		title: t("Participer aux communautés que citent les IA", "Join the Communities AI Cites"),
		why: t(
			"Forums, Reddit, YouTube ou LinkedIn pèsent dans les réponses : la marque doit y être présente.",
			"Forums, Reddit, YouTube or LinkedIn weigh on answers: the brand must be present.",
		),
		condition: t(
			"Réseaux et forums cités par les IA pour vos questions.",
			"Networks and forums cited by AI for your questions.",
		),
		action: t(
			"Répondre utilement, en votre nom, aux discussions sur vos sujets ; publier des vidéos explicatives.",
			"Answer helpfully, under your name, in discussions on your topics; publish explainer videos.",
		),
		impact: "medium",
		effort: "high",
		delay: "quarter",
		sources: ["mentazia"],
		service: "social",
		evaluate: (signals) => {
			const sites = citedOfKind(signals, "social");
			return sites.length
				? hit(
						`Cités : ${list(sites.map((place) => place.domain))}.`,
						`Cited: ${list(sites.map((place) => place.domain))}.`,
					)
				: NA;
		},
		assets: socialBioAssets,
	},
	{
		id: "offsite-corrections",
		category: "offsite",
		title: t("Faire corriger les sites qui propagent des erreurs", "Get Sites That Spread Errors Corrected"),
		why: t(
			"Tant que la source reste fausse, l’IA répète l’erreur.",
			"As long as the source stays wrong, AI repeats the error.",
		),
		condition: t("Erreurs dont les réponses citent un site tiers.", "Errors whose answers cite a third-party site."),
		action: t(
			"Envoyer la demande de correction fournie à chaque site source.",
			"Send the provided correction request to each source site.",
		),
		impact: "high",
		effort: "low",
		delay: "months",
		sources: ["mentazia"],
		service: "correction",
		evaluate: (signals) => {
			const external = signals.accuracyErrors.filter((error) =>
				error.sources.some((source) => !onDomains(source.domain, signals.brand.domains)),
			);
			if (!signals.accuracyErrors.length) return NA;
			return external.length
				? hit(
						`${external.length} erreur(s) venant de sites tiers.`,
						`${external.length} error(s) from third-party sites.`,
					)
				: OK;
		},
		assets: correctionAssets,
	},
];

// ── Local ──────────────────────────────────────────────────────────────────

const LOCAL: ReturnType<typeof businessType>[] = ["local"];

const local: Recommendation[] = [
	{
		id: "local-gbp",
		category: "local",
		title: t("Créer la fiche Google Business Profile", "Create the Google Business Profile"),
		why: t(
			"Google, Gemini et les cartes s’en servent en premier pour les questions locales.",
			"Google, Gemini and maps use it first for local questions.",
		),
		condition: t(
			"Activité locale sans fiche Google Business Profile déclarée.",
			"Local business without a declared Google Business Profile.",
		),
		action: t(
			"Créer ou revendiquer la fiche avec le texte et les catégories fournis.",
			"Create or claim the profile with the provided text and categories.",
		),
		impact: "high",
		effort: "low",
		delay: "weeks",
		sources: ["google-business-profile", "google-ai-features"],
		dependsOn: ["entity-reference-facts"],
		service: "listing",
		evaluate: onlyFor(LOCAL, (signals) =>
			signals.profile.gbpUrl ? OK : hit("Pas de fiche Google Business Profile.", "No Google Business Profile."),
		),
		assets: gbpAssets,
	},
	{
		id: "local-business-jsonld",
		category: "local",
		title: t("Déclarer l’établissement (LocalBusiness)", "Declare the Business (LocalBusiness)"),
		why: t(
			"Adresse, téléphone et zone servie lisibles par machine, identiques à vos fiches.",
			"Machine-readable address, phone and area served, matching your listings.",
		),
		condition: t(
			"Activité locale sans donnée structurée LocalBusiness.",
			"Local business without LocalBusiness structured data.",
		),
		action: t(
			"Coller le JSON-LD LocalBusiness fourni dans <head>.",
			"Paste the provided LocalBusiness JSON-LD in <head>.",
		),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["google-local-business", "schema-org"],
		dependsOn: ["entity-reference-facts"],
		service: "technical",
		evaluate: onlyFor(
			LOCAL,
			siteRule((signals) =>
				hasJsonLd(signals, ...LOCAL_TYPES) ? OK : hit("Pas de LocalBusiness.", "No LocalBusiness."),
			),
		),
		assets: localBusinessAssets,
	},
	{
		id: "local-nap-consistency",
		category: "local",
		title: t("Aligner nom, adresse et téléphone partout", "Align Name, Address and Phone Everywhere"),
		why: t(
			"Des coordonnées différentes entre site et annuaires sèment le doute chez les IA.",
			"Different details between site and directories sow doubt in AI.",
		),
		condition: t(
			"Téléphone du site différent de vos faits de référence, ou absent du site.",
			"Site phone different from your reference facts, or missing from the site.",
		),
		action: t(
			"Corriger le site et chaque fiche avec le bloc NAP fourni.",
			"Fix the site and every listing with the provided NAP block.",
		),
		impact: "high",
		effort: "low",
		delay: "weeks",
		sources: ["google-business-profile", "bing-places"],
		dependsOn: ["entity-reference-facts"],
		service: "listing",
		evaluate: onlyFor(
			LOCAL,
			siteRule((signals) => {
				const phone = fact(signals, "phone");
				if (!phone) return UNKNOWN;
				const onSite = (signals.site?.pages ?? []).flatMap((page) => page.phones);
				if (!onSite.length)
					return hit("Téléphone absent du site (pas de lien tel:).", "Phone missing from the site (no tel: link).");
				return onSite.some((number) => samePhone(number, phone.value))
					? OK
					: hit(
							`Le site affiche ${list(onSite)}, vos faits disent ${phone.value}.`,
							`The site shows ${list(onSite)}, your facts say ${phone.value}.`,
						);
			}),
		),
		assets: directoriesAssets,
	},
	{
		id: "local-reviews",
		category: "local",
		title: t("Obtenir plus d’avis clients", "Get More Customer Reviews"),
		why: t(
			"Le nombre et la note des avis pèsent dans les recommandations locales des IA.",
			"Review count and rating weigh on AI's local recommendations.",
		),
		condition: t(
			`Moins de ${MIN_REVIEWS} avis déclarés (ou nombre inconnu).`,
			`Fewer than ${MIN_REVIEWS} declared reviews (or unknown count).`,
		),
		action: t(
			"Envoyer les modèles fournis (e-mail, SMS, WhatsApp) à chaque client, sans contrepartie.",
			"Send the provided templates (e-mail, SMS, WhatsApp) to every customer, with no incentive.",
		),
		impact: "high",
		effort: "low",
		delay: "months",
		sources: ["google-reviews-policy", "google-business-profile"],
		dependsOn: ["local-gbp"],
		service: "review",
		evaluate: onlyFor(LOCAL, (signals) => {
			const count = signals.profile.reviewCount;
			if (count === undefined) return hit("Nombre d’avis non renseigné.", "Review count not provided.");
			return count < MIN_REVIEWS ? hit(`${count} avis.`, `${count} reviews.`) : OK;
		}),
		assets: reviewAssets,
	},
	{
		id: "local-bing-apple",
		category: "local",
		title: t("Publier la fiche sur Bing Places et Apple", "Publish the Listing on Bing Places and Apple"),
		why: t("Copilot s’appuie sur Bing, Siri sur Apple Plans.", "Copilot relies on Bing, Siri on Apple Maps."),
		condition: t(
			"Bing Places ou Apple Business Connect non déclarés.",
			"Bing Places or Apple Business Connect not declared.",
		),
		action: t(
			"Importer la fiche Google dans Bing Places, puis créer la fiche Apple Business Connect.",
			"Import the Google profile into Bing Places, then create the Apple Business Connect listing.",
		),
		impact: "low",
		effort: "low",
		delay: "weeks",
		sources: ["bing-places", "apple-business-connect"],
		dependsOn: ["local-gbp"],
		service: "listing",
		evaluate: onlyFor(LOCAL, (signals) => {
			const listed = (signals.profile.listedOn ?? []).map(domainOf);
			return listed.includes("bingplaces.com") && listed.includes("businessconnect.apple.com")
				? OK
				: hit("À déclarer.", "To declare.");
		}),
		assets: gbpAssets,
	},
	{
		id: "local-city-pages",
		category: "local",
		title: t("Une page par ville ou quartier servi", "One Page per City or Area Served"),
		why: t(
			"Les questions locales citent des pages qui nomment le lieu exact.",
			"Local questions cite pages naming the exact place.",
		),
		condition: t(
			"Plusieurs zones servies dans les faits, sans page dédiée.",
			"Several areas served in the facts, without a dedicated page.",
		),
		action: t(
			"Publier une page utile par zone (accès, délais, références locales), sans copier-coller.",
			"Publish one useful page per area (access, lead times, local references), no copy-paste.",
		),
		impact: "medium",
		effort: "medium",
		delay: "months",
		sources: ["google-helpful-content", "google-ai-features"],
		service: "page",
		evaluate: onlyFor(LOCAL, (signals) => {
			const areas = factsOf(signals, "service-area");
			if (areas.length < MIN_AREAS) return NA;
			if (!signals.site) return UNKNOWN;
			const urls = signals.site.sitemapUrls.join(" ").toLowerCase();
			const missing = areas.filter((area) => !urls.includes(area.value.toLowerCase().split(" ")[0] ?? ""));
			return missing.length
				? hit(
						`Sans page : ${list(missing.map((area) => area.value))}.`,
						`No page: ${list(missing.map((area) => area.value))}.`,
					)
				: OK;
		}),
		assets: cityPageAssets,
	},
	{
		id: "local-hours",
		category: "local",
		title: t("Publier vos horaires", "Publish Your Opening Hours"),
		why: t(
			"« Est-ce ouvert ? » est une question très fréquente ; sans horaires, l’IA devine.",
			"“Is it open?” is a very common question; without hours, AI guesses.",
		),
		condition: t(
			"Activité locale sans horaires dans les faits de référence.",
			"Local business without hours in the reference facts.",
		),
		action: t(
			"Ajouter les horaires aux faits, au site, et à chaque fiche.",
			"Add hours to the facts, the site and every listing.",
		),
		impact: "low",
		effort: "low",
		delay: "weeks",
		sources: ["google-business-profile"],
		service: "listing",
		evaluate: onlyFor(LOCAL, (signals) => (fact(signals, "hours") ? OK : hit("Horaires absents.", "Hours missing."))),
	},
];

// ── E-commerce ─────────────────────────────────────────────────────────────

const ECOMMERCE: ReturnType<typeof businessType>[] = ["ecommerce"];

const ecommerce: Recommendation[] = [
	{
		id: "ecom-product-jsonld",
		category: "ecommerce",
		title: t("Baliser chaque produit (Product)", "Mark Up Every Product (Product)"),
		why: t(
			"Prix, disponibilité et nom lisibles par machine : la base des réponses d’achat des IA.",
			"Machine-readable price, availability and name: the basis of AI shopping answers.",
		),
		condition: t("Boutique sans donnée structurée Product.", "Store without Product structured data."),
		action: t(
			"Activer le balisage produit du CMS ou coller les JSON-LD fournis.",
			"Turn on the CMS product markup or paste the provided JSON-LD.",
		),
		impact: "high",
		effort: "low",
		delay: "weeks",
		sources: ["google-product", "schema-org"],
		service: "technical",
		evaluate: onlyFor(
			ECOMMERCE,
			siteRule((signals) => (hasJsonLd(signals, "Product") ? OK : hit("Pas de Product.", "No Product."))),
		),
		assets: productAssets,
	},
	{
		id: "ecom-product-feed",
		category: "ecommerce",
		title: t("Publier un flux produits pour les IA", "Publish a Product Feed for AI"),
		why: t(
			"ChatGPT et Google proposent des produits depuis des flux structurés.",
			"ChatGPT and Google suggest products from structured feeds.",
		),
		condition: t("Aucun flux produits déclaré.", "No product feed declared."),
		action: t(
			"Activer le flux (format OpenAI et Google Merchant) depuis votre catalogue.",
			"Turn on the feed (OpenAI and Google Merchant formats) from your catalog.",
		),
		impact: "high",
		effort: "medium",
		delay: "weeks",
		sources: ["openai-product-feed", "google-merchant"],
		service: "technical",
		evaluate: onlyFor(ECOMMERCE, (signals) =>
			signals.profile.productFeedUrl ? OK : hit("Pas de flux produits.", "No product feed."),
		),
		assets: productFeedAssets,
	},
	{
		id: "ecom-merchant-center",
		category: "ecommerce",
		title: t("Ouvrir Google Merchant Center", "Open Google Merchant Center"),
		why: t(
			"Vos produits peuvent alors apparaître dans les réponses d’achat de Google.",
			"Your products can then appear in Google's shopping answers.",
		),
		condition: t("Boutique sans flux soumis à Merchant Center.", "Store without a feed submitted to Merchant Center."),
		action: t(
			"Créer le compte, vérifier le site et soumettre le flux.",
			"Create the account, verify the site and submit the feed.",
		),
		impact: "medium",
		effort: "medium",
		delay: "weeks",
		sources: ["google-merchant", "google-ai-features"],
		dependsOn: ["ecom-product-feed"],
		service: "technical",
		evaluate: onlyFor(ECOMMERCE, (signals) =>
			signals.profile.productFeedUrl ? OK : hit("Merchant Center non relié.", "Merchant Center not linked."),
		),
	},
	{
		id: "ecom-policies-page",
		category: "ecommerce",
		title: t("Publier livraison et retours", "Publish Shipping and Returns"),
		why: t(
			"Les acheteurs demandent aux IA les délais et conditions de retour avant d’acheter.",
			"Shoppers ask AI about lead times and returns before buying.",
		),
		condition: t("Aucune page livraison / retours trouvée.", "No shipping / returns page found."),
		action: t("Publier la page fournie avec vos vraies conditions.", "Publish the provided page with your real terms."),
		impact: "medium",
		effort: "low",
		delay: "weeks",
		sources: ["google-merchant"],
		service: "page",
		evaluate: onlyFor(
			ECOMMERCE,
			siteRule((signals) => {
				const urls = signals.site?.sitemapUrls ?? [];
				const words = ["livraison", "retour", "shipping", "return", "remboursement", "refund"];
				return urls.some((url) => words.some((word) => url.toLowerCase().includes(word)))
					? OK
					: hit("Page absente.", "Page missing.");
			}),
		),
		assets: policiesAssets,
	},
	{
		id: "ecom-product-descriptions",
		category: "ecommerce",
		title: t("Enrichir les fiches produits", "Enrich Product Pages"),
		why: t(
			"Une fiche détaillée (usages, dimensions, comparaison) répond aux questions d’achat.",
			"A detailed page (uses, dimensions, comparison) answers shopping questions.",
		),
		condition: t(`Fiches produits de moins de ${THIN_WORDS} mots.`, `Product pages under ${THIN_WORDS} words.`),
		action: t(
			"Ajouter caractéristiques, usages, FAQ et un tableau comparatif.",
			"Add specs, uses, an FAQ and a comparison table.",
		),
		impact: "medium",
		effort: "medium",
		delay: "months",
		sources: ["google-product", "google-helpful-content"],
		service: "page-update",
		evaluate: onlyFor(
			ECOMMERCE,
			siteRule((signals) => {
				const products = pagesOf(signals, "product");
				if (!products.length) return UNKNOWN;
				const thin = products.filter((page) => page.words < THIN_WORDS);
				return thin.length ? hit(`${thin.length} fiche(s) courte(s).`, `${thin.length} thin page(s).`) : OK;
			}),
		),
		assets: thinAssets,
	},
];

// ── Measurement ────────────────────────────────────────────────────────────

const measurement: Recommendation[] = [
	{
		id: "measure-search-console",
		category: "measurement",
		title: t("Relier Google Search Console", "Connect Google Search Console"),
		why: t(
			"Pour savoir quelles pages Google indexe et sur quelles questions il vous montre.",
			"To know which pages Google indexes and for which questions it shows you.",
		),
		condition: t("Search Console non relié dans Référencement.", "Search Console not connected in Search Engines."),
		action: t(
			"Relier la propriété dans Référencement → Connexions.",
			"Connect the property in Search Engines → Connections.",
		),
		impact: "medium",
		effort: "low",
		delay: "days",
		sources: ["google-ai-features"],
		service: "technical",
		evaluate: (signals) => (signals.connections.searchConsole ? OK : hit("Non relié.", "Not connected.")),
	},
	{
		id: "measure-bing-webmaster",
		category: "measurement",
		title: t("Relier Bing Webmaster Tools", "Connect Bing Webmaster Tools"),
		why: t(
			"Copilot et ChatGPT s’appuient largement sur l’index de Bing.",
			"Copilot and ChatGPT rely heavily on Bing's index.",
		),
		condition: t("Bing non relié dans Référencement.", "Bing not connected in Search Engines."),
		action: t("Relier Bing dans Référencement → Connexions.", "Connect Bing in Search Engines → Connections."),
		impact: "medium",
		effort: "low",
		delay: "days",
		sources: ["bing-guidelines"],
		service: "technical",
		evaluate: (signals) => (signals.connections.bing ? OK : hit("Non relié.", "Not connected.")),
	},
	{
		id: "measure-ai-traffic",
		category: "measurement",
		title: t("Mesurer le trafic venu des IA", "Measure Traffic From AI"),
		why: t(
			"Pour voir les visites et ventes apportées par ChatGPT, Perplexity ou Gemini.",
			"To see the visits and sales ChatGPT, Perplexity or Gemini bring.",
		),
		condition: t("Aucune donnée reçue par la collecte de trafic IA.", "No data received by AI traffic collection."),
		action: t(
			"Installer le script de collecte (page Trafic IA) ou l’extension WordPress.",
			"Install the collection script (AI Traffic page) or the WordPress plugin.",
		),
		impact: "low",
		effort: "low",
		delay: "days",
		sources: ["mentazia"],
		service: "technical",
		evaluate: (signals) =>
			signals.connections.aiTraffic ? OK : hit("Pas de collecte active.", "No active collection."),
	},
	{
		id: "measure-prompts",
		category: "measurement",
		title: t("Suivre assez de questions", "Track Enough Questions"),
		why: t(
			"Moins de 15 questions donnent une image partielle de votre visibilité.",
			"Fewer than 15 questions give a partial view of your visibility.",
		),
		condition: t(
			`Moins de ${MIN_PROMPTS} prompts suivis avec des réponses.`,
			`Fewer than ${MIN_PROMPTS} tracked prompts with answers.`,
		),
		action: t(
			"Ajouter des prompts depuis Contenus → Demande (recherche de prompts).",
			"Add prompts from Content → Demand (prompt research).",
		),
		impact: "medium",
		effort: "low",
		delay: "days",
		sources: ["mentazia"],
		service: "technical",
		evaluate: (signals) =>
			signals.prompts.length < MIN_PROMPTS
				? hit(`${signals.prompts.length} prompt(s) suivi(s).`, `${signals.prompts.length} tracked prompt(s).`)
				: OK,
	},
	{
		id: "measure-competitors",
		category: "measurement",
		title: t("Déclarer vos concurrents et leurs sites", "Declare Competitors and Their Sites"),
		why: t(
			"Sans eux, impossible de savoir où ils vous prennent la place.",
			"Without them, you can't tell where they take your place.",
		),
		condition: t(
			`Moins de ${MIN_RIVALS} concurrents avec un domaine.`,
			`Fewer than ${MIN_RIVALS} competitors with a domain.`,
		),
		action: t("Compléter Paramètres → Concurrents.", "Complete Settings → Competitors."),
		impact: "low",
		effort: "low",
		delay: "days",
		sources: ["mentazia"],
		service: "technical",
		evaluate: (signals) =>
			signals.competitors.filter((rival) => rival.domains.length).length < MIN_RIVALS
				? hit(`${signals.competitors.length} concurrent(s).`, `${signals.competitors.length} competitor(s).`)
				: OK,
	},
];

export const KIT_CATALOG: readonly Recommendation[] = [
	...technical,
	...content,
	...entity,
	...offsite,
	...local,
	...ecommerce,
	...measurement,
];

const BY_ID = new Map(KIT_CATALOG.map((item) => [item.id, item]));

export function recommendation(id: string): Recommendation | undefined {
	return BY_ID.get(id);
}

export const KIT_CATEGORIES: readonly KitCategory[] = [
	"technical",
	"content",
	"entity",
	"offsite",
	"local",
	"ecommerce",
	"measurement",
];

/** The gap prompts' share, for the headline ("absent on X% of contested questions"). */
export function headline(signals: KitSignals): {
	gaps: number;
	contested: number;
	percent: number;
	gapPromptIds: string[];
} {
	return { ...gapShare(signals), gapPromptIds: ids(gapPrompts(signals)) };
}

export { percentOf };
