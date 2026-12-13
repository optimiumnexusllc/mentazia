/**
 * The AI version of a page: what the page says, then the brand's official facts
 * and the FAQ answers an admin approved in the Kit. Every line comes from one
 * of these three sources; nothing is written by a model.
 */

import { createHash } from "node:crypto";

export interface ComposeFact {
	readonly label: string;
	readonly value: string;
	readonly importance: string;
}

export interface ComposeFaq {
	readonly question: string;
	readonly answer: string;
}

export interface ComposeInput {
	readonly url: string;
	readonly title: string;
	readonly description: string | null;
	readonly lang: string | null;
	readonly body: string;
	readonly brandName: string;
	readonly facts: readonly ComposeFact[];
	readonly faq: readonly ComposeFaq[];
	/** When the page's own text last changed (not when it was last read), so a refresh alone changes nothing. */
	readonly updatedAt: Date;
	readonly isHome: boolean;
}

export interface ComposedPage {
	readonly markdown: string;
	readonly contentHash: string;
	readonly facts: number;
	readonly faqs: number;
}

/** Every fact on the home page; elsewhere only the few that matter most, as a short "about" block. */
const HOME_FACTS = 20;
const PAGE_FACTS = 5;
const MAX_FAQ = 30;
const ISO_DAY = 10;

interface Words {
	readonly source: string;
	readonly updated: string;
	readonly faq: string;
	readonly facts: (brand: string) => string;
}

const FRENCH: Words = {
	source: "Source",
	updated: "Mis à jour le",
	faq: "Questions fréquentes",
	facts: (brand) => `Informations officielles : ${brand}`,
};

const ENGLISH: Words = {
	source: "Source",
	updated: "Updated on",
	faq: "Frequently Asked Questions",
	facts: (brand) => `Official Information: ${brand}`,
};

function wordsFor(lang: string | null): Words {
	return lang?.toLowerCase().startsWith("fr") ? FRENCH : ENGLISH;
}

function pickFacts(facts: readonly ComposeFact[], isHome: boolean): ComposeFact[] {
	const usable = facts.filter((fact) => fact.label.trim() && fact.value.trim());
	if (isHome) return usable.slice(0, HOME_FACTS);
	return usable.filter((fact) => fact.importance === "high").slice(0, PAGE_FACTS);
}

// Runs of whitespace, folded to one space: "a \n b" → "a b"; "ab" has none.
// https://regex101.com/?flavor=javascript&regex=%5Cs%2B&flags=g&testString=a%20%0A%20b%0Aab
const SPACES = /\s+/g;

function oneLine(text: string): string {
	return text.replace(SPACES, " ").trim();
}

/** The page's Markdown with its sources; the body is never edited, only framed. */
export function composePage(input: ComposeInput): ComposedPage {
	const words = wordsFor(input.lang);
	const facts = pickFacts(input.facts, input.isHome);
	const faq = input.faq.filter((item) => item.question.trim() && item.answer.trim()).slice(0, MAX_FAQ);
	const header = [
		`# ${oneLine(input.title) || input.url}`,
		"",
		...(input.description ? [`> ${oneLine(input.description)}`, ""] : []),
		`${words.source}: ${input.url}  `,
		`${words.updated} ${input.updatedAt.toISOString().slice(0, ISO_DAY)}`,
	];
	const sections = [
		header.join("\n"),
		input.body.trim(),
		faq.length
			? [`## ${words.faq}`, ...faq.map((item) => `### ${oneLine(item.question)}\n\n${item.answer.trim()}`)].join(
					"\n\n",
				)
			: "",
		facts.length
			? [
					`## ${words.facts(oneLine(input.brandName))}`,
					"",
					...facts.map((fact) => `- **${oneLine(fact.label)}**: ${oneLine(fact.value)}`),
				].join("\n")
			: "",
	].filter(Boolean);
	const markdown = `${sections.join("\n\n")}\n`;
	return {
		markdown,
		contentHash: createHash("sha256").update(markdown).digest("hex"),
		facts: facts.length,
		faqs: faq.length,
	};
}
