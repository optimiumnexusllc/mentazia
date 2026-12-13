/**
 * Prompt research: the questions people already type (Search Console, Bing) and
 * the searches assistants run while answering (fan-out), turned into natural
 * prompts the brand doesn't track yet, with their estimated demand.
 */

import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/db";
import { brands, prompts } from "../db/schema";
import { promptIdeas } from "../db/schema-content";
import { dataForSeoConfigured, dataForSeoErrorCode } from "../search-engines/dataforseo";
import { type BingSnapshot, type GoogleSnapshot, latestSnapshot } from "../search-engines/sync";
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
		`Write each question in ${language === "en" ? "English" : "French"}, as one natural sentence, without inventing details (no brand, price, city or date that the query does not contain).`,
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
