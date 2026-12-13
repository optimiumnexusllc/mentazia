/**
 * Turns a triggered recommendation into assets in the shared contract's shapes.
 * Every builder is deterministic and reads only the signals and the brand's own
 * description: no model, no network, nothing invented.
 */

import type { KitAssetKind } from "../db/schema-kit";
import { type KitPayloads, kitPayloads } from "./contract";
import {
	type Built,
	buildArticle,
	buildBreadcrumb,
	buildFaqPage,
	buildLocalBusiness,
	buildOrganization,
	buildPeople,
	buildProducts,
	buildServices,
	buildWebSite,
	validateJsonLd,
} from "./jsonld";
import {
	aboutPage,
	answerPage,
	bestOfPage,
	comparisonPage,
	type FaqItem,
	faqItems,
	faqPage,
	glossaryPage,
	type PagePayload,
	pressPage,
	pricingPage,
	realQuestions,
} from "./pages";
import { gapPrompts, type KitSignals, type PageScan, type PromptSignal, pagesOf } from "./signals";
import {
	ANSWER_AGENTS,
	buildCorrectionRequests,
	buildDirectoriesPack,
	buildGbpGuide,
	buildJournalistPitch,
	buildLlmsTxt,
	buildOpenGraph,
	buildOutreach,
	buildPressRelease,
	buildQuickStatements,
	buildReviewRequests,
	buildRobotsTxt,
	buildSocialBios,
	isPlaceholder,
	sayer,
	todo,
} from "./texts";

export interface AssetDraft<K extends KitAssetKind = KitAssetKind> {
	kind: K;
	title: string;
	target: string | null;
	payload: KitPayloads[K];
	notes: string[];
	/** For pages: what the content agent should write when asked for a full draft. */
	agent?: {
		kind: "answer" | "comparison" | "faq" | "update";
		questions: string[];
		promptIds: string[];
		competitors: string[];
	};
}

export interface AssetContext {
	/** The brand's own description (Contenus settings), written by the customer. */
	description: string;
}

export type AssetBuilder = (signals: KitSignals, context: AssetContext) => AssetDraft[];

function draft<K extends KitAssetKind>(
	kind: K,
	title: string,
	target: string | null,
	payload: KitPayloads[K],
	notes: string[] = [],
	agent?: AssetDraft["agent"],
): AssetDraft<K> {
	return { kind, title, target, payload, notes, ...(agent ? { agent } : {}) };
}

function strings(value: unknown): string[] {
	if (typeof value === "string") return [value];
	if (Array.isArray(value)) return value.flatMap(strings);
	if (value && typeof value === "object") return Object.values(value).flatMap(strings);
	return [];
}

/** Whether an asset can go on the site as it is: valid for the contract, no placeholder left, valid JSON-LD. */
export function assetProblems(kind: KitAssetKind, payload: unknown): string[] {
	const parsed = kitPayloads[kind].safeParse(payload);
	if (!parsed.success) return parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
	const placeholders = strings(parsed.data).some(isPlaceholder) ? ["placeholder"] : [];
	const json =
		kind === "jsonld" || kind === "local-business"
			? validateJsonLd((parsed.data as { json: Record<string, unknown> }).json)
			: [];
	return [...placeholders, ...json.filter((problem) => !problem.startsWith("contains a placeholder"))];
}

export function isReady(kind: KitAssetKind, payload: unknown): boolean {
	return !assetProblems(kind, payload).length;
}

function missingNote(signals: KitSignals, built: Built): string[] {
	if (!built.missing.length) return [];
	const say = sayer(signals.brand.language);
	return [
		say(`À ajouter si vous l’avez : ${built.missing.join(", ")}.`, `Add if you have it: ${built.missing.join(", ")}.`),
	];
}

function jsonld(signals: KitSignals, title: string, built: Built, url?: string): AssetDraft<"jsonld"> {
	return draft(
		"jsonld",
		title,
		url ?? null,
		{ scope: url ? "page" : "site", ...(url ? { url } : {}), json: built.json },
		missingNote(signals, built),
	);
}

function textFile(
	title: string,
	filename: string,
	content: string,
	notes: string[] = [],
	mimeType = "text/markdown",
): AssetDraft<"file"> {
	return draft("file", title, null, { filename, mimeType, content }, notes);
}

function pageDraft(signals: KitSignals, payload: PagePayload, agent?: AssetDraft["agent"]): AssetDraft<"page"> {
	const say = sayer(signals.brand.language);
	return draft(
		"page",
		payload.title,
		null,
		payload,
		[
			say(
				"Squelette sans chiffre inventé : complétez les passages entre crochets, ou demandez une rédaction complète à l’agent de contenu.",
				"Skeleton with no invented figure: fill in the bracketed parts, or ask the content agent for a full draft.",
			),
		],
		agent,
	);
}

const say = (signals: KitSignals) => sayer(signals.brand.language);

// ── Technical ──────────────────────────────────────────────────────────────

export const robotsAssets: AssetBuilder = (signals) => [
	draft("robots-rules", say(signals)("Règles robots.txt pour les IA", "robots.txt Rules for AI"), null, {
		allow: ANSWER_AGENTS,
		disallow: [],
	}),
	textFile(
		say(signals)("robots.txt complet", "Full robots.txt"),
		"robots.txt",
		buildRobotsTxt(signals),
		[],
		"text/plain",
	),
];

export const llmsAssets: AssetBuilder = (signals, context) => [
	draft("llms-txt", "llms.txt", null, { content: buildLlmsTxt(signals, context.description) }, [
		say(signals)(
			"Google indique ne pas utiliser llms.txt ; d’autres assistants peuvent le lire. Peu coûteux, à garder à jour.",
			"Google says it does not use llms.txt; other assistants may read it. Cheap to keep up to date.",
		),
	]),
];

export const openGraphAssets: AssetBuilder = (signals, context) => {
	const home = pagesOf(signals, "home")[0];
	const title = home?.title || signals.brand.name;
	const description = home?.metaDescription || context.description || todo(signals.brand.language, "description");
	return [textFile("Open Graph", "open-graph.html", buildOpenGraph(signals, title, description), [], "text/html")];
};

const META_TITLE_MAX = 60;
const META_DESCRIPTION_MAX = 155;

function pagesMissingMeta(signals: KitSignals): PageScan[] {
	return (signals.site?.pages ?? []).filter((page) => !page.title || !page.metaDescription);
}

export const metaAssets: AssetBuilder = (signals) =>
	pagesMissingMeta(signals)
		.filter((page) => page.lead || page.h1[0])
		.map((page) => {
			const title = page.title || `${page.h1[0]} | ${signals.brand.name}`.slice(0, META_TITLE_MAX);
			const description = page.metaDescription || page.lead.slice(0, META_DESCRIPTION_MAX);
			return draft(
				"meta",
				`${say(signals)("Titre et description", "Title and description")} — ${new URL(page.url).pathname}`,
				page.url,
				{ url: page.url, ...(title ? { title } : {}), ...(description ? { description } : {}) },
				[say(signals)("Repris du texte de la page : relisez-le.", "Taken from the page's own text: proofread it.")],
			);
		});

export const websiteJsonLdAssets: AssetBuilder = (signals) => [
	jsonld(signals, say(signals)("Données structurées WebSite", "WebSite Structured Data"), buildWebSite(signals)),
];

const MAX_PAGE_ASSETS = 6;

function innerPages(signals: KitSignals): PageScan[] {
	return (signals.site?.pages ?? []).filter((page) => page.kind !== "home");
}

export const breadcrumbAssets: AssetBuilder = (signals) =>
	innerPages(signals)
		.filter((page) => !page.jsonLdTypes.includes("BreadcrumbList"))
		.slice(0, MAX_PAGE_ASSETS)
		.map((page) =>
			jsonld(
				signals,
				`BreadcrumbList — ${new URL(page.url).pathname}`,
				buildBreadcrumb(signals, page, signals.brand.language),
				page.url,
			),
		);

const ARTICLE_TYPES = ["Article", "BlogPosting", "NewsArticle"];

export function articlesWithoutMarkup(signals: KitSignals): PageScan[] {
	return pagesOf(signals, "article").filter((page) => !page.jsonLdTypes.some((type) => ARTICLE_TYPES.includes(type)));
}

export const articleAssets: AssetBuilder = (signals) =>
	articlesWithoutMarkup(signals)
		.slice(0, MAX_PAGE_ASSETS)
		.map((page) => jsonld(signals, `Article — ${new URL(page.url).pathname}`, buildArticle(signals, page), page.url));

// ── Entity ─────────────────────────────────────────────────────────────────

export const organizationAssets: AssetBuilder = (signals, context) => [
	jsonld(
		signals,
		say(signals)("Données structurées Organization", "Organization Structured Data"),
		buildOrganization(signals, context.description),
	),
];

export const peopleAssets: AssetBuilder = (signals) =>
	buildPeople(signals).map((built) => jsonld(signals, `Person — ${String(built.json.name)}`, built));

export const serviceAssets: AssetBuilder = (signals) =>
	buildServices(signals).map((built) => jsonld(signals, `Service — ${String(built.json.name)}`, built));

export const productAssets: AssetBuilder = (signals) =>
	buildProducts(signals).map((built) => jsonld(signals, `Product — ${String(built.json.name)}`, built));

export const wikidataAssets: AssetBuilder = (signals) => [
	textFile(
		say(signals)("Fiche Wikidata (QuickStatements)", "Wikidata Item (QuickStatements)"),
		"wikidata-quickstatements.txt",
		buildQuickStatements(signals),
		[
			say(signals)(
				"Brouillon à relire, jamais publié automatiquement. Wikidata n’accepte que les entités notables, avec des sources publiques : vérifiez d’abord qu’aucun élément n’existe déjà, puis collez le lot dans https://quickstatements.toolforge.org.",
				"A draft to review, never published automatically. Wikidata only accepts notable entities with public sources: first check no item exists, then paste the batch into https://quickstatements.toolforge.org.",
			),
		],
		"text/plain",
	),
];

export const socialBioAssets: AssetBuilder = (signals, context) => [
	textFile(
		say(signals)("Bios réseaux sociaux", "Social Media Bios"),
		"bios-reseaux-sociaux.md",
		buildSocialBios(signals, context.description),
	),
];

export const aboutAssets: AssetBuilder = (signals, context) => [
	pageDraft(signals, aboutPage(signals, context.description)),
	...organizationAssets(signals, context),
];

export const pressPageAssets: AssetBuilder = (signals, context) => [
	pageDraft(signals, pressPage(signals, context.description)),
];

// ── Content ────────────────────────────────────────────────────────────────

const COMPARISON_WORDS = [
	"vs",
	"versus",
	"comparatif",
	"comparaison",
	"alternative",
	"alternatives",
	"compare",
	"différence",
	"difference",
];
const BEST_WORDS = ["meilleur", "meilleurs", "meilleure", "meilleures", "top", "best", "recommandez", "recommend"];
const HOWTO_WORDS = ["comment", "how"];
const DEFINITION_STARTS = [
	"c'est quoi",
	"c’est quoi",
	"qu'est-ce",
	"qu’est-ce",
	"définition",
	"definition",
	"what is",
	"what are",
	"que signifie",
];

function promptWords(text: string): string[] {
	return text
		.toLowerCase()
		.split(" ")
		.map((word) => [...word].filter((char) => !'?!.,;:«»"'.includes(char)).join(""));
}

export type PromptShape = "comparison" | "best" | "howto" | "definition" | "answer";

export function promptShape(text: string): PromptShape {
	const words = promptWords(text);
	const lower = text.toLowerCase();
	if (DEFINITION_STARTS.some((start) => lower.includes(start))) return "definition";
	if (words.some((word) => COMPARISON_WORDS.includes(word))) return "comparison";
	if (words.some((word) => BEST_WORDS.includes(word))) return "best";
	return words[0] && HOWTO_WORDS.includes(words[0]) ? "howto" : "answer";
}

export function gapsOfShape(signals: KitSignals, ...shapes: PromptShape[]): PromptSignal[] {
	return gapPrompts(signals).filter((row) => shapes.includes(promptShape(row.value)));
}

function relatedSearches(signals: KitSignals, promptId: string): string[] {
	return signals.fanout.filter((row) => row.promptIds.includes(promptId)).map((row) => row.query);
}

const RELATED_MAX = 4;
const PAGES_MAX = 5;

function agentFor(
	kind: NonNullable<AssetDraft["agent"]>["kind"],
	row: PromptSignal,
	related: string[],
): AssetDraft["agent"] {
	return {
		kind,
		questions: [row.value, ...related],
		promptIds: [row.promptId],
		competitors: row.competitors.slice(0, RELATED_MAX - 1).map((rival) => rival.name),
	};
}

export const answerPageAssets: AssetBuilder = (signals) =>
	gapsOfShape(signals, "answer", "howto")
		.slice(0, PAGES_MAX)
		.map((row) => {
			const related = relatedSearches(signals, row.promptId).slice(0, RELATED_MAX);
			return pageDraft(signals, answerPage(signals, row.value, related), agentFor("answer", row, related));
		});

function topRival(signals: KitSignals): string | null {
	const counts = signals.prompts
		.flatMap((row) => row.competitors)
		.reduce(
			(totals, rival) => totals.set(rival.name, (totals.get(rival.name) ?? 0) + rival.runs),
			new Map<string, number>(),
		);
	return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export const comparisonAssets: AssetBuilder = (signals) => {
	const rows = gapsOfShape(signals, "comparison").slice(0, PAGES_MAX);
	const fromPrompts = rows
		.map((row) => {
			const rival = row.competitors[0]?.name;
			return rival
				? pageDraft(signals, comparisonPage(signals, rival, row.value), agentFor("comparison", row, []))
				: null;
		})
		.filter((item): item is AssetDraft<"page"> => item !== null);
	if (fromPrompts.length) return fromPrompts;
	const rival = topRival(signals);
	if (!rival) return [];
	const question = say(signals)(
		`${signals.brand.name} ou ${rival} : que choisir ?`,
		`${signals.brand.name} or ${rival}: which to choose?`,
	);
	return [pageDraft(signals, comparisonPage(signals, rival, question))];
};

export function cityOf(signals: KitSignals): string {
	return signals.profile.city || signals.brand.countryName;
}

export const bestOfAssets: AssetBuilder = (signals) =>
	gapsOfShape(signals, "best")
		.slice(0, PAGES_MAX)
		.map((row) => pageDraft(signals, bestOfPage(signals, row.value, cityOf(signals)), agentFor("answer", row, [])));

export const pricingAssets: AssetBuilder = (signals) => [pageDraft(signals, pricingPage(signals))];

export function definitionQuestions(signals: KitSignals): string[] {
	const all = [...signals.prompts.map((row) => row.value), ...signals.fanout.map((row) => row.query)];
	return [...new Set(all.filter((text) => promptShape(text) === "definition"))];
}

const GLOSSARY_MAX = 15;

export const glossaryAssets: AssetBuilder = (signals) => [
	pageDraft(signals, glossaryPage(signals, definitionQuestions(signals).slice(0, GLOSSARY_MAX))),
];

function faqAsset(signals: KitSignals, items: FaqItem[], url?: string): AssetDraft[] {
	if (!items.length) return [];
	const heading = say(signals)("Questions fréquentes", "Frequently Asked Questions");
	const answered = items.filter((item) => !isPlaceholder(item.answer));
	const faq = draft(
		"faq",
		`FAQ${url ? ` — ${new URL(url).pathname}` : ""}`,
		url ?? null,
		{
			...(url ? { url } : {}),
			heading,
			items,
		},
		[
			say(signals)(
				"Questions réellement posées (prompts suivis, recherches des IA, Search Console). Réponses tirées de vos faits de référence quand c’est possible ; complétez les autres.",
				"Questions people actually ask (tracked prompts, AI searches, Search Console). Answers come from your reference facts where possible; fill in the others.",
			),
		],
	);
	const markup =
		answered.length === items.length
			? [jsonld(signals, `FAQPage${url ? ` — ${new URL(url).pathname}` : ""}`, buildFaqPage(items, url), url)]
			: [];
	return [faq, ...markup];
}

export const faqPageAssets: AssetBuilder = (signals) => {
	const items = faqItems(signals, realQuestions(signals));
	return items.length ? [pageDraft(signals, faqPage(signals, items)), ...faqAsset(signals, items)] : [];
};

const FAQ_PAGE_KINDS = ["home", "service", "product", "pricing"] as const;
const FAQ_MIN_QUESTIONS = 3;
const FAQ_PER_PAGE = 6;

export function pagesWithoutFaq(signals: KitSignals): PageScan[] {
	return pagesOf(signals, ...FAQ_PAGE_KINDS).filter(
		(page) => page.questionHeadings < FAQ_MIN_QUESTIONS && !page.jsonLdTypes.includes("FAQPage"),
	);
}

export const faqBlockAssets: AssetBuilder = (signals) => {
	const questions = realQuestions(signals, FAQ_PER_PAGE * MAX_PAGE_ASSETS);
	return pagesWithoutFaq(signals)
		.slice(0, MAX_PAGE_ASSETS)
		.flatMap((page, index) =>
			faqAsset(signals, faqItems(signals, questions.slice(index * FAQ_PER_PAGE, (index + 1) * FAQ_PER_PAGE)), page.url),
		);
};

function pageUpdate(page: PageScan, title: string, append: string, notes: string): AssetDraft<"page-update"> {
	return draft(
		"page-update",
		`${title} — ${new URL(page.url).pathname}`,
		page.url,
		{ url: page.url, appendMarkdown: append, notes },
		[notes],
	);
}

const CONTENT_KINDS = ["home", "article", "service", "product", "about", "pricing", "comparison"] as const;

export function contentPages(signals: KitSignals): PageScan[] {
	return pagesOf(signals, ...CONTENT_KINDS);
}

export function pagesWithout(
	signals: KitSignals,
	test: (page: PageScan) => boolean,
	...kinds: PageScan["kind"][]
): PageScan[] {
	const pool = kinds.length ? pagesOf(signals, ...kinds) : contentPages(signals);
	return pool.filter((page) => !test(page));
}

export const datesAssets: AssetBuilder = (signals) => {
	const s = say(signals);
	const locale = signals.brand.language;
	return pagesWithout(signals, (page) => page.hasDateModified, "article", "service", "product", "pricing", "faq")
		.slice(0, MAX_PAGE_ASSETS)
		.map((page) =>
			pageUpdate(
				page,
				s("Date de mise à jour", "Update date"),
				s(
					`*Mis à jour le ${todo(locale, "date de la dernière révision réelle")}*`,
					`*Updated on ${todo(locale, "date of the last real review")}*`,
				),
				s(
					"Afficher la date de dernière mise à jour en haut de la page et l’indiquer en dateModified dans les données structurées. Ne changez la date que si le contenu a vraiment été revu.",
					"Show the last update date at the top of the page and set it as dateModified in structured data. Only change the date when the content was really reviewed.",
				),
			),
		);
};

export const statisticsAssets: AssetBuilder = (signals) => {
	const s = say(signals);
	const locale = signals.brand.language;
	return pagesWithout(signals, (page) => page.statistics > 0)
		.slice(0, MAX_PAGE_ASSETS)
		.map((page) =>
			pageUpdate(
				page,
				s("Chiffres sourcés", "Sourced figures"),
				[
					`## ${s("Chiffres clés", "Key Figures")}`,
					"",
					`- ${todo(locale, s("chiffre vérifié", "verified figure"))} (${s("source", "source")} : ${todo(locale, s("lien et date", "link and date"))})`,
					`- ${todo(locale, s("chiffre vérifié", "verified figure"))} (${s("source", "source")} : ${todo(locale, s("lien et date", "link and date"))})`,
				].join("\n"),
				s(
					"Ajouter 2 ou 3 statistiques précises et sourcées (études, chiffres officiels, vos propres données publiées). L’étude GEO de Princeton montre que les statistiques augmentent nettement la visibilité dans les réponses génératives.",
					"Add 2 or 3 precise, sourced statistics (studies, official figures, your own published data). Princeton's GEO study shows statistics clearly raise visibility in generative answers.",
				),
			),
		);
};

export const sourcesAssets: AssetBuilder = (signals) => {
	const s = say(signals);
	const locale = signals.brand.language;
	return pagesWithout(signals, (page) => page.outboundLinks > 0, "article", "service", "product", "comparison")
		.slice(0, MAX_PAGE_ASSETS)
		.map((page) =>
			pageUpdate(
				page,
				s("Sources citées", "Cited sources"),
				`## ${s("Sources", "Sources")}\n\n- ${todo(locale, s("titre de la source, éditeur, date, lien", "source title, publisher, date, link"))}`,
				s(
					"Citer les sources fiables (organismes publics, études, presse reconnue) avec un lien. « Citer ses sources » fait partie des méthodes les plus efficaces de l’étude GEO de Princeton.",
					"Cite reliable sources (public bodies, studies, recognized press) with a link. “Cite sources” is among the most effective methods in Princeton's GEO study.",
				),
			),
		);
};

export const quotationAssets: AssetBuilder = (signals) => {
	const s = say(signals);
	const locale = signals.brand.language;
	return pagesWithout(signals, (page) => page.quotations > 0, "article", "service")
		.slice(0, MAX_PAGE_ASSETS)
		.map((page) =>
			pageUpdate(
				page,
				s("Citation d’expert", "Expert quote"),
				`> ${todo(locale, s("citation réelle d’un expert ou d’un dirigeant", "a real quote from an expert or executive"))}\n> — ${todo(locale, s("nom, fonction", "name, title"))}`,
				s(
					"Ajouter une citation réelle et attribuée (nom, fonction). L’étude GEO de Princeton mesure un gain de visibilité avec l’ajout de citations.",
					"Add a real, attributed quote (name, title). Princeton's GEO study measured a visibility gain from adding quotations.",
				),
			),
		);
};

export const tableAssets: AssetBuilder = (signals) => {
	const s = say(signals);
	const locale = signals.brand.language;
	return pagesWithout(signals, (page) => page.tables > 0, "pricing", "comparison", "service", "product")
		.slice(0, MAX_PAGE_ASSETS)
		.map((page) =>
			pageUpdate(
				page,
				s("Tableau comparatif", "Comparison table"),
				[
					`| ${s("Critère", "Criterion")} | ${s("Option A", "Option A")} | ${s("Option B", "Option B")} |`,
					"| --- | --- | --- |",
					`| ${todo(locale, s("critère", "criterion"))} | ${todo(locale, s("valeur vérifiée", "verified value"))} | ${todo(locale, s("valeur vérifiée", "verified value"))} |`,
				].join("\n"),
				s(
					"Un tableau HTML (pas une image) résume offres, prix ou critères : les assistants le reprennent facilement.",
					"An HTML table (not an image) summarizing offers, prices or criteria is easy for assistants to reuse.",
				),
			),
		);
};

export const THIN_WORDS = 300;

export const thinAssets: AssetBuilder = (signals) => {
	const s = say(signals);
	return pagesWithout(signals, (page) => page.words >= THIN_WORDS)
		.filter((page) => page.kind !== "home")
		.slice(0, MAX_PAGE_ASSETS)
		.map((page) =>
			pageUpdate(
				page,
				s("Page trop courte", "Thin page"),
				"",
				s(
					`${page.words} mots seulement : répondre aux questions des clients sur ce sujet (sections en questions, exemples, chiffres sourcés).`,
					`Only ${page.words} words: answer customers' questions on this topic (question headings, examples, sourced figures).`,
				),
			),
		)
		.map((asset) => ({ ...asset, payload: { url: asset.payload.url, notes: asset.payload.notes } }));
};

export const refreshCitedAssets: AssetBuilder = (signals) => {
	const s = say(signals);
	return signals.ownCitedPages.slice(0, PAGES_MAX).map((cited) =>
		draft(
			"page-update",
			`${s("Rafraîchir", "Refresh")} — ${cited.url}`,
			cited.url,
			{
				url: cited.url,
				notes: s(
					`Citée ${cited.citations} fois par les IA : vérifier chaque information, ajouter la date de mise à jour et une FAQ.`,
					`Cited ${cited.citations} times by AI: check every statement, add the update date and an FAQ.`,
				),
			},
			[],
			{ kind: "update", questions: [], promptIds: [], competitors: [] },
		),
	);
};

const FANOUT_MAX = 8;
/** A search counts as covered when at least half its words appear in the site's titles and headings. */
const COVERED_SHARE = 0.5;

export function uncoveredSearches(signals: KitSignals): string[] {
	const covered = (signals.site?.pages ?? [])
		.flatMap((page) => [page.title, ...page.h1, ...page.headings])
		.join(" ")
		.toLowerCase();
	return signals.fanout
		.map((row) => row.query)
		.filter((query) => {
			const words = promptWords(query).filter((word) => word.length > RELATED_MAX);
			return words.length && words.filter((word) => covered.includes(word)).length < words.length * COVERED_SHARE;
		})
		.slice(0, FANOUT_MAX);
}

export const fanoutAssets: AssetBuilder = (signals) =>
	faqAsset(
		signals,
		faqItems(
			signals,
			uncoveredSearches(signals).map((query) => (query.endsWith("?") ? query : `${query} ?`)),
		),
	);

const SEARCH_POSITION = 10;
const SEARCH_IMPRESSIONS = 10;

export function weakSearchQuestions(signals: KitSignals): string[] {
	return signals.searchQueries
		.filter((row) => row.impressions >= SEARCH_IMPRESSIONS && row.position > SEARCH_POSITION)
		.map((row) => row.query)
		.filter(
			(query) => promptShape(query) !== "answer" || query.trim().endsWith("?") || query.split(" ").length > RELATED_MAX,
		)
		.slice(0, FANOUT_MAX);
}

export const searchQuestionAssets: AssetBuilder = (signals) =>
	faqAsset(signals, faqItems(signals, weakSearchQuestions(signals)));

export const accuracyAssets: AssetBuilder = (signals) => {
	const s = say(signals);
	const lines = signals.accuracyErrors.map((error) =>
		s(
			`- ${error.factLabel} : écrire « ${error.expected} » (les IA disent « ${error.stated} »)`,
			`- ${error.factLabel}: state “${error.expected}” (AI says “${error.stated}”)`,
		),
	);
	if (!lines.length) return [];
	return [
		draft(
			"page-update",
			s("Rétablir les faits sur votre site", "Set the facts straight on your site"),
			`${new URL(signals.brand.website).origin}/`,
			{
				url: `${new URL(signals.brand.website).origin}/`,
				appendMarkdown: [
					`## ${s("En bref", "At a Glance")}`,
					"",
					...signals.accuracyErrors.map((error) => `- **${error.factLabel}** : ${error.expected}`),
				].join("\n"),
				notes: lines.join("\n"),
			},
			[
				s(
					"Mettre la valeur exacte, en texte, sur la page À propos et dans le pied de page.",
					"Put the exact value, as text, on the About page and in the footer.",
				),
			],
		),
	];
};

export const questionHeadingAssets: AssetBuilder = (signals) => {
	const s = say(signals);
	const questions = realQuestions(signals, RELATED_MAX);
	if (!questions.length) return [];
	return contentPages(signals)
		.filter((page) => !page.questionHeadings && page.kind !== "home")
		.slice(0, RELATED_MAX)
		.map((page) =>
			pageUpdate(
				page,
				s("Intertitres en questions", "Question headings"),
				questions
					.map(
						(question) =>
							`## ${question}\n\n${todo(signals.brand.language, s("réponse directe en 2 phrases", "direct answer in 2 sentences"))}`,
					)
					.join("\n\n"),
				s(
					"Formuler les intertitres comme les questions des clients et y répondre dès la première phrase.",
					"Phrase headings as customers' questions and answer them in the first sentence.",
				),
			),
		);
};

// ── Off-site ───────────────────────────────────────────────────────────────

export const citedPagesOutreach: AssetBuilder = (signals) => {
	const pages = signals.citedSources.filter((page) => page.verdict === "absent" && page.competitors.length);
	return pages.length
		? [
				textFile(
					say(signals)("Messages aux pages citées par les IA", "Messages to pages AI cites"),
					"pages-citees-demandes.md",
					buildOutreach(signals, pages),
				),
			]
		: [];
};

export const mentionsOutreach: AssetBuilder = (signals) => {
	const pages = signals.citedSources.filter((page) => page.verdict === "mention");
	return pages.length
		? [
				textFile(
					say(signals)("Demandes de lien", "Link requests"),
					"demandes-de-lien.md",
					buildOutreach(signals, pages),
				),
			]
		: [];
};

export const linkGapOutreach: AssetBuilder = (signals) => {
	const pages = signals.linkGap.map((site) => ({
		url: `https://${site.domain}`,
		competitors: site.competitors,
		verdict: "absent",
	}));
	return pages.length
		? [
				textFile(
					say(signals)("Sites qui citent vos concurrents", "Sites linking to competitors"),
					"sites-concurrents.md",
					buildOutreach(signals, pages),
				),
			]
		: [];
};

export const directoriesAssets: AssetBuilder = (signals, context) => {
	const pack = buildDirectoriesPack(signals, context.description);
	const s = say(signals);
	return [
		textFile(s("Pack annuaires (NAP)", "Directory pack (NAP)"), "pack-annuaires.md", pack.guide),
		textFile(
			s("Liste des annuaires (tableur)", "Directory list (spreadsheet)"),
			"annuaires.csv",
			pack.csv,
			[],
			"text/csv",
		),
	];
};

export const pressAssets: AssetBuilder = (signals, context) => {
	const s = say(signals);
	return [
		textFile(
			s("Communiqué de presse", "Press release"),
			"communique-de-presse.md",
			buildPressRelease(signals, context.description),
		),
		textFile(s("Pitch journaliste", "Journalist pitch"), "pitch-journaliste.md", buildJournalistPitch(signals)),
	];
};

export const correctionAssets: AssetBuilder = (signals) =>
	signals.accuracyErrors.length
		? [
				textFile(
					say(signals)("Demandes de correction", "Correction requests"),
					"demandes-de-correction.md",
					buildCorrectionRequests(signals),
				),
			]
		: [];

// ── Local ──────────────────────────────────────────────────────────────────

export const gbpAssets: AssetBuilder = (signals, context) => [
	textFile("Google Business Profile", "google-business-profile.md", buildGbpGuide(signals, context.description)),
];

export const localBusinessAssets: AssetBuilder = (signals) => {
	const built = buildLocalBusiness(signals);
	if (!built) return [];
	return [draft("local-business", "LocalBusiness", null, { json: built.json }, missingNote(signals, built))];
};

export const reviewAssets: AssetBuilder = (signals) => [
	textFile(
		say(signals)("Modèles de demande d’avis", "Review request templates"),
		"demandes-avis.md",
		buildReviewRequests(signals),
	),
];

export const cityPageAssets: AssetBuilder = (signals) => {
	const s = say(signals);
	return signals.facts
		.filter((item) => item.category === "service-area" && item.value.trim())
		.slice(0, PAGES_MAX)
		.map((area) => {
			const question = s(`${signals.brand.name} à ${area.value}`, `${signals.brand.name} in ${area.value}`);
			return pageDraft(signals, bestOfPage(signals, question, area.value));
		});
};

// ── E-commerce ─────────────────────────────────────────────────────────────

export const productFeedAssets: AssetBuilder = (signals) => {
	const s = say(signals);
	const source = `${new URL(signals.brand.website).origin}/`;
	const notes = [
		s(
			"Réglage du flux : le canal d’application le génère depuis votre catalogue (WooCommerce, Shopify…). Vérifiez prix, stock et identifiants (GTIN).",
			"Feed settings: the apply channel builds it from your catalog (WooCommerce, Shopify…). Check prices, stock and identifiers (GTIN).",
		),
	];
	return [
		draft(
			"product-feed",
			s("Flux produits ChatGPT", "ChatGPT product feed"),
			null,
			{ format: "openai", source },
			notes,
		),
		draft(
			"product-feed",
			s("Flux Google Merchant Center", "Google Merchant Center feed"),
			null,
			{ format: "google-merchant", source },
			notes,
		),
	];
};

export const policiesAssets: AssetBuilder = (signals) => {
	const s = say(signals);
	const locale = signals.brand.language;
	const title = s("Livraison, retours et remboursements", "Shipping, Returns and Refunds");
	return [
		pageDraft(signals, {
			title,
			slug: s("livraison-retours", "shipping-returns"),
			postType: "page",
			markdown: [
				`## ${s("Livraison", "Shipping")}`,
				"",
				`- ${s("Zones", "Areas")} : ${
					signals.facts
						.filter((item) => item.category === "service-area")
						.map((item) => item.value)
						.join(", ") || todo(locale, s("zones livrées", "areas served"))
				}`,
				`- ${s("Délais", "Lead times")} : ${todo(locale, s("délais réels", "real lead times"))}`,
				`- ${s("Frais", "Fees")} : ${todo(locale, s("frais", "fees"))}`,
				"",
				`## ${s("Retours et remboursements", "Returns and Refunds")}`,
				"",
				todo(
					locale,
					s("conditions, délai de retour, mode de remboursement", "conditions, return window, refund method"),
				),
			].join("\n"),
		}),
	];
};
