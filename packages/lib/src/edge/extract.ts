/**
 * The main content of a page as clean Markdown: Readability isolates the
 * article (as for website excerpts), then headings, paragraphs, lists, links,
 * quotes, code and tables are written out. Nothing is added or reworded: only
 * what the page shows. What Mentazia Edge itself injected is left out.
 */

import { createHash } from "node:crypto";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { safeHref } from "../content/markdown";
import { affordsReadability, assertParsableHtml } from "../site-audit/html-guard";

export interface ExtractedPage {
	readonly title: string;
	readonly description: string | null;
	/** The page's language tag ("fr", "en-GB"), or null. */
	readonly lang: string | null;
	readonly markdown: string;
	/** SHA-256 of the extracted Markdown, to tell when the page itself changed. */
	readonly sourceHash: string;
	readonly words: number;
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const MAX_MARKDOWN = 100_000;
const SKIPPED = new Set([
	"script",
	"style",
	"noscript",
	"template",
	"svg",
	"iframe",
	"form",
	"button",
	"select",
	"input",
	"textarea",
	"canvas",
	"video",
	"audio",
]);
const PAGE_CHROME = new Set(["nav", "footer", "header", "aside"]);
const INLINE_MARKS: Readonly<Record<string, string>> = { strong: "**", b: "**", em: "*", i: "*" };
// A heading tag, its level captured. Matches "h2" → "2"; rejects "hr", "h7".
// https://regex101.com/?flavor=javascript&regex=%5Eh(%5B1-6%5D)%24&flags=gm&testString=h2%0Ahr%0Ah7
const HEADING = /^h([1-6])$/;
// A word with at least one letter or digit. Matches "Café", "2026"; rejects "—", "|".
// https://regex101.com/?flavor=javascript&regex=%5B%5Cp%7BL%7D%5Cp%7BN%7D%5D&flags=u&testString=Caf%C3%A9%0A2026%0A%E2%80%94%0A%7C
const WORDLIKE = /[\p{L}\p{N}]/u;
// Runs of whitespace, folded to one space: "a \n\t b" → "a b"; "ab" has none.
// https://regex101.com/?flavor=javascript&regex=%5Cs%2B&flags=g&testString=a%20%0A%09%20b
const SPACES = /\s+/g;
// Three or more line breaks in a row, folded to one blank line. Matches "a\n\n\n\nb"; leaves "a\n\nb" alone.
// https://regex101.com/?flavor=javascript&regex=%5Cn%7B3%2C%7D&flags=g&testString=a%0A%0A%0A%0Ab
const BLANK_LINES = /\n{3,}/g;
// Pipes and line breaks, which would break a Markdown table cell. Matches "a|b"; leaves "ab" alone.
// https://regex101.com/?flavor=javascript&regex=%5B%7C%5Cn%5D&flags=g&testString=a%7Cb%0Ac
const CELL_BREAKING = /[|\n]/g;

interface Context {
	readonly base: URL;
	readonly depth: number;
}

function isElement(node: Node): node is Element {
	return node.nodeType === ELEMENT_NODE;
}

function tagOf(element: Element): string {
	return element.tagName.toLowerCase();
}

function inlineChildren(element: Element, ctx: Context): string {
	return Array.from(element.childNodes)
		.map((child) => inlineOf(child, ctx))
		.join("");
}

function linkText(element: Element, ctx: Context): string {
	const text = inlineChildren(element, ctx).trim();
	const raw = element.getAttribute("href") ?? "";
	if (!text || raw.startsWith("#") || raw.toLowerCase().startsWith("javascript:")) return text;
	let absolute: string;
	try {
		absolute = new URL(raw, ctx.base).toString();
	} catch {
		return text;
	}
	const href = safeHref(absolute);
	return href ? `[${text}](${href})` : text;
}

function inlineOf(node: Node, ctx: Context): string {
	if (node.nodeType === TEXT_NODE) return (node.textContent ?? "").replace(SPACES, " ");
	if (!isElement(node)) return "";
	const tag = tagOf(node);
	if (SKIPPED.has(tag)) return "";
	if (tag === "br") return "\n";
	if (tag === "a") return linkText(node, ctx);
	if (tag === "code") return `\`${(node.textContent ?? "").replaceAll("`", "'")}\``;
	if (tag === "img") {
		const alt = (node.getAttribute("alt") ?? "").trim();
		return alt ? `(${alt.replace(SPACES, " ")})` : "";
	}
	const mark = INLINE_MARKS[tag];
	const inner = inlineChildren(node, ctx);
	if (!mark || !inner.trim()) return inner;
	return `${mark}${inner.trim()}${mark} `;
}

function cleanLine(text: string): string {
	return text
		.split("\n")
		.map((line) => line.replace(SPACES, " ").trim())
		.filter(Boolean)
		.join("\n");
}

function listOf(element: Element, ctx: Context): string {
	const ordered = tagOf(element) === "ol";
	const indent = "  ".repeat(ctx.depth);
	const items = Array.from(element.children).filter((child) => tagOf(child) === "li");
	return items
		.map((item, index) => {
			const marker = ordered ? `${index + 1}.` : "-";
			const nested = Array.from(item.children).filter((child) => ["ul", "ol"].includes(tagOf(child)));
			const own = Array.from(item.childNodes)
				.filter((child) => !(isElement(child) && ["ul", "ol"].includes(tagOf(child))))
				.map((child) => (isElement(child) && !isInlineTag(tagOf(child)) ? blocksOf(child, ctx) : inlineOf(child, ctx)))
				.join(" ");
			const line = `${indent}${marker} ${cleanLine(own).replaceAll("\n", " ")}`;
			const sub = nested.map((list) => listOf(list, { ...ctx, depth: ctx.depth + 1 }));
			return [line, ...sub].join("\n");
		})
		.join("\n");
}

function tableOf(element: Element, ctx: Context): string {
	const rows = Array.from(element.querySelectorAll("tr")).map((row) =>
		Array.from(row.children)
			.filter((cell) => ["td", "th"].includes(tagOf(cell)))
			.map((cell) => cleanLine(inlineChildren(cell, ctx)).replace(CELL_BREAKING, " ")),
	);
	const width = Math.max(0, ...rows.map((row) => row.length));
	if (!width) return "";
	const pad = (row: string[]) => Array.from({ length: width }, (_, index) => row[index] ?? "");
	const [head = [], ...body] = rows;
	const line = (cells: string[]) => `| ${pad(cells).join(" | ")} |`;
	return [line(head), `|${" --- |".repeat(width)}`, ...body.map(line)].join("\n");
}

const INLINE_TAGS = new Set([
	"a",
	"abbr",
	"b",
	"br",
	"cite",
	"code",
	"em",
	"i",
	"img",
	"small",
	"span",
	"strong",
	"sub",
	"sup",
	"time",
	"u",
	"mark",
	"q",
	"s",
	"label",
]);

function isInlineTag(tag: string): boolean {
	return INLINE_TAGS.has(tag);
}

function blockOfTag(element: Element, tag: string, ctx: Context): string | null {
	const heading = HEADING.exec(tag)?.[1];
	if (heading) {
		const text = cleanLine(inlineChildren(element, ctx)).replaceAll("\n", " ");
		return text ? `${"#".repeat(Number(heading))} ${text}` : "";
	}
	if (tag === "p") return cleanLine(inlineChildren(element, ctx));
	if (tag === "ul" || tag === "ol") return listOf(element, ctx);
	if (tag === "pre") return `\`\`\`\n${(element.textContent ?? "").replaceAll("```", "'''").trimEnd()}\n\`\`\``;
	if (tag === "blockquote") {
		const inner = blocksOf(element, ctx);
		return inner
			.split("\n")
			.map((line) => (line ? `> ${line}` : ">"))
			.join("\n");
	}
	if (tag === "table") return tableOf(element, ctx);
	if (tag === "hr") return "---";
	return null;
}

/** Block-level content: one Markdown block per element, inline runs gathered into paragraphs. */
function blocksOf(root: Element, ctx: Context): string {
	const blocks: string[] = [];
	let run = "";
	const flush = () => {
		const text = cleanLine(run);
		if (text) blocks.push(text);
		run = "";
	};
	Array.from(root.childNodes).forEach((child) => {
		if (!isElement(child) || isInlineTag(tagOf(child))) {
			run += inlineOf(child, ctx);
			return;
		}
		const tag = tagOf(child);
		if (SKIPPED.has(tag)) return;
		flush();
		const block = blockOfTag(child, tag, ctx) ?? blocksOf(child, ctx);
		if (block.trim()) blocks.push(block);
	});
	flush();
	return blocks.join("\n\n");
}

function metaDescription(document: Document): string | null {
	const content = document.querySelector('meta[name="description"]')?.getAttribute("content")?.trim();
	return content || null;
}

function stripInjected(document: Document): void {
	Array.from(document.querySelectorAll("[data-mentazia]")).forEach((node) => {
		node.remove();
	});
}

function pageTitle(document: Document): string {
	const h1 = document.querySelector("h1")?.textContent?.replace(SPACES, " ").trim();
	const title = document.querySelector("title")?.textContent?.replace(SPACES, " ").trim();
	return title || h1 || "";
}

function articleRoot(html: string): Element | null {
	if (!affordsReadability(html)) return null;
	const { document } = parseHTML(html);
	stripInjected(document);
	const article = new Readability(document as unknown as Document).parse();
	if (!article?.content) return null;
	const body = parseHTML(`<!DOCTYPE html><html><body>${article.content}</body></html>`).document.body;
	return (body?.textContent ?? "").trim() ? body : null;
}

function wholeBody(html: string): Element | null {
	const { document } = parseHTML(html);
	stripInjected(document);
	const body = document.body;
	if (!body) return null;
	Array.from(body.querySelectorAll([...PAGE_CHROME].join(","))).forEach((node) => {
		node.remove();
	});
	return body;
}

function countWords(markdown: string): number {
	return markdown.split(SPACES).filter((word) => WORDLIKE.test(word)).length;
}

/** An element's content as Markdown, written the same way as a page's (links made absolute against `url`). */
export function elementMarkdown(root: Element, url: string): string {
	return blocksOf(root, { base: new URL(url), depth: 0 })
		.replace(BLANK_LINES, "\n\n")
		.trim()
		.slice(0, MAX_MARKDOWN);
}

/**
 * A page's `<main>` as Markdown, for sites whose markup is known to put all of
 * the page's own content there (Mentazia's own site). Null without a `<main>`.
 */
export function extractMain(html: string, url: string): Omit<ExtractedPage, "sourceHash" | "words"> | null {
	assertParsableHtml(html);
	const { document } = parseHTML(html);
	stripInjected(document);
	const main = document.querySelector("main");
	if (!main) return null;
	// Decorative marks (separators, icons) that assistive technology skips too.
	Array.from(main.querySelectorAll('[aria-hidden="true"]')).forEach((node) => {
		node.remove();
	});
	return {
		title: pageTitle(document),
		description: metaDescription(document),
		lang: document.documentElement?.getAttribute("lang")?.trim() || null,
		markdown: elementMarkdown(main, url),
	};
}

/** Throws HtmlTooComplexError, before any parsing, for a page too large or too deeply nested. */
export function extractPage(html: string, url: string): ExtractedPage {
	assertParsableHtml(html);
	const { document } = parseHTML(html);
	stripInjected(document);
	const ctx: Context = { base: new URL(url), depth: 0 };
	const root = articleRoot(html) ?? wholeBody(html);
	const markdown = (root ? blocksOf(root, ctx) : "").replace(BLANK_LINES, "\n\n").trim().slice(0, MAX_MARKDOWN);
	const lang = document.documentElement?.getAttribute("lang")?.trim() || null;
	return {
		title: pageTitle(document),
		description: metaDescription(document),
		lang,
		markdown,
		sourceHash: createHash("sha256").update(markdown).digest("hex"),
		words: countWords(markdown),
	};
}
