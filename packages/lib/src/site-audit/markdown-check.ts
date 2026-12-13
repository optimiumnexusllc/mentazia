/**
 * Whether a site offers its pages in Markdown to AI assistants: an alternate
 * link in the homepage's <head>, or an llms.txt that links to .md versions.
 * An emerging practice, so its absence only warns.
 */

import { decodeEntities } from "./html";
import type { SeoCheckResult } from "./seo-checks";

const MARKDOWN_TYPES = new Set(["text/markdown", "text/x-markdown"]);

// One attribute of a tag, quoted or not: `type="text/markdown"`, `type='a b'`, `type=x`; not `datatype=x`.
function attribute(tag: string, name: string): string | undefined {
	const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
	const value = match?.[1] ?? match?.[2] ?? match?.[3];
	return value === undefined ? undefined : decodeEntities(value).trim();
}

function httpUrl(href: string, base: string): string | null {
	try {
		const url = new URL(href, base);
		return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
	} catch {
		return null;
	}
}

/** The Markdown alternate the page's <head> announces, as an absolute address, or null. */
export function markdownAlternate(html: string, pageUrl: string): string | null {
	const head = html.split(/<\/head>/i)[0] ?? html;
	// Every <link …> tag: matches `<link rel="x">`, not `<linkage>`.
	const tags = head.match(/<link\b[^>]*>/gi) ?? [];
	const found = tags
		.filter((tag) => (attribute(tag, "rel") ?? "").toLowerCase().split(" ").includes("alternate"))
		.filter((tag) => MARKDOWN_TYPES.has((attribute(tag, "type") ?? "").toLowerCase()))
		.map((tag) => httpUrl(attribute(tag, "href") ?? "", pageUrl))
		.find((url) => url !== null);
	return found ?? null;
}

function isMarkdownAddress(target: string): boolean {
	const url = httpUrl(target, "https://placeholder.invalid/");
	if (!url) return false;
	const parsed = new URL(url);
	return parsed.pathname.toLowerCase().endsWith(".md") || parsed.searchParams.get("format") === "md";
}

/** Links of an llms.txt that point to Markdown versions (".md" or "format=md"). */
export function llmsMarkdownLinks(llmsTxt: string): number {
	// Markdown link targets: matches `](https://a.com/b.md)`, not `](/relative)`.
	const targets = [...llmsTxt.matchAll(/\]\((https?:\/\/[^\s)]+)\)/gi)].map((match) => match[1] ?? "");
	return targets.filter(isMarkdownAddress).length;
}

export function markdownVersionCheck(html: string | null, pageUrl: string, llmsTxt: string | null): SeoCheckResult {
	const alternate = html === null ? null : markdownAlternate(html, pageUrl);
	const llmsLinks = llmsTxt === null ? 0 : llmsMarkdownLinks(llmsTxt);
	return {
		status: alternate || llmsLinks > 0 ? "pass" : "warn",
		details: { alternate: alternate ?? "", llmsLinks },
	};
}
