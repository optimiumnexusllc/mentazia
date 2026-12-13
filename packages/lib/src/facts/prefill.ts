/**
 * A first draft of the fact sheet, read off the brand's own website the way onboarding reads
 * it. Only a proposal: nothing is saved until the customer has reviewed it.
 */

import { z } from "zod";
import { websiteExcerptBlock } from "../onboarding/analyze";
import { resolveResearchProvider } from "../onboarding/llm";
import { getWebsiteExcerpt } from "../website-excerpt";
import { FACT_CATEGORIES, MAX_FACTS } from "./catalog";
import type { FactInput } from "./store";

const MAX_PROPOSED = 30;

const proposalSchema = z.object({
	facts: z
		.array(
			z.object({
				category: z.enum(FACT_CATEGORIES),
				label: z
					.string()
					.describe('What the fact is about, in the website\'s language (e.g. "Siège", "Prix de l\'offre Pro").'),
				value: z.string().describe("The value exactly as the website states it."),
				evidence: z.string().describe("Where on the page it is stated: a short quote or the page URL."),
			}),
		)
		.describe("Only facts the text states plainly. Empty when it states none."),
});

export type FactProposal = Required<Pick<FactInput, "category" | "label" | "value" | "evidence">>;

export function buildPrefillPrompt(brandName: string, website: string, excerpt: string): string {
	return [
		`From the text of ${brandName}'s own website below, list the verifiable facts it states about ${brandName}:`,
		"legal name, founding date, headquarters and other addresses, phone numbers, website, executives (name and role in the label), flagship products or services, public prices, areas served, opening hours, key figures, certifications.",
		"Use the custom category for any other plain fact. Never guess or complete a value the text does not give.",
		websiteExcerptBlock(website, excerpt),
	].join("\n");
}

type Complete = (prompt: string) => Promise<z.infer<typeof proposalSchema>>;

async function defaultComplete(prompt: string): Promise<z.infer<typeof proposalSchema> | null> {
	const provider = resolveResearchProvider();
	// The stub's canned research is onboarding's; it has no facts to propose.
	if (provider.id === "stub" || !provider.runStructuredResearch) return null;
	const result = await provider.runStructuredResearch({ prompt, schema: proposalSchema, webSearch: false });
	return result.object;
}

export async function proposeFacts(
	brand: { name: string; website: string },
	deps: { excerpt?: (url: string) => Promise<string>; complete?: Complete } = {},
): Promise<FactProposal[]> {
	const excerpt = await (deps.excerpt ?? getWebsiteExcerpt)(brand.website).catch(() => "");
	if (!excerpt) return [];
	const prompt = buildPrefillPrompt(brand.name, brand.website, excerpt);
	const reply = deps.complete ? await deps.complete(prompt) : await defaultComplete(prompt);
	const seen = new Set<string>();
	return (reply?.facts ?? [])
		.map((fact) => ({
			category: fact.category,
			label: fact.label.trim(),
			value: fact.value.trim(),
			evidence: fact.evidence.trim(),
		}))
		.filter((fact) => {
			const key = `${fact.label.toLowerCase()}|${fact.value.toLowerCase()}`;
			if (!fact.label || !fact.value || seen.has(key)) return false;
			seen.add(key);
			return true;
		})
		.slice(0, Math.min(MAX_PROPOSED, MAX_FACTS));
}
