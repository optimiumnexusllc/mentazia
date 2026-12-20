/**
 * What to write next, from what the brand misses: prompts where assistants name
 * competitors but not the brand, the searches they run while answering, the
 * brand's own pages they already cite, and the Opportunities report.
 */

import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { citationsOfBrand, hostOnDomains } from "../citations/brand-sql";
import { db } from "../db/db";
import { brandOpportunities, citations, prompts } from "../db/schema";
import { type ContentKind, type ContentSource, promptDemand } from "../db/schema-content";
import { brandContext } from "../search-engines/brand-context";
import { dedupe, looksLikeQuestion, words } from "./keywords";
import { type FanoutQuery, fanoutQueries, type PromptVisibility, promptVisibility } from "./signals";

export interface ContentSuggestion extends ContentSource {
	kind: ContentKind;
	title: string;
	volume: number | null;
}

export interface OpportunityItem {
	category: string;
	title: string;
	why: string;
	relatedPrompts: { text: string; promptId: string | null }[];
	yourCitations?: { url: string }[];
}

export interface CitedOwnPage {
	url: string;
	citations: number;
	prompts: string[];
}

export interface GapInputs {
	visibility: PromptVisibility[];
	fanout: FanoutQuery[];
	ownPages: CitedOwnPage[];
	opportunities: OpportunityItem[];
	volumes: Map<string, number | null>;
	locale: "fr" | "en";
}

/** At least this many answers before a prompt's rates mean anything. */
const MIN_RUNS = 2;
/** The brand is "absent" below this share of answers, competitors "present" from it. */
const ABSENT_RATE = 0.25;
const PRESENT_RATE = 0.25;
const MAX_GAP_PROMPTS = 8;
const QUESTIONS_PER_PAGE = 5;
const FAQ_QUESTIONS = 8;
const MIN_FAQ_QUESTIONS = 3;
const MAX_OWN_PAGES = 3;
const MAX_COMPETITORS = 3;
const PERCENT = 100;
const KEY_LENGTH = 16;

const COMPARISON_WORDS = new Set(
	"vs versus comparatif comparaison comparer compare comparison alternative alternatives différence difference mieux better".split(
		" ",
	),
);

const KIND_LABELS: Record<ContentKind, { fr: string; en: string }> = {
	answer: { fr: "Page de réponse", en: "Answer page" },
	comparison: { fr: "Comparatif", en: "Comparison" },
	faq: { fr: "FAQ", en: "FAQ" },
	update: { fr: "Mise à jour", en: "Update" },
};

const KIND_BY_CATEGORY: Record<string, ContentKind> = { creation: "answer", "existing-content": "update" };

export function suggestionKey(kind: string, text: string): string {
	return createHash("sha256")
		.update(`${kind}:${words(text).join(" ")}`)
		.digest("hex")
		.slice(0, KEY_LENGTH);
}

const ALTERNATIVE_WORDS = new Set(["ou", "or"]);

/** "X vs Y", "alternative à X", or "Acme ou Rival ?" naming a competitor. */
function isComparison(row: PromptVisibility): boolean {
	const promptWords = words(row.value);
	if (promptWords.some((word) => COMPARISON_WORDS.has(word))) return true;
	const rivalWords = new Set(row.competitors.flatMap((competitor) => words(competitor.name)));
	return promptWords.some((word) => ALTERNATIVE_WORDS.has(word)) && promptWords.some((word) => rivalWords.has(word));
}

const pct = (part: number, whole: number) => Math.round((part / Math.max(whole, 1)) * PERCENT);

function isGap(row: PromptVisibility): boolean {
	return (
		row.runs >= MIN_RUNS && row.brandRuns / row.runs <= ABSENT_RATE && row.competitorRuns / row.runs >= PRESENT_RATE
	);
}

function gapSuggestion(row: PromptVisibility, inputs: GapInputs): ContentSuggestion {
	const fr = inputs.locale === "fr";
	const comparison = isComparison(row);
	const kind: ContentKind = comparison ? "comparison" : "answer";
	const rival = row.competitors[0];
	const related = inputs.fanout.filter((query) => query.promptIds.includes(row.promptId)).map((query) => query.query);
	const questions = dedupe([row.value, ...related], (text) => text).slice(0, QUESTIONS_PER_PAGE);
	const brandShare = pct(row.brandRuns, row.runs);
	const rivalShare = rival ? pct(rival.runs, row.runs) : pct(row.competitorRuns, row.runs);
	const label = KIND_LABELS[kind][inputs.locale];
	return {
		key: suggestionKey(kind, row.value),
		kind,
		title: fr ? `${label} : « ${row.value} »` : `${label}: “${row.value}”`,
		reason: fr
			? `Votre marque est citée dans ${brandShare} % des réponses, ${rival ? rival.name : "vos concurrents"} dans ${rivalShare} %.`
			: `Your brand is named in ${brandShare}% of answers, ${rival ? rival.name : "your competitors"} in ${rivalShare}%.`,
		questions,
		promptIds: [row.promptId],
		competitors: row.competitors.slice(0, MAX_COMPETITORS).map((competitor) => competitor.name),
		targetUrl: null,
		volume: inputs.volumes.get(row.promptId) ?? null,
	};
}

function faqSuggestion(gaps: PromptVisibility[], inputs: GapInputs): ContentSuggestion | null {
	const gapIds = new Set(gaps.map((row) => row.promptId));
	const asked = inputs.fanout
		.filter((query) => query.promptIds.some((id) => gapIds.has(id)) && looksLikeQuestion(query.query))
		.map((query) => query.query);
	const questions = dedupe([...asked, ...gaps.map((row) => row.value)], (text) => text).slice(0, FAQ_QUESTIONS);
	if (questions.length < MIN_FAQ_QUESTIONS) return null;
	const fr = inputs.locale === "fr";
	const competitors = [...new Set(gaps.flatMap((row) => row.competitors.map((competitor) => competitor.name)))];
	return {
		key: suggestionKey("faq", questions.join(" ")),
		kind: "faq",
		title: fr ? "FAQ : les questions où vos concurrents sont cités" : "FAQ: the questions where competitors are named",
		reason: fr
			? `${questions.length} questions posées aux IA, ou cherchées par elles, sur lesquelles vous êtes peu cité.`
			: `${questions.length} questions asked to, or searched by, AI assistants where you are rarely named.`,
		questions,
		promptIds: [...gapIds],
		competitors: competitors.slice(0, MAX_COMPETITORS),
		targetUrl: null,
		volume: null,
	};
}

function pagePath(url: string): string {
	try {
		return new URL(url).pathname || "/";
	} catch {
		return url;
	}
}

function updateSuggestion(page: CitedOwnPage, locale: "fr" | "en"): ContentSuggestion {
	const fr = locale === "fr";
	return {
		key: suggestionKey("update", page.url),
		kind: "update",
		title: fr ? `Mettre à jour ${pagePath(page.url)}` : `Update ${pagePath(page.url)}`,
		reason: fr
			? `Citée ${page.citations} fois par les IA : la compléter et y ajouter une FAQ la rend plus facile à reprendre.`
			: `Cited ${page.citations} times by AI: completing it and adding an FAQ makes it easier to quote.`,
		questions: page.prompts.slice(0, QUESTIONS_PER_PAGE),
		promptIds: [],
		competitors: [],
		targetUrl: page.url,
		volume: null,
	};
}

function opportunitySuggestion(item: OpportunityItem): ContentSuggestion | null {
	const kind = KIND_BY_CATEGORY[item.category];
	if (!kind) return null;
	return {
		key: suggestionKey(kind, item.title),
		kind,
		title: item.title,
		reason: item.why,
		questions: item.relatedPrompts.map((prompt) => prompt.text).slice(0, QUESTIONS_PER_PAGE),
		promptIds: item.relatedPrompts.map((prompt) => prompt.promptId).filter((id): id is string => id !== null),
		competitors: [],
		targetUrl: kind === "update" ? (item.yourCitations?.[0]?.url ?? null) : null,
		volume: null,
	};
}

/** Gaps first, by demand then by how far behind the brand is; then pages to refresh and the report's ideas. */
export function suggestContent(inputs: GapInputs): ContentSuggestion[] {
	const gaps = inputs.visibility
		.filter(isGap)
		.sort(
			(a, b) =>
				(inputs.volumes.get(b.promptId) ?? -1) - (inputs.volumes.get(a.promptId) ?? -1) ||
				b.competitorRuns / b.runs - a.competitorRuns / a.runs,
		)
		.slice(0, MAX_GAP_PROMPTS);
	const faq = faqSuggestion(gaps, inputs);
	const all = [
		...gaps.map((row) => gapSuggestion(row, inputs)),
		...(faq ? [faq] : []),
		...inputs.ownPages.slice(0, MAX_OWN_PAGES).map((page) => updateSuggestion(page, inputs.locale)),
		...inputs.opportunities.map(opportunitySuggestion).filter((item): item is ContentSuggestion => item !== null),
	];
	const seen = new Set<string>();
	return all.filter((item) => {
		if (seen.has(item.key)) return false;
		seen.add(item.key);
		return true;
	});
}

const GAP_DAYS = 30;
const CITATION_DAYS = 60;
const DAY_MS = 86_400_000;
const OWN_PAGE_ROWS = 200;

async function ownCitedPages(brandId: string, domains: string[], since: Date): Promise<CitedOwnPage[]> {
	const rows = await db
		.select({
			url: citations.url,
			domain: citations.domain,
			count: sql<number>`count(*)::int`,
			prompts: sql<string[]>`array_agg(distinct ${prompts.value})`,
		})
		.from(citations)
		.innerJoin(prompts, eq(prompts.id, citations.promptId))
		.where(
			and(
				eq(citations.brandId, brandId),
				citationsOfBrand(brandId),
				gte(citations.createdAt, since),
				hostOnDomains(citations.domain, domains),
			),
		)
		.groupBy(citations.url, citations.domain)
		.orderBy(desc(sql`count(*)`))
		.limit(OWN_PAGE_ROWS);
	return rows.map((row) => ({ url: row.url, citations: row.count, prompts: row.prompts ?? [] }));
}

async function latestOpportunities(brandId: string): Promise<OpportunityItem[]> {
	const [row] = await db
		.select({ report: brandOpportunities.report })
		.from(brandOpportunities)
		.where(eq(brandOpportunities.brandId, brandId))
		.orderBy(desc(brandOpportunities.createdAt))
		.limit(1);
	const report = row?.report as { opportunities?: OpportunityItem[] } | undefined;
	return Array.isArray(report?.opportunities) ? report.opportunities : [];
}

export async function contentSuggestions(
	brandId: string,
	locale: "fr" | "en",
	now = new Date(),
): Promise<ContentSuggestion[]> {
	const since = new Date(now.getTime() - GAP_DAYS * DAY_MS);
	const [context, visibility, opportunities] = await Promise.all([
		brandContext(brandId),
		promptVisibility(brandId, since),
		latestOpportunities(brandId),
	]);
	const gapIds = visibility.filter(isGap).map((row) => row.promptId);
	const [fanout, ownPages, demand] = await Promise.all([
		fanoutQueries(brandId, since, gapIds),
		ownCitedPages(brandId, context.domains, new Date(now.getTime() - CITATION_DAYS * DAY_MS)),
		gapIds.length > 0
			? db
					.select({ promptId: promptDemand.promptId, ai: promptDemand.aiVolume, google: promptDemand.googleVolume })
					.from(promptDemand)
					.where(inArray(promptDemand.promptId, gapIds))
			: Promise.resolve([]),
	]);
	const volumes = new Map(demand.map((row) => [row.promptId, row.ai ?? row.google]));
	return suggestContent({ visibility, fanout, ownPages, opportunities, volumes, locale });
}
