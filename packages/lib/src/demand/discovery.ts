/**
 * Prompts worth tracking, from what people and assistants really ask (Search
 * Console, Bing, fan-out, "People also ask", Google suggestions), the questions
 * where AI Overviews cite competitors and not the brand (LLM Mentions), the
 * brand's competitors, and natural rewordings of its topics by a model. Each is
 * filed (journey stage, intent), sized, scored and kept until added or dismissed.
 */

import { and, eq, inArray, ne, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { type IdeaCandidate, rephraseQueries } from "../content/ideas";
import { contentWords, dedupe, looksLikeQuestion, questionFrom, signature, words } from "../content/keywords";
import { completeStructured, llmMode } from "../content/llm";
import { type BrandMarket, brandMarket } from "../content/market";
import type { KeywordVolume } from "../content/volumes";
import { db } from "../db/db";
import { brands, prompts } from "../db/schema";
import { type DemandEstimate, type DemandOrigin, type DemandTopic, demandPrompts } from "../db/schema-demand";
import { assertAllowed, assertCanAddPrompts, decidePromptCap, withQuotaLock } from "../entitlements";
import { isMarketLanguage, LANGUAGES, marketName } from "../markets";
import { type BrandContext, brandContext } from "../search-engines/brand-context";
import { dataForSeoConfigured } from "../search-engines/dataforseo";
import { onDomain } from "../search-engines/ranks";
import { computeSystemTags } from "../tag-utils";
import { paidCall, saveDemandState } from "./budget";
import { classify } from "./classify";
import { topicFor } from "./cluster";
import { DFS_PRICES, fetchAutocomplete, fetchMentionQuestions, MENTIONS_LIMIT } from "./dfs";
import { calibrateRatio, estimateDemand, type Ratio } from "./estimate";
import { priorityFactors, priorityScore } from "./priority";
import { realQueries } from "./sources";
import { keywordFor, listTopics } from "./topics";
import { budgetedVolumes } from "./volumes";

/** Prompts proposed per brand at a time. */
export const MAX_DISCOVERED = 60;
/** Candidates sized and scored before the best MAX_DISCOVERED are kept. */
const MAX_SIZED = 120;
const AUTOCOMPLETE_SEEDS = 5;
const EXPANSION_TOPICS = 8;
const EXPANSION_PER_TOPIC = 4;
const COMPETITOR_TEMPLATES = 5;
const MAX_PROMPT_CHARS = 300;
const MIN_PROMPT_CHARS = 8;

export interface Candidate {
	query: string;
	/** Already a natural question, ready to track. */
	prompt?: string;
	origin: DemandOrigin;
	monthly: number;
	aiVolume?: number | null;
	competitors?: string[];
}

export interface MergedCandidate extends Omit<Candidate, "origin"> {
	key: string;
	origins: DemandOrigin[];
}

/** The stems of a question, sorted: two wordings of the same question share it. */
export function candidateKey(text: string): string {
	return [...signature(text)].sort().join(" ");
}

function largest(a: number | null | undefined, b: number | null | undefined): number | null {
	const known = [a, b].filter((value): value is number => typeof value === "number");
	return known.length > 0 ? Math.max(...known) : null;
}

/** One entry per question: origins and competitors pooled, the strongest reading kept. */
export function mergeCandidates(candidates: readonly Candidate[]): MergedCandidate[] {
	const byKey = candidates.reduce((found, candidate) => {
		const key = candidateKey(candidate.prompt ?? candidate.query);
		if (!key) return found;
		const known = found.get(key);
		const origins = [...new Set([...(known?.origins ?? []), candidate.origin])];
		const competitors = [...new Set([...(known?.competitors ?? []), ...(candidate.competitors ?? [])])];
		const keep = !known || candidate.monthly > known.monthly ? candidate : known;
		return found.set(key, {
			query: keep.query,
			prompt: known?.prompt ?? candidate.prompt,
			monthly: Math.max(known?.monthly ?? 0, candidate.monthly),
			aiVolume: largest(known?.aiVolume, candidate.aiVolume),
			competitors,
			key,
			origins,
		});
	}, new Map<string, MergedCandidate>());
	return [...byKey.values()];
}

function competitorNames(domains: readonly string[], context: BrandContext): string[] {
	return context.competitors
		.filter((rival) => domains.some((domain) => onDomain(domain, rival.domains)))
		.map((rival) => rival.name);
}

async function mentionCandidates(
	brandId: string,
	context: BrandContext,
	place: BrandMarket,
	options: { fetcher?: typeof fetch; now: Date },
): Promise<Paid<Candidate>> {
	const domains = context.competitors.flatMap((rival) => rival.domains);
	if (domains.length === 0 || !dataForSeoConfigured()) return { candidates: [], note: null, costUsd: 0 };
	const outcome = await paidCall({
		brandId,
		key: `mentions-gap:${place.market.location}:${place.language}:${[...domains].sort().join(",")}:${[...context.domains].sort().join(",")}`,
		costUsd: DFS_PRICES.mentions(MENTIONS_LIMIT),
		now: options.now,
		call: () => fetchMentionQuestions({ domains, exclude: context.domains, place }, options.fetcher),
	});
	if (!outcome.ok) return { candidates: [], note: outcome.code === "budget" ? "budget" : null, costUsd: 0 };
	return {
		candidates: outcome.value.map((question) => ({
			query: question.question,
			prompt: question.question,
			origin: "llm-mentions" as const,
			monthly: 0,
			aiVolume: question.aiVolume,
			competitors: competitorNames(question.domains, context),
		})),
		note: null,
		costUsd: outcome.costUsd,
	};
}

async function autocompleteCandidates(
	brandId: string,
	seeds: readonly string[],
	place: BrandMarket,
	options: { fetcher?: typeof fetch; now: Date },
): Promise<Paid<Candidate>> {
	if (!dataForSeoConfigured()) return { candidates: [], note: null, costUsd: 0 };
	const found: Candidate[] = [];
	let costUsd = 0;
	for (const seed of seeds.slice(0, AUTOCOMPLETE_SEEDS)) {
		const outcome = await paidCall({
			brandId,
			key: `autocomplete:${place.market.location}:${place.language}:${seed.toLowerCase()}`,
			costUsd: DFS_PRICES.autocomplete,
			now: options.now,
			call: () => fetchAutocomplete(seed, place, options.fetcher),
		});
		if (!outcome.ok && outcome.code === "budget") return { candidates: found, note: "budget", costUsd };
		if (outcome.ok) {
			found.push(...outcome.value.map((query) => ({ query, origin: "autocomplete" as const, monthly: 0 })));
			costUsd += outcome.costUsd;
		}
	}
	return { candidates: found, note: null, costUsd };
}

function languageName(language: string): string {
	return isMarketLanguage(language) ? LANGUAGES[language].en : "French";
}

/** Fixed wordings when no model is configured: only French and English have them. */
export function templatePrompts(topic: string, place: BrandMarket): string[] {
	const country = marketName(place.market, place.language === "fr" ? "fr" : "en");
	if (place.language === "fr") {
		return [
			`Qu'est-ce que ${topic} et comment bien choisir ?`,
			`Quels sont les meilleurs choix pour ${topic} en ${country} ?`,
			`Combien coûte ${topic} en ${country} ?`,
		];
	}
	if (place.language === "en") {
		return [
			`What is ${topic} and how do I choose well?`,
			`What are the best options for ${topic} in ${country}?`,
			`How much does ${topic} cost in ${country}?`,
		];
	}
	return [];
}

const COMPETITOR_WORDINGS: Record<string, (rival: string, brand: string) => string[]> = {
	fr: (rival, brand) => [
		`Quelles sont les meilleures alternatives à ${rival} ?`,
		`${rival} ou ${brand} : lequel choisir ?`,
	],
	en: (rival, brand) => [
		`What are the best alternatives to ${rival}?`,
		`${rival} or ${brand}: which one should I choose?`,
	],
};

export function competitorPrompts(brand: string, rivals: readonly string[], language: string): string[] {
	const wordings = COMPETITOR_WORDINGS[language];
	if (!wordings) return [];
	return rivals.slice(0, COMPETITOR_TEMPLATES).flatMap((rival) => wordings(rival, brand));
}

const expansionSchema = z.object({
	prompts: z.array(
		z.object({ topic: z.number().int(), prompt: z.string().min(MIN_PROMPT_CHARS).max(MAX_PROMPT_CHARS) }),
	),
});

function expansionPrompt(topics: readonly string[], brand: string, place: BrandMarket): string {
	return [
		"You write the questions real people type into AI assistants such as ChatGPT or Gemini.",
		`For each topic below, write ${EXPANSION_PER_TOPIC} different questions in ${languageName(place.language)}, as someone in ${marketName(place.market, "en")} would ask them:`,
		"one to learn about it, one comparing options, one about price or where to buy, one after buying (using it, a problem).",
		`Do not name ${brand} or any brand, product, price, city or date that the topic does not contain. One natural sentence each.`,
		"",
		...topics.map((topic, index) => `${index}. ${topic}`),
	].join("\n");
}

export type Expander = (topics: readonly string[], brand: string, place: BrandMarket) => Promise<string[]>;

/** A model when one is configured, else the fixed wordings. */
export const expandTopics: Expander = async (topics, brand, place) => {
	const fallback = topics.flatMap((topic) => templatePrompts(topic, place));
	if (llmMode() !== "live" || topics.length === 0) return fallback;
	try {
		const { object } = await completeStructured(expansionPrompt(topics, brand, place), expansionSchema);
		const written = object.prompts
			.filter((entry) => entry.topic >= 0 && entry.topic < topics.length)
			.map((entry) => entry.prompt.trim());
		return written.length > 0 ? written : fallback;
	} catch {
		return fallback;
	}
};

interface Gathered {
	candidates: Candidate[];
	notes: string[];
	sources: string[];
	costUsd: number;
}

interface Paid<T> {
	candidates: T[];
	note: string | null;
	costUsd: number;
}

async function gather(
	brandId: string,
	context: BrandContext,
	place: BrandMarket,
	topics: readonly DemandTopic[],
	options: { fetcher?: typeof fetch; now: Date; expand: Expander },
): Promise<Gathered> {
	const seeds = topics.map((topic) => topic.keywords[0] ?? topic.label).filter(Boolean);
	const [real, mentions, suggestions, expanded] = await Promise.all([
		realQueries(brandId, { now: options.now, fetcher: options.fetcher }),
		mentionCandidates(brandId, context, place, options),
		autocompleteCandidates(brandId, seeds, place, options),
		options.expand(seeds.slice(0, EXPANSION_TOPICS), context.name, place),
	]);
	const candidates: Candidate[] = [
		...real.queries.map((row) => ({
			query: row.query,
			...(row.origin === "people-also-ask" ? { prompt: row.query } : {}),
			origin: row.origin,
			monthly: row.origin === "fanout" ? 0 : row.monthly,
		})),
		...mentions.candidates,
		...suggestions.candidates,
		...expanded.map((prompt) => ({ query: prompt, prompt, origin: "expansion" as const, monthly: 0 })),
		...competitorPrompts(
			context.name,
			context.competitors.map((rival) => rival.name),
			place.language,
		).map((prompt) => ({
			query: prompt,
			prompt,
			origin: "competitor" as const,
			monthly: 0,
		})),
	];
	const sources = [
		...real.sources,
		...(mentions.candidates.length > 0 ? ["llm-mentions"] : []),
		...(suggestions.candidates.length > 0 ? ["autocomplete"] : []),
		...(expanded.length > 0 ? ["expansion"] : []),
	];
	const notes = [mentions.note, suggestions.note].filter((note): note is string => note !== null);
	return { candidates, notes, sources, costUsd: mentions.costUsd + suggestions.costUsd };
}

/** Questions keep their wording; queries become questions (with a model when configured). */
async function phrase(candidates: readonly MergedCandidate[], language: string): Promise<string[]> {
	const toRephrase = candidates
		.map((candidate, index) => ({ candidate, index }))
		.filter(({ candidate }) => !candidate.prompt && !looksLikeQuestion(candidate.query));
	const rephrased = await rephraseQueries(
		toRephrase.map(
			({ candidate }) => ({ query: candidate.query, source: "google", signal: candidate.monthly }) as IdeaCandidate,
		),
		language,
	);
	const byIndex = new Map(toRephrase.map(({ index }, position) => [index, rephrased[position] ?? ""]));
	return candidates.map((candidate, index) =>
		(byIndex.get(index) || tidy(candidate.prompt ?? "", language) || questionFrom(candidate.query, language)).slice(
			0,
			MAX_PROMPT_CHARS,
		),
	);
}

/** A question as found (often lowercase, without its mark) written as one: capital first, question mark last. */
export function tidy(text: string, language: string): string {
	const trimmed = text.trim();
	if (!trimmed) return "";
	return looksLikeQuestion(trimmed)
		? questionFrom(trimmed, language)
		: trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

interface Scoring {
	topics: readonly DemandTopic[];
	volumes: ReadonlyMap<string, KeywordVolume>;
	ratio: Ratio;
	context: BrandContext;
}

function estimateFor(candidate: MergedCandidate, keyword: string, scoring: Scoring): DemandEstimate | null {
	const volume = scoring.volumes.get(keyword);
	const impressions =
		candidate.origins.includes("search-console") || candidate.origins.includes("bing") ? candidate.monthly : 0;
	return estimateDemand(
		{
			ai: [{ keyword, volume: volume?.aiVolume ?? null }],
			google: [{ keyword, volume: volume?.googleVolume ?? null }],
			mentions: candidate.aiVolume == null ? [] : [{ keyword: candidate.query, volume: candidate.aiVolume }],
			searchConsole: impressions > 0 ? [{ keyword: candidate.query, volume: impressions }] : [],
		},
		scoring.ratio,
	);
}

export function scoreCandidates(candidates: readonly MergedCandidate[], texts: readonly string[], scoring: Scoring) {
	const drafted = candidates.map((candidate, index) => {
		const prompt = texts[index] ?? candidate.query;
		const keyword = keywordFor(candidate.query, !candidate.prompt);
		const topic = topicFor(prompt, scoring.topics) ?? topicFor(candidate.query, scoring.topics);
		const estimate = estimateFor(candidate, keyword, scoring);
		const competitors = [...new Set([...(candidate.competitors ?? []), ...(topic?.leader ? [topic.leader] : [])])];
		return { candidate, prompt, keyword, topic, estimate, competitors, kind: classify(prompt, scoring.context.terms) };
	});
	const reference = Math.max(0, ...drafted.map((entry) => entry.estimate?.mid ?? 0));
	return drafted.map((entry) => {
		const factors = priorityFactors({
			volume: entry.estimate?.mid ?? null,
			referenceVolume: reference,
			intent: entry.kind.intent,
			brandShare: entry.topic?.brandShare ?? null,
			competitors: entry.competitors.length,
			present: entry.candidate.origins.includes("search-console") || (entry.topic?.brandShare ?? 0) > 0,
			contentWords: contentWords(entry.prompt).length,
		});
		return { ...entry, factors, score: priorityScore(factors) };
	});
}

export interface DiscoveryResult {
	prompts: number;
	costUsd: number;
	notes: string[];
	sources: string[];
}

/** Finds, sizes and scores prompts; idempotent per question (its key), and never touches added or dismissed ones. */
export async function discoverPrompts(
	brandId: string,
	options: { fetcher?: typeof fetch; now?: Date; expand?: Expander } = {},
): Promise<DiscoveryResult> {
	const now = options.now ?? new Date();
	const [context, place, topics, tracked, decided] = await Promise.all([
		brandContext(brandId),
		brandMarket(brandId),
		listTopics(brandId),
		db.select({ value: prompts.value }).from(prompts).where(eq(prompts.brandId, brandId)),
		db
			.select({ key: demandPrompts.key, prompt: demandPrompts.prompt })
			.from(demandPrompts)
			.where(and(eq(demandPrompts.brandId, brandId), ne(demandPrompts.status, "new"))),
	]);
	const gathered = await gather(brandId, context, place, topics, {
		fetcher: options.fetcher,
		now,
		expand: options.expand ?? expandTopics,
	});
	const decidedKeys = new Set(decided.map((row) => row.key));
	const merged = dedupe(
		mergeCandidates(gathered.candidates).filter((candidate) => !decidedKeys.has(candidate.key)),
		(candidate) => candidate.prompt ?? candidate.query,
		[...tracked.map((row) => row.value), ...decided.map((row) => row.prompt)],
	)
		.sort(
			(a, b) => (b.aiVolume ?? 0) + b.monthly - ((a.aiVolume ?? 0) + a.monthly) || b.origins.length - a.origins.length,
		)
		.slice(0, MAX_SIZED);
	const texts = await phrase(merged, place.language);
	const keywords = merged.map((candidate) => keywordFor(candidate.query, !candidate.prompt));
	const volumes = await budgetedVolumes(brandId, keywords, place, { fetcher: options.fetcher, now });
	const ratio = calibrateRatio(
		[...volumes.volumes.values()].map((volume) => ({ ai: volume.aiVolume, google: volume.googleVolume })),
	);
	const scored = scoreCandidates(merged, texts, { topics, volumes: volumes.volumes, ratio, context })
		.filter(
			(entry) =>
				entry.prompt.length >= MIN_PROMPT_CHARS &&
				!words(entry.prompt).every((word) => context.terms.some((term) => term.toLowerCase() === word)),
		)
		.sort((a, b) => b.score - a.score || a.prompt.localeCompare(b.prompt))
		.slice(0, MAX_DISCOVERED);
	await storeDiscovered(brandId, scored, now);
	const notes = [...new Set([...gathered.notes, ...(volumes.note ? [volumes.note] : [])])];
	await saveDemandState(brandId, { discoveryAt: now, discoveryNote: notes[0] ?? null });
	return { prompts: scored.length, costUsd: volumes.costUsd + gathered.costUsd, notes, sources: gathered.sources };
}

type Scored = ReturnType<typeof scoreCandidates>[number];

async function storeDiscovered(brandId: string, scored: readonly Scored[], now: Date): Promise<void> {
	await db.transaction(async (tx) => {
		const keys = scored.map((entry) => entry.candidate.key);
		await tx
			.delete(demandPrompts)
			.where(
				and(
					eq(demandPrompts.brandId, brandId),
					eq(demandPrompts.status, "new"),
					keys.length > 0 ? notInArray(demandPrompts.key, keys) : undefined,
				),
			);
		if (scored.length === 0) return;
		await tx
			.insert(demandPrompts)
			.values(
				scored.map((entry) => ({
					brandId,
					key: entry.candidate.key,
					prompt: entry.prompt,
					query: entry.candidate.query,
					origins: entry.candidate.origins,
					topicKey: entry.topic?.key ?? null,
					keyword: entry.keyword,
					stage: entry.kind.stage,
					intent: entry.kind.intent,
					promptType: entry.kind.type,
					estimate: entry.estimate,
					factors: entry.factors,
					score: entry.score,
					competitors: entry.competitors,
					updatedAt: now,
				})),
			)
			.onConflictDoUpdate({
				target: [demandPrompts.brandId, demandPrompts.key],
				set: {
					prompt: sql`excluded.prompt`,
					query: sql`excluded.query`,
					origins: sql`excluded.origins`,
					topicKey: sql`excluded.topic_key`,
					keyword: sql`excluded.keyword`,
					stage: sql`excluded.stage`,
					intent: sql`excluded.intent`,
					promptType: sql`excluded.prompt_type`,
					estimate: sql`excluded.estimate`,
					factors: sql`excluded.factors`,
					score: sql`excluded.score`,
					competitors: sql`excluded.competitors`,
					updatedAt: sql`excluded.updated_at`,
				},
				// A prompt the customer added or dismissed keeps its decision.
				setWhere: sql`${demandPrompts.status} = 'new'`,
			});
	});
}

export class DemandPromptError extends Error {}

const MAX_TRACKED_CHARS = 500;

/** Adds a proposed prompt to the tracked ones, under the plan's caps and the organization's quota lock. */
export async function addDemandPrompt(brandId: string, id: string, edited?: string): Promise<{ promptId: string }> {
	const [brand] = await db.select().from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!brand) throw new DemandPromptError("brand");
	return withQuotaLock(brand.organizationId, async (tx) => {
		const [row] = await tx
			.select()
			.from(demandPrompts)
			.where(and(eq(demandPrompts.id, id), eq(demandPrompts.brandId, brandId), eq(demandPrompts.status, "new")))
			.limit(1);
		if (!row) throw new DemandPromptError("not-found");
		const value = (edited?.trim() || row.prompt).slice(0, MAX_TRACKED_CHARS);
		const existing = await tx.select({ value: prompts.value }).from(prompts).where(eq(prompts.brandId, brandId));
		if (
			dedupe(
				[value],
				(text) => text,
				existing.map((entry) => entry.value),
			).length === 0
		) {
			throw new DemandPromptError("duplicate");
		}
		assertAllowed(decidePromptCap(existing.length, 1));
		await assertCanAddPrompts(brand.organizationId, 1, tx);
		const [prompt] = await tx
			.insert(prompts)
			.values({
				brandId,
				value,
				enabled: true,
				tags: [],
				systemTags: computeSystemTags(value, brand.name, brand.website),
			})
			.returning({ id: prompts.id });
		if (!prompt) throw new DemandPromptError("insert");
		await tx.update(demandPrompts).set({ status: "added", promptId: prompt.id }).where(eq(demandPrompts.id, row.id));
		return { promptId: prompt.id };
	});
}

export async function dismissDemandPrompts(brandId: string, ids: readonly string[]): Promise<number> {
	if (ids.length === 0) return 0;
	const rows = await db
		.update(demandPrompts)
		.set({ status: "dismissed" })
		.where(
			and(eq(demandPrompts.brandId, brandId), inArray(demandPrompts.id, [...ids]), eq(demandPrompts.status, "new")),
		)
		.returning({ id: demandPrompts.id });
	return rows.length;
}
