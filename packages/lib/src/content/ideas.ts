/**
 * Prompt research: the questions people already type (Search Console, Bing) and
 * the searches assistants run while answering (fan-out), turned into natural
 * prompts the brand doesn't track yet, with their estimated demand.
 */

import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/db";
import { brands, prompts } from "../db/schema";
import { promptDemand, promptIdeas } from "../db/schema-content";
import { assertAllowed, assertCanAddPrompts, decidePromptCap, withQuotaLock } from "../entitlements";
import { isMarketLanguage, LANGUAGES } from "../markets";
import { dataForSeoConfigured, dataForSeoErrorCode } from "../search-engines/dataforseo";
import { type BingSnapshot, type GoogleSnapshot, latestSnapshot } from "../search-engines/sync";
import { computeSystemTags } from "../tag-utils";
import { contentWords, dedupe, extractKeywords, keywordSafe, questionFrom, words } from "./keywords";
import { completeStructured, llmMode } from "./llm";
import { brandMarket } from "./market";
import { saveContentSettings } from "./settings";
import { fanoutQueries } from "./signals";
import { cachedVolumes, type KeywordVolume } from "./volumes";

export type IdeaSource = "google" | "bing" | "fanout";

export interface IdeaCandidate {
	query: string;
	source: IdeaSource;
	signal: number;
}

/** Ideas kept per research: enough to choose from, few enough to read. */
export const MAX_IDEAS = 40;
/** A query needs this many meaningful words, besides the brand's name, to be a question worth tracking. */
const MIN_IDEA_WORDS = 2;
const FANOUT_DAYS = 60;
const DAY_MS = 86_400_000;

export interface CandidateInputs {
	google?: GoogleSnapshot | null;
	bing?: BingSnapshot | null;
	fanout?: { query: string; runs: number }[];
	brandTerms: readonly string[];
}

/** Every query once (summing what each source saw), strongest signal first, the brand's name alone left out. */
export function candidatesFrom(inputs: CandidateInputs): IdeaCandidate[] {
	const brandWords = new Set(inputs.brandTerms.flatMap(words));
	const raw: IdeaCandidate[] = [
		...(inputs.google?.performance.queries ?? []).map((row) => ({
			query: row.key,
			source: "google" as const,
			signal: row.impressions,
		})),
		...(inputs.bing?.queries ?? []).map((row) => ({
			query: row.query,
			source: "bing" as const,
			signal: row.impressions,
		})),
		...(inputs.fanout ?? []).map((row) => ({ query: row.query, source: "fanout" as const, signal: row.runs })),
	];
	const merged = raw
		.filter(
			(candidate) => contentWords(candidate.query).filter((word) => !brandWords.has(word)).length >= MIN_IDEA_WORDS,
		)
		.reduce((byQuery, candidate) => {
			const key = words(candidate.query).join(" ");
			const known = byQuery.get(key);
			const strongest = !known || candidate.signal > known.signal ? candidate : known;
			byQuery.set(key, { ...strongest, signal: (known?.signal ?? 0) + candidate.signal });
			return byQuery;
		}, new Map<string, IdeaCandidate>());
	return [...merged.values()].sort((a, b) => b.signal - a.signal);
}

const PROMPT_MIN_CHARS = 3;
const PROMPT_MAX_CHARS = 300;
const rephraseSchema = z.object({
	prompts: z.array(
		z.object({ index: z.number().int(), prompt: z.string().min(PROMPT_MIN_CHARS).max(PROMPT_MAX_CHARS) }),
	),
});

function rephrasePrompt(candidates: readonly IdeaCandidate[], language: string): string {
	const lines = candidates.map((candidate, index) => `${index}. ${candidate.query}`).join("\n");
	return [
		"You turn search queries into the questions a person would type into an AI assistant such as ChatGPT.",
		`Write each question in ${isMarketLanguage(language) ? LANGUAGES[language].en : "French"}, as one natural sentence, without inventing details (no brand, price, city or date that the query does not contain).`,
		"Keep the intent of the query. Return one entry per query with the same index.",
		"",
		lines,
	].join("\n");
}

export type Rephraser = (candidates: readonly IdeaCandidate[], language: string) => Promise<string[]>;

/** A model when one is configured, else a fixed template: never an empty list. */
export const rephraseQueries: Rephraser = async (candidates, language) => {
	const fallback = candidates.map((candidate) => questionFrom(candidate.query, language));
	if (llmMode() !== "live" || candidates.length === 0) return fallback;
	try {
		const { object } = await completeStructured(rephrasePrompt(candidates, language), rephraseSchema);
		const byIndex = new Map(object.prompts.map((entry) => [entry.index, entry.prompt.trim()]));
		return fallback.map((text, index) => byIndex.get(index) || text);
	} catch {
		return fallback;
	}
};

export type IdeasResearch = { ok: true; ideas: number; volumes: boolean; volumeError: string | null };

const keywordFor = (query: string) => extractKeywords(query)[0] ?? keywordSafe(query);

async function volumesFor(
	keywords: string[],
	brandId: string,
	fetcher: typeof fetch | undefined,
): Promise<{ volumes: Map<string, KeywordVolume>; error: string | null }> {
	if (!dataForSeoConfigured()) return { volumes: new Map(), error: "not-configured" };
	try {
		const result = await cachedVolumes(keywords, await brandMarket(brandId), { fetcher });
		return { volumes: result.volumes, error: result.errors.ai && result.errors.google ? result.errors.ai : null };
	} catch (error) {
		return { volumes: new Map(), error: dataForSeoErrorCode(error) };
	}
}

const demandOf = (idea: { aiVolume: number | null; googleVolume: number | null }) =>
	idea.aiVolume ?? idea.googleVolume ?? -1;

export async function researchPromptIdeas(
	brandId: string,
	options: { fetcher?: typeof fetch; now?: Date; rephrase?: Rephraser } = {},
): Promise<IdeasResearch> {
	const now = options.now ?? new Date();
	const [brand] = await db.select().from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!brand) throw new Error("brand");
	const [existing, dismissed, google, bing, fanout, place] = await Promise.all([
		db.select({ value: prompts.value }).from(prompts).where(eq(prompts.brandId, brandId)),
		db
			.select({ query: promptIdeas.query, prompt: promptIdeas.prompt })
			.from(promptIdeas)
			.where(and(eq(promptIdeas.brandId, brandId), ne(promptIdeas.status, "new"))),
		latestSnapshot<GoogleSnapshot>(brandId, "google"),
		latestSnapshot<BingSnapshot>(brandId, "bing"),
		fanoutQueries(brandId, new Date(now.getTime() - FANOUT_DAYS * DAY_MS)),
		brandMarket(brandId),
	]);
	const known = [...existing.map((row) => row.value), ...dismissed.flatMap((row) => [row.query, row.prompt])];
	const candidates = dedupe(
		candidatesFrom({
			google: google?.data,
			bing: bing?.data,
			fanout,
			brandTerms: [brand.name, ...brand.aliases],
		}),
		(candidate) => candidate.query,
		known,
	).slice(0, MAX_IDEAS);

	const keywords = candidates.map((candidate) => keywordFor(candidate.query));
	const [{ volumes, error }, questions] = await Promise.all([
		volumesFor(keywords, brandId, options.fetcher),
		(options.rephrase ?? rephraseQueries)(candidates, place.language),
	]);
	const ideas = dedupe(
		candidates.map((candidate, index) => {
			const keyword = keywords[index] ?? "";
			const volume = volumes.get(keyword);
			return {
				brandId,
				prompt: questions[index] || questionFrom(candidate.query, place.language),
				query: candidate.query,
				source: candidate.source,
				signal: candidate.signal,
				keyword,
				aiVolume: volume?.aiVolume ?? null,
				googleVolume: volume?.googleVolume ?? null,
			};
		}),
		(idea) => idea.prompt,
		existing.map((row) => row.value),
	).sort((a, b) => demandOf(b) - demandOf(a) || b.signal - a.signal);

	await db.transaction(async (tx) => {
		await tx.delete(promptIdeas).where(and(eq(promptIdeas.brandId, brandId), eq(promptIdeas.status, "new")));
		if (ideas.length > 0) await tx.insert(promptIdeas).values(ideas);
	});
	await saveContentSettings(brandId, { ideasCheckedAt: now });
	return { ok: true, ideas: ideas.length, volumes: error === null, volumeError: error };
}

export async function listPromptIdeas(brandId: string) {
	const rows = await db
		.select()
		.from(promptIdeas)
		.where(and(eq(promptIdeas.brandId, brandId), inArray(promptIdeas.status, ["new"])));
	return rows.sort((a, b) => demandOf(b) - demandOf(a) || b.signal - a.signal);
}

/** True when `text` asks what an existing prompt already asks. */
export function repeatsExisting(text: string, existing: readonly string[]): boolean {
	return dedupe([text], (value) => value, existing).length === 0;
}

export class IdeaError extends Error {}

/** Max length of a prompt added from an idea, as the prompt editor allows. */
const MAX_PROMPT_CHARS = 500;

/**
 * Adds an idea as a tracked prompt, under the same caps as the prompt editor
 * (prompts per brand, enabled prompts per plan), inside the org's quota lock.
 */
export async function addIdeaAsPrompt(brandId: string, ideaId: string, edited?: string): Promise<{ promptId: string }> {
	const [brand] = await db.select().from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!brand) throw new IdeaError("brand");
	const place = await brandMarket(brandId);
	return withQuotaLock(brand.organizationId, async (tx) => {
		const [idea] = await tx
			.select()
			.from(promptIdeas)
			.where(and(eq(promptIdeas.id, ideaId), eq(promptIdeas.brandId, brandId), eq(promptIdeas.status, "new")))
			.limit(1);
		if (!idea) throw new IdeaError("idea");
		const value = (edited?.trim() || idea.prompt).slice(0, MAX_PROMPT_CHARS);
		const existing = await tx.select({ value: prompts.value }).from(prompts).where(eq(prompts.brandId, brandId));
		if (
			repeatsExisting(
				value,
				existing.map((row) => row.value),
			)
		)
			throw new IdeaError("duplicate");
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
		if (!prompt) throw new IdeaError("insert");
		await tx.update(promptIdeas).set({ status: "added", promptId: prompt.id }).where(eq(promptIdeas.id, idea.id));
		await tx.insert(promptDemand).values({
			promptId: prompt.id,
			brandId,
			promptValue: value,
			keywords: [idea.keyword],
			locationCode: place.market.location,
			languageCode: place.language,
			aiVolume: idea.aiVolume,
			googleVolume: idea.googleVolume,
			checkedAt: idea.aiVolume !== null || idea.googleVolume !== null ? idea.createdAt : null,
		});
		return { promptId: prompt.id };
	});
}

export async function dismissIdea(brandId: string, ideaId: string): Promise<void> {
	await db
		.update(promptIdeas)
		.set({ status: "dismissed" })
		.where(and(eq(promptIdeas.id, ideaId), eq(promptIdeas.brandId, brandId)));
}
