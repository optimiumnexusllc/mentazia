/**
 * Who gets the Markdown version of a page at the page's own address: the AI
 * crawlers and assistants of the catalog. Search engines' general crawlers
 * (Googlebot, Bingbot…) always get the HTML, and so do AI browsers acting for a
 * person, which need the real page to click and fill forms. Anyone can still
 * ask for Markdown with `Accept: text/markdown` or read the .md address.
 * Browser-safe.
 */

import { AI_CATALOG, type CatalogEntry } from "../ai-bots/catalog";

/** General web search crawlers: their index is the regular search engine, so they see what people see. */
const SEARCH_ENGINE_IDS: ReadonlySet<string> = new Set([
	"googlebot",
	"bingbot",
	"applebot",
	"yandexbot",
	"baiduspider",
	"petalbot",
]);

function servesMarkdown(entry: CatalogEntry): boolean {
	return entry.kind !== "agent" && entry.tokens.length > 0 && !SEARCH_ENGINE_IDS.has(entry.id);
}

export const MARKDOWN_AGENTS: readonly CatalogEntry[] = AI_CATALOG.filter(servesMarkdown);

/** Lower-case user-agent substrings, longest first. */
export function markdownAgentTokens(): string[] {
	return [...new Set(MARKDOWN_AGENTS.flatMap((entry) => entry.tokens))].sort((a, b) => b.length - a.length);
}

export function isMarkdownAgent(userAgent: string | null | undefined): boolean {
	if (!userAgent) return false;
	const ua = userAgent.toLowerCase();
	return markdownAgentTokens().some((token) => ua.includes(token));
}

// "text/markdown" listed in Accept with a non-zero weight. Matches "text/markdown", "text/html, text/markdown;q=0.9";
// rejects "text/markdown;q=0", "text/html".
// https://regex101.com/?flavor=javascript&regex=(%3F%3A%5E%7C%2C)%5Cs*text%5C%2Fmarkdown%5Cs*(%3F!%3B%5Cs*q%3D0(%3F%3A%5C.0*)%3F%5Cs*(%3F%3A%2C%7C%24))&flags=i&testString=text%2Fmarkdown%0Atext%2Fhtml%2C%20text%2Fmarkdown%3Bq%3D0.9%0Atext%2Fmarkdown%3Bq%3D0%0Atext%2Fhtml
const ACCEPTS_MARKDOWN = /(?:^|,)\s*text\/markdown\s*(?!;\s*q=0(?:\.0*)?\s*(?:,|$))/i;

export function acceptsMarkdown(accept: string | null | undefined): boolean {
	return Boolean(accept && ACCEPTS_MARKDOWN.test(accept));
}
