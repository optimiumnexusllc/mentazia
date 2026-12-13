/**
 * One structured LLM call per answer: it lists what the answer asserts about the brand and
 * compares each assertion with the reference facts. The reply is checked again here, since
 * a model can misquote: an excerpt not found in the answer, or a contradiction it isn't sure
 * of, never becomes an error.
 */

import { z } from "zod";
import type { CheckedClaim } from "../db/schema-facts";
import { resolveResearchProvider } from "../onboarding/llm";
import type { Provider } from "../providers/types";
import { CATEGORY_NAMES, type FactCategory, MAX_ANSWER_CHARS } from "./catalog";
import { normalizeValue } from "./errors";

export interface ReferenceFact {
	id: string;
	category: string;
	label: string;
	value: string;
}

export interface CheckInput {
	brandName: string;
	question: string;
	answer: string;
	facts: ReferenceFact[];
}

export interface CheckOutput {
	claims: CheckedClaim[];
	checker: string;
}

export interface FactChecker {
	check(input: CheckInput): Promise<CheckOutput>;
}

const MAX_CLAIMS = 20;

export const checkerReplySchema = z.object({
	claims: z
		.array(
			z.object({
				excerpt: z
					.string()
					.describe("The exact words of the answer making the claim, copied verbatim (one sentence at most)."),
				fact: z
					.string()
					.describe(
						'The reference fact the claim is about, by its id (e.g. "F3"); "" when no reference fact covers it.',
					),
				verdict: z
					.enum(["supported", "contradicted", "unverifiable"])
					.describe(
						"supported: the claim agrees with the fact. contradicted: it states a different value for the same fact. unverifiable: no reference fact settles it.",
					),
				stated: z.string().describe("The value the answer gives, as short as possible (e.g. a price, a date, a name)."),
				confidence: z
					.enum(["high", "medium", "low"])
					.describe("How sure you are of the verdict. high only when the answer plainly states a different value."),
			}),
		)
		.describe("Every factual claim the answer makes about the brand itself. Empty when it makes none."),
});

export type CheckerReply = z.infer<typeof checkerReplySchema>;

const factRef = (index: number) => `F${index + 1}`;

export function buildCheckPrompt(input: CheckInput): string {
	const facts = input.facts
		.map((fact, i) => {
			const kind = CATEGORY_NAMES[fact.category as FactCategory] ?? "fact";
			return `${factRef(i)} [${kind}] ${fact.label}: ${fact.value}`;
		})
		.join("\n");
	return [
		`You check what an AI assistant's answer says about the brand "${input.brandName}" against facts the brand itself vouches for.`,
		"List each factual claim the answer makes about this brand (not about competitors or the market): its name, history, addresses, contacts, people, products, prices, areas, hours, figures, certifications.",
		"For each one, quote the answer's exact words, say which reference fact it concerns, and whether it agrees with it.",
		"Rules:",
		"- contradicted only when the answer states a different value for the very thing a fact describes; a missing detail, a rounding, a translation or an older but compatible wording is not a contradiction.",
		"- A claim no fact covers is unverifiable, never contradicted.",
		"- Opinions, recommendations and comparisons are not claims.",
		"- Copy excerpts character for character from the answer, in its language.",
		"",
		"Reference facts:",
		facts,
		"",
		`Question asked: ${input.question}`,
		"Answer:",
		"---",
		input.answer.slice(0, MAX_ANSWER_CHARS),
		"---",
	].join("\n");
}

/** Whitespace and case aside, so a model's reflowed quote still counts as exact. */
function squeeze(text: string): string {
	// Runs of whitespace: "a \n b" becomes "a b"; "ab" is untouched.
	return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function claimFrom(
	item: CheckerReply["claims"][number],
	facts: readonly ReferenceFact[],
	answer: string,
): CheckedClaim | null {
	const excerpt = item.excerpt.trim();
	if (!excerpt) return null;
	const ref = item.fact.trim().toUpperCase();
	const index = Number(ref.startsWith("F") ? ref.slice(1) : ref) - 1;
	const fact = Number.isInteger(index) ? facts[index] : undefined;
	const quoted = squeeze(answer).includes(squeeze(excerpt));
	const sure = item.confidence === "high" && quoted && fact !== undefined && item.stated.trim() !== "";
	let verdict = item.verdict;
	if (verdict === "contradicted" && !sure) verdict = "unverifiable";
	if (verdict === "supported" && !fact) verdict = "unverifiable";
	return {
		excerpt,
		factId: fact?.id ?? null,
		factLabel: fact?.label ?? "",
		verdict,
		stated: item.stated.trim(),
		expected: fact?.value ?? "",
	};
}

/** The model's reply made safe to store: references resolved, unsure contradictions downgraded, repeats dropped. */
export function claimsFromReply(reply: CheckerReply, facts: readonly ReferenceFact[], answer: string): CheckedClaim[] {
	const seen = new Set<string>();
	return reply.claims
		.map((item) => claimFrom(item, facts, answer))
		.filter((claim): claim is CheckedClaim => {
			if (!claim) return false;
			const key = `${claim.verdict}|${claim.factId}|${normalizeValue(claim.stated || claim.excerpt)}`;
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		})
		.slice(0, MAX_CLAIMS);
}

export function llmFactChecker(provider: Provider): FactChecker {
	return {
		async check(input) {
			if (!provider.runStructuredResearch) throw new Error(`Provider "${provider.id}" has no structured completion`);
			const result = await provider.runStructuredResearch({
				prompt: buildCheckPrompt(input),
				schema: checkerReplySchema,
				webSearch: false,
			});
			return {
				claims: claimsFromReply(result.object, input.facts, input.answer),
				checker: result.modelVersion ?? provider.id,
			};
		},
	};
}

/** Sentence-sized pieces of an answer. */
function sentences(text: string): string[] {
	return (
		text
			// After ".", "!" or "?" plus a space, or at line breaks: splits "a. b", not "1.5".
			.split(/(?<=[.!?])\s+|\n+/)
			.map((sentence) => sentence.trim())
			.filter(Boolean)
	);
}

/**
 * For tests and keyless development (`ONBOARDING_LLM_TARGET=stub:stub`): a sentence naming a
 * fact's label agrees when it contains the value and contradicts it otherwise, stating what
 * follows the label. Not a model.
 */
export const stubFactChecker: FactChecker = {
	async check(input) {
		const claims = sentences(input.answer).flatMap((sentence) => {
			const flat = normalizeValue(sentence);
			const fact = input.facts.find((candidate) => flat.includes(normalizeValue(candidate.label)));
			if (!fact) return [];
			const label = normalizeValue(fact.label);
			const supported = flat.includes(normalizeValue(fact.value));
			const stated = supported ? fact.value : flat.slice(flat.indexOf(label) + label.length).trim();
			return [
				{
					excerpt: sentence,
					fact: factRef(input.facts.indexOf(fact)),
					verdict: supported ? ("supported" as const) : ("contradicted" as const),
					stated,
					confidence: "high" as const,
				},
			];
		});
		return { claims: claimsFromReply({ claims }, input.facts, input.answer), checker: "stub" };
	},
};

/** The deployment's research provider, as onboarding uses it; the stub one checks without a network. */
export function createFactChecker(env: Record<string, string | undefined> = process.env): FactChecker {
	const provider = resolveResearchProvider(env);
	return provider.id === "stub" ? stubFactChecker : llmFactChecker(provider);
}
