/**
 * The citation lab. A model is handed, as if its search tool had returned them,
 * the page under test and the pages AI actually cites today for the question,
 * then asked the question. Several trials, with the results shuffled each time,
 * smooth out both the model's randomness and its habit of favouring the first
 * result. It is a simulation: the real engines choose their own results, rank
 * them their own way and may never fetch the page at all.
 */

import { z } from "zod";
import type { LabPageInput } from "../db/schema-lab";
import { modelLanguageName, productLocale } from "../markets";
import type { MentionAnalyzer } from "../mention-judge";
import { type MentionConfig, normalizeDomain } from "../mentions";
import type { ModelConfig, Provider } from "../providers";
import { namesAny } from "../search-engines/cited-sources";

export interface SimSource {
	title: string;
	url: string;
	text: string;
}

export interface TrialOutcome {
	/** The page under test was cited ([n] or its URL). */
	cited: boolean;
	mentioned: boolean;
	position: number | null;
	sentiment: string | null;
	excerpt: string | null;
	/** URLs of the other results the answer cited. */
	otherCitations: string[];
}

export interface VariantStats {
	trials: number;
	errors: number;
	cited: number;
	mentioned: number;
	recommended: number;
	averagePosition: number | null;
	excerpts: string[];
	/** The result the model cited most besides the page under test. */
	preferred: { url: string; count: number } | null;
}

export interface ModelResult {
	model: string;
	tested: VariantStats;
	baseline: VariantStats | null;
}

export interface QuestionResult {
	question: string;
	promptId: string | null;
	sources: { title: string; url: string }[];
	models: ModelResult[];
	explanation: string;
	suggestions: string[];
}

export interface LabResult {
	questions: QuestionResult[];
	models: string[];
	trials: number;
	simulated: true;
}

export interface SimulationDeps {
	providerFor: (id: string) => Provider;
	analyzer?: Pick<MentionAnalyzer, "analyze">;
	explain?: (input: ExplainInput) => Promise<{ explanation: string; suggestions: string[] }>;
}

export interface ExplainInput {
	brandName: string;
	question: string;
	page: LabPageInput;
	preferred: SimSource | null;
	models: ModelResult[];
	language: string;
}

/** Each result is cut to this, so five results and the page fit comfortably in any context. */
export const SOURCE_CHARS = 2500;
export const MAX_COMPETING_SOURCES = 4;
export const MAX_TRIALS = 5;
export const MAX_QUESTIONS = 5;
export const MAX_MODELS = 3;
const EXCERPTS_KEPT = 2;
const EXCERPT_CHARS = 300;
/** A small linear congruential generator: the same test shuffles the same way, so reruns compare. */
const LCG_MULTIPLIER = 1_103_515_245;
const LCG_INCREMENT = 12_345;
const LCG_MODULUS = 2_147_483_648;
const PERCENT = 100;
const MAX_SUGGESTIONS = 4;
/** A baseline doubles the trials: the same draws for each version. */
export const VERSIONS_WITH_BASELINE = 2;
/** Runs of white space: turns "a  \n b" into "a b". */
const WHITESPACE = /\s+/g;
/** A bracketed result number: matches "[2]" and "[12]", not "[2a]" or "(2)". */
const CITED_NUMBER = /\[(\d{1,2})\]/g;

const SYSTEM = [
	"You are an AI assistant with a web search tool. For this question, your search returned the numbered results below.",
	"Answer the question for the person asking, in the language of the question, relying on these results.",
	"Cite the results you rely on with their number in brackets, like [2]. Name specific companies or products only when the results support it.",
].join(" ");

export function truncate(text: string, chars = SOURCE_CHARS): string {
	const clean = text.replace(WHITESPACE, " ").trim();
	return clean.length > chars ? `${clean.slice(0, chars)}…` : clean;
}

export function shuffled<T>(items: readonly T[], seed: number): T[] {
	const order = items.map((item, i) => ({ item, key: 0, i }));
	const keyed = order.reduce<{ state: number; keys: number[] }>(
		(acc) => {
			const state = (acc.state * LCG_MULTIPLIER + LCG_INCREMENT) % LCG_MODULUS;
			return { state, keys: [...acc.keys, state] };
		},
		{ state: seed + 1, keys: [] },
	).keys;
	return order
		.map((entry, i) => ({ ...entry, key: keyed[i] ?? 0 }))
		.sort((a, b) => a.key - b.key)
		.map((entry) => entry.item);
}

export function searchPrompt(question: string, results: readonly SimSource[]): string {
	const listing = results
		.map((source, i) => `[${i + 1}] ${source.title}${source.url ? ` — ${source.url}` : ""}\n${truncate(source.text)}`)
		.join("\n\n");
	return `Search results:\n\n${listing}\n\nQuestion: ${question}`;
}

function citedNumbers(answer: string): Set<number> {
	return new Set([...answer.matchAll(CITED_NUMBER)].map((match) => Number(match[1])));
}

function isCited(answer: string, number: number, url: string): boolean {
	return citedNumbers(answer).has(number) || (url !== "" && answer.includes(url));
}

async function judge(
	answer: string,
	question: string,
	config: MentionConfig,
	analyzer: SimulationDeps["analyzer"],
): Promise<Pick<TrialOutcome, "mentioned" | "position" | "sentiment" | "excerpt">> {
	if (!analyzer) {
		const mentioned = namesAny(answer.toLowerCase(), [config.brand.name, ...config.brand.aliases]);
		const at = answer.toLowerCase().indexOf(config.brand.name.toLowerCase());
		return {
			mentioned,
			position: null,
			sentiment: null,
			excerpt: mentioned && at >= 0 ? answer.slice(at, at + EXCERPT_CHARS) : null,
		};
	}
	const judged = await analyzer.analyze(answer, config, null, question);
	const brand = judged.assessments?.brand;
	const passage = brand?.passage;
	return {
		mentioned: judged.brandMentioned,
		position: brand?.position ?? null,
		sentiment: brand?.sentiment ?? null,
		excerpt:
			passage && passage.end > passage.start ? answer.slice(passage.start, passage.end).slice(0, EXCERPT_CHARS) : null,
	};
}

export async function runTrial(
	provider: Provider,
	target: ModelConfig,
	question: string,
	page: SimSource,
	competing: readonly SimSource[],
	seed: number,
	config: MentionConfig,
	analyzer: SimulationDeps["analyzer"],
): Promise<TrialOutcome> {
	if (!provider.converse) throw new Error(`${target.provider} cannot take simulated results`);
	const results = shuffled([page, ...competing], seed);
	const { turns } = await provider.converse(
		target.model,
		{ system: SYSTEM, turns: [searchPrompt(question, results)] },
		{ webSearch: false, version: target.version },
	);
	const answer = turns[0]?.text ?? "";
	const pageNumber = results.indexOf(page) + 1;
	const otherCitations = results.flatMap((source, i) =>
		source !== page && isCited(answer, i + 1, source.url) ? [source.url || source.title] : [],
	);
	return {
		cited: isCited(answer, pageNumber, page.url),
		otherCitations,
		...(await judge(answer, question, config, analyzer)),
	};
}

export function summarize(outcomes: readonly (TrialOutcome | null)[]): VariantStats {
	const ok = outcomes.filter((outcome): outcome is TrialOutcome => outcome !== null);
	const positions = ok.flatMap((outcome) => (outcome.position ? [outcome.position] : []));
	const counts = ok
		.flatMap((outcome) => outcome.otherCitations)
		.reduce((map, url) => map.set(url, (map.get(url) ?? 0) + 1), new Map<string, number>());
	const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
	return {
		trials: ok.length,
		errors: outcomes.length - ok.length,
		cited: ok.filter((outcome) => outcome.cited).length,
		mentioned: ok.filter((outcome) => outcome.mentioned).length,
		recommended: ok.filter((outcome) => outcome.mentioned && outcome.sentiment === "positive").length,
		averagePosition: positions.length ? positions.reduce((a, b) => a + b, 0) / positions.length : null,
		excerpts: [...new Set(ok.flatMap((outcome) => (outcome.excerpt ? [outcome.excerpt] : [])))].slice(0, EXCERPTS_KEPT),
		preferred: top ? { url: top[0], count: top[1] } : null,
	};
}

async function trials(
	deps: SimulationDeps,
	target: ModelConfig,
	question: string,
	page: SimSource,
	competing: readonly SimSource[],
	count: number,
	config: MentionConfig,
): Promise<VariantStats> {
	const provider = deps.providerFor(target.provider);
	const outcomes = await Promise.all(
		Array.from({ length: count }, (_, seed) =>
			runTrial(provider, target, question, page, competing, seed, config, deps.analyzer).catch((error) => {
				console.warn(`[lab] trial failed on ${target.model}:`, error instanceof Error ? error.message : error);
				return null;
			}),
		),
	);
	return summarize(outcomes);
}

const ratio = (stats: VariantStats, pick: (s: VariantStats) => number) =>
	stats.trials > 0 ? Math.round((PERCENT * pick(stats)) / stats.trials) : 0;

/** Said from the numbers alone, for keyless deployments and when the explaining call fails. */
export function plainExplanation(input: ExplainInput): { explanation: string; suggestions: string[] } {
	const fr = productLocale(input.language) === "fr";
	const parts = input.models.map((m) => {
		const cited = ratio(m.tested, (s) => s.cited);
		const baseline = m.baseline ? ratio(m.baseline, (s) => s.cited) : null;
		const other = m.tested.preferred?.url;
		if (fr) {
			const before = baseline === null ? "" : ` (${baseline} % avant)`;
			const preferred = other ? ` ; sinon, il a surtout cité ${other}` : "";
			return `${m.model} : page citée dans ${cited} % des essais${before}${preferred}.`;
		}
		const before = baseline === null ? "" : ` (${baseline} % before)`;
		const preferred = other ? `; it cited ${other} most otherwise` : "";
		return `${m.model}: page cited in ${cited} % of trials${before}${preferred}.`;
	});
	return { explanation: parts.join(" "), suggestions: [] };
}

const EXPLANATION_SCHEMA = z.object({
	explanation: z.string(),
	suggestions: z.array(z.string()).max(MAX_SUGGESTIONS),
});

export const explanationSchema = EXPLANATION_SCHEMA;

/** The prompt for the explaining call: a single completion over the evidence, no search. */
export function explanationPrompt(input: ExplainInput): string {
	const stats = input.models
		.map(
			(m) =>
				`${m.model}: tested page cited ${m.tested.cited}/${m.tested.trials}, brand named ${m.tested.mentioned}/${m.tested.trials}` +
				(m.baseline
					? `; current version cited ${m.baseline.cited}/${m.baseline.trials}, brand named ${m.baseline.mentioned}/${m.baseline.trials}`
					: "") +
				(m.tested.preferred ? `; most cited other result: ${m.tested.preferred.url}` : ""),
		)
		.join("\n");
	return [
		`An AI assistant was given search results, including a page from ${input.brandName}, and asked: "${input.question}".`,
		`Outcomes over several trials:\n${stats}`,
		`The brand's page (excerpt):\n${truncate(input.page.text, SOURCE_CHARS)}`,
		input.preferred
			? `The result the assistant preferred (excerpt):\n${truncate(input.preferred.text, SOURCE_CHARS)}`
			: "",
		`In ${modelLanguageName(input.language)}, explain in 2 to 4 plain sentences why the assistant preferred what it cited (for example: a direct answer in the first lines, figures, a list, freshness, authority), and give up to 4 concrete edits to the brand's page. Do not invent facts about the brand.`,
	]
		.filter(Boolean)
		.join("\n\n");
}

export async function simulateQuestion(
	input: {
		question: string;
		promptId: string | null;
		page: LabPageInput;
		baseline: LabPageInput | null;
		competing: SimSource[];
		targets: ModelConfig[];
		trials: number;
		config: MentionConfig;
		language: string;
	},
	deps: SimulationDeps,
): Promise<QuestionResult> {
	const page: SimSource = { title: input.page.title, url: input.page.url ?? "", text: input.page.text };
	const baseline: SimSource | null = input.baseline
		? { title: input.baseline.title, url: input.baseline.url ?? "", text: input.baseline.text }
		: null;
	const models = await Promise.all(
		input.targets.map(async (target) => ({
			model: target.model,
			tested: await trials(deps, target, input.question, page, input.competing, input.trials, input.config),
			baseline: baseline
				? await trials(deps, target, input.question, baseline, input.competing, input.trials, input.config)
				: null,
		})),
	);
	const preferredUrl = models.map((m) => m.tested.preferred).find(Boolean)?.url;
	const explainInput: ExplainInput = {
		brandName: input.config.brand.name,
		question: input.question,
		page: input.page,
		preferred: input.competing.find((source) => source.url === preferredUrl) ?? null,
		models,
		language: input.language,
	};
	const explained = deps.explain
		? await deps.explain(explainInput).catch(() => plainExplanation(explainInput))
		: plainExplanation(explainInput);
	return {
		question: input.question,
		promptId: input.promptId,
		sources: input.competing.map((source) => ({ title: source.title, url: source.url })),
		models,
		...explained,
	};
}

/** Model calls a test will make: every trial of every model, twice with a baseline, plus one explanation per question. */
export function plannedCalls(input: { questions: number; models: number; trials: number; baseline: boolean }): number {
	return input.questions * (input.models * input.trials * (input.baseline ? VERSIONS_WITH_BASELINE : 1) + 1);
}

export function domainOf(url: string): string {
	return url ? normalizeDomain(url) : "";
}
