/**
 * The Markdown drafts are written in, turned into HTML for export and WordPress.
 * Only the subset drafts use (headings, paragraphs, lists, quotes, tables, code,
 * emphasis, links); every character of text is escaped and only http(s), mailto
 * and same-site links survive, so a draft can never carry a script.
 */

export interface FaqEntry {
	question: string;
	answer: string;
}

export function escapeHtml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

export function safeHref(url: string): string | null {
	const trimmed = url.trim();
	if (trimmed.startsWith("#") || (trimmed.startsWith("/") && !trimmed.startsWith("//"))) return trimmed;
	try {
		const parsed = new URL(trimmed);
		return SAFE_PROTOCOLS.has(parsed.protocol) ? parsed.toString() : null;
	} catch {
		return null;
	}
}

const MARKERS = ["**", "`", "[", "*"] as const;
const LINK_MIDDLE = "](";
/** A list item's marker and its space: "- ", "1. ". */
const BULLET_WIDTH = 2;
const ORDERED_SUFFIX = ". ";
/** A table's header row, then its rule. */
const TABLE_HEAD_ROWS = 2;
type Marker = (typeof MARKERS)[number];

function handleMarker(marker: Marker, rest: string): { html: string; consumed: number } | null {
	if (marker === "`") {
		const end = rest.indexOf("`", 1);
		return end < 1 ? null : { html: `<code>${escapeHtml(rest.slice(1, end))}</code>`, consumed: end + 1 };
	}
	if (marker === "[") {
		const close = rest.indexOf(LINK_MIDDLE);
		const end = close >= 0 ? rest.indexOf(")", close) : -1;
		if (close < 0 || end < 0) return null;
		const text = inline(rest.slice(1, close));
		const href = safeHref(rest.slice(close + LINK_MIDDLE.length, end));
		return { html: href ? `<a href="${escapeHtml(href)}">${text}</a>` : text, consumed: end + 1 };
	}
	const end = rest.indexOf(marker, marker.length);
	if (end <= marker.length) return null;
	const tag = marker === "**" ? "strong" : "em";
	return { html: `<${tag}>${inline(rest.slice(marker.length, end))}</${tag}>`, consumed: end + marker.length };
}

/** Inline Markdown to HTML: emphasis, code and links; everything else escaped. */
export function inline(source: string): string {
	const found = MARKERS.map((marker) => ({ marker, at: source.indexOf(marker) }))
		.filter((entry) => entry.at >= 0)
		.sort((a, b) => a.at - b.at || b.marker.length - a.marker.length)[0];
	if (!found) return escapeHtml(source);
	const before = escapeHtml(source.slice(0, found.at));
	const rest = source.slice(found.at);
	const handled = handleMarker(found.marker, rest);
	if (!handled) return before + escapeHtml(found.marker) + inline(rest.slice(found.marker.length));
	return before + handled.html + inline(rest.slice(handled.consumed));
}

const MAX_HEADING = 6;
const isDigit = (char: string) => char >= "0" && char <= "9";

function headingLevel(line: string): number {
	const hashes = [...line].findIndex((char) => char !== "#");
	return hashes >= 1 && hashes <= MAX_HEADING && line[hashes] === " " ? hashes : 0;
}

const isBlank = (line: string) => line.trim() === "";
const isFence = (line: string) => line.trimStart().startsWith("```");
const isRule = (line: string) => ["---", "***", "___"].includes(line.trim());
const isQuote = (line: string) => line.trimStart().startsWith(">");
const isBullet = (line: string) => ["- ", "* ", "+ "].some((prefix) => line.trimStart().startsWith(prefix));

function orderedNumberLength(line: string): number {
	const trimmed = line.trimStart();
	const digits = [...trimmed].findIndex((char) => !isDigit(char));
	const suffixEnd = digits + ORDERED_SUFFIX.length;
	return digits > 0 && trimmed.slice(digits, suffixEnd) === ORDERED_SUFFIX ? suffixEnd : 0;
}

const isOrdered = (line: string) => orderedNumberLength(line) > 0;
const isTableRow = (line: string) => line.trim().startsWith("|");
const isTableRule = (line: string) =>
	isTableRow(line) && [...line.trim()].every((char) => "|-: ".includes(char)) && line.includes("-");

function startsBlock(line: string): boolean {
	return headingLevel(line) > 0 || isFence(line) || isRule(line) || isQuote(line) || isBullet(line) || isOrdered(line);
}

/** Index of the first line from `start` that fails `keep`. */
function runEnd(lines: readonly string[], start: number, keep: (line: string) => boolean): number {
	const end = lines.findIndex((line, index) => index >= start && !keep(line));
	return end === -1 ? lines.length : end;
}

function cells(row: string): string[] {
	const trimmed = row.trim();
	const inner = trimmed.slice(1, trimmed.endsWith("|") ? -1 : undefined);
	return inner.split("|").map((cell) => cell.trim());
}

interface Rendered {
	html: string;
	next: number;
}

function renderFence(lines: readonly string[], index: number): Rendered {
	const close = runEnd(lines, index + 1, (line) => !isFence(line));
	const code = lines.slice(index + 1, close).join("\n");
	return { html: `<pre><code>${escapeHtml(code)}</code></pre>`, next: Math.min(close + 1, lines.length) };
}

function renderList(lines: readonly string[], index: number, ordered: boolean): Rendered {
	const end = runEnd(lines, index, ordered ? isOrdered : isBullet);
	const items = lines
		.slice(index, end)
		.map((line) => line.trimStart().slice(ordered ? orderedNumberLength(line) : BULLET_WIDTH))
		.map((item) => `<li>${inline(item.trim())}</li>`)
		.join("");
	const tag = ordered ? "ol" : "ul";
	return { html: `<${tag}>${items}</${tag}>`, next: end };
}

function renderTable(lines: readonly string[], index: number): Rendered {
	const end = runEnd(lines, index + TABLE_HEAD_ROWS, isTableRow);
	const head = cells(lines[index] ?? "")
		.map((cell) => `<th>${inline(cell)}</th>`)
		.join("");
	const body = lines
		.slice(index + TABLE_HEAD_ROWS, end)
		.map(
			(row) =>
				`<tr>${cells(row)
					.map((cell) => `<td>${inline(cell)}</td>`)
					.join("")}</tr>`,
		)
		.join("");
	return { html: `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`, next: end };
}

function renderBlock(lines: readonly string[], index: number): Rendered {
	const line = lines[index] ?? "";
	const level = headingLevel(line);
	if (level > 0) return { html: `<h${level}>${inline(line.slice(level + 1).trim())}</h${level}>`, next: index + 1 };
	if (isFence(line)) return renderFence(lines, index);
	if (isRule(line)) return { html: "<hr>", next: index + 1 };
	if (isQuote(line)) {
		const end = runEnd(lines, index, isQuote);
		const inner = lines.slice(index, end).map((quoted) => quoted.trimStart().slice(1).trimStart());
		return { html: `<blockquote>${renderLines(inner)}</blockquote>`, next: end };
	}
	if (isBullet(line)) return renderList(lines, index, false);
	if (isOrdered(line)) return renderList(lines, index, true);
	if (isTableRow(line) && isTableRule(lines[index + 1] ?? "")) return renderTable(lines, index);
	const end = runEnd(lines, index + 1, (next) => !isBlank(next) && !startsBlock(next));
	const text = lines
		.slice(index, end)
		.map((part) => part.trim())
		.join(" ");
	return { html: `<p>${inline(text)}</p>`, next: end };
}

function renderLines(lines: readonly string[], index = 0, out: string[] = []): string {
	const start = runEnd(lines, index, isBlank);
	if (start >= lines.length) return out.join("\n");
	const block = renderBlock(lines, start);
	return renderLines(lines, block.next, [...out, block.html]);
}

export function markdownToHtml(markdown: string): string {
	return renderLines(markdown.replaceAll("\r\n", "\n").split("\n"));
}

/** Markdown without its markup, for JSON-LD and previews. */
export function plainText(markdown: string): string {
	return withoutTags(markdownToHtml(markdown))
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&#39;", "'")
		.replaceAll("&amp;", "&")
		.split(" ")
		.filter(Boolean)
		.join(" ");
}

/** The HTML this module writes never has ">" inside a tag, so a tag ends at the first one. */
function withoutTags(html: string): string {
	return html
		.replaceAll("\n", " ")
		.split("<")
		.map((part, index) => (index === 0 ? part : ` ${part.slice(part.indexOf(">") + 1)}`))
		.join("");
}

const FAQ_TITLES = ["questions fréquentes", "questions frequentes", "faq", "frequently asked"];
const FAQ_LEVEL = 2;
const QUESTION_LEVEL = 3;

/** The questions under the draft's "Questions fréquentes" / "FAQ" section (one ### heading each). */
export function parseFaq(markdown: string): FaqEntry[] {
	const lines = markdown.replaceAll("\r\n", "\n").split("\n");
	const start = lines.findIndex(
		(line) => headingLevel(line) === FAQ_LEVEL && FAQ_TITLES.some((title) => line.toLowerCase().includes(title)),
	);
	if (start === -1) return [];
	const sectionEnd = runEnd(lines, start + 1, (line) => {
		const level = headingLevel(line);
		return level === 0 || level > FAQ_LEVEL;
	});
	const section = lines.slice(start + 1, sectionEnd);
	const starts = section
		.map((line, index) => (headingLevel(line) === QUESTION_LEVEL ? index : -1))
		.filter((index) => index >= 0);
	return starts
		.map((at, position) => {
			const answerLines = section.slice(at + 1, starts[position + 1] ?? section.length);
			return {
				question: plainText((section[at] ?? "").slice(QUESTION_LEVEL + 1)),
				answer: plainText(answerLines.join("\n")),
			};
		})
		.filter((entry) => entry.question && entry.answer);
}

export function faqJsonLd(faq: readonly FaqEntry[]): Record<string, unknown> | null {
	if (faq.length === 0) return null;
	return {
		"@context": "https://schema.org",
		"@type": "FAQPage",
		mainEntity: faq.map((entry) => ({
			"@type": "Question",
			name: entry.question,
			acceptedAnswer: { "@type": "Answer", text: entry.answer },
		})),
	};
}

/** `<` is escaped so no answer text can close the script element. */
export function jsonLdScript(data: Record<string, unknown>): string {
	return `<script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>`;
}

/** The article body for WordPress or a CMS: HTML, then the FAQ's JSON-LD when there is one. */
export function articleHtml(markdown: string): string {
	const jsonLd = faqJsonLd(parseFaq(markdown));
	return jsonLd ? `${markdownToHtml(markdown)}\n${jsonLdScript(jsonLd)}` : markdownToHtml(markdown);
}

export function htmlDocument(draft: {
	title: string;
	metaDescription: string;
	markdown: string;
	language: string;
}): string {
	return [
		"<!DOCTYPE html>",
		`<html lang="${escapeHtml(draft.language)}">`,
		"<head>",
		'<meta charset="utf-8">',
		`<title>${escapeHtml(draft.title)}</title>`,
		`<meta name="description" content="${escapeHtml(draft.metaDescription)}">`,
		"</head>",
		"<body>",
		articleHtml(draft.markdown),
		"</body>",
		"</html>",
	].join("\n");
}
