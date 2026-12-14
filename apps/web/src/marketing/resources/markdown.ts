/**
 * The small Markdown subset the resource articles are written in, so a writer
 * edits text files rather than code. The page, the structured data and the RSS
 * feed all read the same parsed blocks.
 *
 * Supported: a front matter of `key: value` lines, `## Title {#id}` sections
 * (`en-bref` is the summary box, `faq` holds `### question` + answer),
 * `### subheadings`, paragraphs, `- ` and `1. ` lists, `> ` notes, tables
 * (optional `^ caption` line, header row, separator row, body rows),
 * fenced code blocks, `**bold**` and `[text](href)` links (http(s), mailto and
 * same-site only: any other link is kept as plain text).
 */

import { safeHref } from "@workspace/lib/content/markdown";

export type Inline =
	| { readonly kind: "text"; readonly text: string }
	| { readonly kind: "strong"; readonly text: string }
	| { readonly kind: "link"; readonly text: string; readonly href: string };

export type Block =
	| { readonly type: "p"; readonly inline: readonly Inline[] }
	| { readonly type: "h3"; readonly id: string; readonly text: string }
	| { readonly type: "ul"; readonly items: readonly (readonly Inline[])[] }
	| { readonly type: "ol"; readonly items: readonly (readonly Inline[])[] }
	| { readonly type: "note"; readonly inline: readonly Inline[] }
	| { readonly type: "code"; readonly text: string }
	| {
			readonly type: "table";
			readonly caption: string;
			readonly head: readonly (readonly Inline[])[];
			readonly rows: readonly (readonly (readonly Inline[])[])[];
	  };

export interface Section {
	readonly id: string;
	readonly title: string;
	readonly blocks: readonly Block[];
}

export interface FaqItem {
	readonly q: string;
	readonly a: string;
}

export interface ParsedArticle {
	readonly meta: Readonly<Record<string, string>>;
	readonly intro: readonly Block[];
	readonly summary: readonly (readonly Inline[])[];
	readonly sections: readonly Section[];
	readonly faq: readonly FaqItem[];
	readonly links: readonly string[];
	readonly words: number;
}

export const SUMMARY_ID = "en-bref";
export const FAQ_ID = "faq";

const FRONT_MATTER_FENCE = "---\n";
const FRONT_MATTER_END = "\n---\n";
const H3 = "### ";
const BULLET = "- ";
const NOTE = "> ";
const CAPTION = "^ ";
const TABLE_PIPE = "|";
const FENCE = "```";

// Bold text or a Markdown link. Matches "**this**" → ("this") and "[the guide](/geo)" → (, "the guide", "/geo"); rejects "[broken](link with space)".
// https://regex101.com/?flavor=javascript&regex=%5C*%5C*(%5B%5E*%5D%2B)%5C*%5C*%7C%5C%5B(%5B%5E%5C%5D%5D%2B)%5C%5D%5C((%5B%5E)%5Cs%5D%2B)%5C)&flags=g&testString=See%20**this**%20and%20%5Bthe%20guide%5D(%2Fgeo).%0Aa%20%5Bbroken%5D(link%20with%20space)
const INLINE = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;

// Combining accents left by NFD normalization: "Référencement" (as NFD) → "Referencement"; "plain" is unchanged.
// https://regex101.com/?flavor=javascript&regex=%5Cp%7BDiacritic%7D&flags=gu&testString=R%C3%A9f%C3%A9rencement%0Aplain
const DIACRITIC = /\p{Diacritic}/gu;

// Runs of anything but lowercase letters and digits, the separators of a slug: "geo ou seo ?" splits into "geo", "ou", "seo"; "geo" has none.
// https://regex101.com/?flavor=javascript&regex=%5B%5Ea-z0-9%5D%2B&flags=g&testString=geo%20ou%20seo%20%3F%0Ageo-ou-seo
const NON_SLUG = /[^a-z0-9]+/;

// An ordered-list marker at the start of a line: matches "1. Step"; rejects "1.Step".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%2B%5C.%20&flags=gm&testString=1.%20Step%0A1.Step
const ORDERED = /^\d+\. /;

// A section heading with an optional fixed id: "## Robots IA {#robots}" → ("Robots IA", "robots"); "## En bref" → ("En bref"); rejects "### Sub".
// https://regex101.com/?flavor=javascript&regex=%5E%23%23%20(.%2B%3F)(%3F%3A%5Cs%2B%5C%7B%23(%5Ba-z0-9-%5D%2B)%5C%7D)%3F%24&flags=gm&testString=%23%23%20Robots%20IA%20%7B%23robots%7D%0A%23%23%20En%20bref%0A%23%23%23%20Sub
const HEADING = /^## (.+?)(?:\s+\{#([a-z0-9-]+)\})?$/;

// Whitespace between words, to count them: "un  mot\tet" → "un", "mot", "et".
// https://regex101.com/?flavor=javascript&regex=%5Cs%2B&flags=g&testString=un%20%20mot%09et
const WHITESPACE = /\s+/;

export function parseInline(text: string): Inline[] {
	const matches = [...text.matchAll(INLINE)];
	const parts = matches.reduce<{ out: Inline[]; last: number }>(
		(acc, match) => {
			const index = match.index ?? 0;
			const before: Inline[] = index > acc.last ? [{ kind: "text", text: text.slice(acc.last, index) }] : [];
			const raw = (match[3] ?? "").trim();
			const href = match[1] === undefined && safeHref(raw) !== null ? raw : null;
			const token: Inline =
				match[1] !== undefined
					? { kind: "strong", text: match[1] }
					: href
						? { kind: "link", text: match[2] ?? "", href }
						: { kind: "text", text: match[2] ?? "" };
			return { out: [...acc.out, ...before, token], last: index + match[0].length };
		},
		{ out: [], last: 0 },
	);
	const tail: Inline[] = parts.last < text.length ? [{ kind: "text", text: text.slice(parts.last) }] : [];
	return [...parts.out, ...tail];
}

export function plainText(inline: readonly Inline[]): string {
	return inline.map((part) => part.text).join("");
}

export function slugify(text: string): string {
	return text.normalize("NFD").replace(DIACRITIC, "").toLowerCase().split(NON_SLUG).filter(Boolean).join("-");
}

function trimPipes(line: string): string {
	const trimmed = line.trim();
	const start = trimmed.startsWith(TABLE_PIPE) ? TABLE_PIPE.length : 0;
	const end = trimmed.endsWith(TABLE_PIPE) ? trimmed.length - TABLE_PIPE.length : trimmed.length;
	return trimmed.slice(start, end);
}

const cells = (line: string): Inline[][] =>
	trimPipes(line)
		.split(TABLE_PIPE)
		.map((cell) => parseInline(cell.trim()));

function tableBlock(lines: readonly string[]): Block {
	const hasCaption = lines[0]?.startsWith(CAPTION) ?? false;
	const caption = hasCaption ? (lines[0] ?? "").slice(CAPTION.length).trim() : "";
	const [head = "", , ...rows] = hasCaption ? lines.slice(1) : lines;
	return { type: "table", caption, head: cells(head), rows: rows.map(cells) };
}

const stripPrefix = (prefix: string) => (line: string) => line.slice(prefix.length).trim();

/** Rules tried in order on a chunk's first line; the first that matches builds the block, else a paragraph. */
const BLOCK_RULES: readonly (readonly [
	test: (first: string) => boolean,
	build: (lines: readonly string[]) => Block,
])[] = [
	[(first) => first.startsWith(FENCE), (lines) => ({ type: "code", text: lines.slice(1, -1).join("\n") })],
	[
		(first) => first.startsWith(H3),
		(lines) => {
			const text = stripPrefix(H3)(lines[0] ?? "");
			return { type: "h3", id: slugify(text), text };
		},
	],
	[
		(first) => first.startsWith(BULLET),
		(lines) => ({ type: "ul", items: lines.map((line) => parseInline(stripPrefix(BULLET)(line))) }),
	],
	[
		(first) => ORDERED.test(first),
		(lines) => ({ type: "ol", items: lines.map((line) => parseInline(line.replace(ORDERED, "").trim())) }),
	],
	[
		(first) => first.startsWith(NOTE),
		(lines) => ({ type: "note", inline: parseInline(lines.map(stripPrefix(NOTE)).join(" ")) }),
	],
	[(first) => first.startsWith(TABLE_PIPE) || first.startsWith(CAPTION), tableBlock],
];

function toBlock(lines: readonly string[]): Block {
	const first = lines[0] ?? "";
	const rule = BLOCK_RULES.find(([test]) => test(first));
	return rule ? rule[1](lines) : { type: "p", inline: parseInline(lines.join(" ")) };
}

interface ChunkState {
	done: string[][];
	current: string[];
	inFence: boolean;
}

function nextChunkState(acc: ChunkState, raw: string): ChunkState {
	const line = raw.trimEnd();
	const isFence = line.startsWith(FENCE);
	if (acc.inFence) {
		const current = [...acc.current, raw];
		return isFence ? { done: [...acc.done, current], current: [], inFence: false } : { ...acc, current };
	}
	const flushed = acc.current.length ? [...acc.done, acc.current] : acc.done;
	if (isFence) return { done: flushed, current: [line], inFence: true };
	if (!line.trim()) return { done: flushed, current: [], inFence: false };
	if (line.startsWith("#")) return { done: [...flushed, [line]], current: [], inFence: false };
	return { ...acc, current: [...acc.current, line] };
}

/** Blank lines separate chunks, except inside a code fence; a heading is always a chunk of its own so a FAQ answer can follow its question directly. */
function chunks(body: string): string[][] {
	const { done, current } = body
		.split("\n")
		.reduce<ChunkState>(nextChunkState, { done: [], current: [], inFence: false });
	return current.length ? [...done, current] : done;
}

function frontMatter(source: string): { meta: Record<string, string>; body: string } {
	const end = source.indexOf(FRONT_MATTER_END);
	if (!source.startsWith(FRONT_MATTER_FENCE) || end < 0) return { meta: {}, body: source };
	const entries = source
		.slice(FRONT_MATTER_FENCE.length, end)
		.split("\n")
		.map((line) => [line.slice(0, line.indexOf(":")).trim(), line.slice(line.indexOf(":") + 1).trim()] as const)
		.filter(([key]) => Boolean(key));
	return { meta: Object.fromEntries(entries), body: source.slice(end + FRONT_MATTER_END.length) };
}

type BlockOf<K extends Block["type"]> = Extract<Block, { type: K }>;

const listText = (block: BlockOf<"ul" | "ol">) => block.items.map(plainText).join(" ");
const listInlines = (block: BlockOf<"ul" | "ol">) => block.items;

const TEXT_OF: { readonly [K in Block["type"]]: (block: BlockOf<K>) => string } = {
	p: (block) => plainText(block.inline),
	note: (block) => plainText(block.inline),
	h3: (block) => block.text,
	code: (block) => block.text,
	ul: listText,
	ol: listText,
	table: (block) => [block.caption, ...block.head.map(plainText), ...block.rows.flat().map(plainText)].join(" "),
};

const INLINES_OF: { readonly [K in Block["type"]]: (block: BlockOf<K>) => readonly (readonly Inline[])[] } = {
	p: (block) => [block.inline],
	note: (block) => [block.inline],
	h3: () => [],
	code: () => [],
	ul: listInlines,
	ol: listInlines,
	table: (block) => [...block.head, ...block.rows.flat()],
};

export function blockText(block: Block): string {
	// TypeScript can't tie the looked-up handler to this block's own variant; TEXT_OF is total over the tags.
	return (TEXT_OF[block.type] as (b: Block) => string)(block);
}

function blockLinks(block: Block): string[] {
	// Same correlation limit as blockText: INLINES_OF has one handler per tag.
	const inlines = (INLINES_OF[block.type] as (b: Block) => readonly (readonly Inline[])[])(block);
	return inlines.flat().flatMap((part) => (part.kind === "link" ? [part.href] : []));
}

/** Questions are `### …` lines; everything until the next question is its answer. */
function faqFrom(blocks: readonly Block[]): FaqItem[] {
	return blocks.reduce<FaqItem[]>((faq, block) => {
		if (block.type === "h3") return [...faq, { q: block.text, a: "" }];
		const last = faq.at(-1);
		if (!last) return faq;
		return [...faq.slice(0, -1), { q: last.q, a: [last.a, blockText(block)].filter(Boolean).join(" ") }];
	}, []);
}

interface Draft {
	intro: Block[];
	sections: { id: string; title: string; blocks: Block[] }[];
}

function addChunk(draft: Draft, lines: readonly string[]): Draft {
	const heading = HEADING.exec(lines[0] ?? "");
	if (heading) {
		const title = heading[1] ?? "";
		return { ...draft, sections: [...draft.sections, { id: heading[2] ?? slugify(title), title, blocks: [] }] };
	}
	const block = toBlock(lines);
	const current = draft.sections.at(-1);
	if (!current) return { ...draft, intro: [...draft.intro, block] };
	return { ...draft, sections: [...draft.sections.slice(0, -1), { ...current, blocks: [...current.blocks, block] }] };
}

export function parseArticle(source: string): ParsedArticle {
	const { meta, body } = frontMatter(source.split("\r\n").join("\n"));
	const { intro, sections } = chunks(body).reduce<Draft>(addChunk, { intro: [], sections: [] });
	const summarySection = sections.find((section) => section.id === SUMMARY_ID);
	const faqSection = sections.find((section) => section.id === FAQ_ID);
	const summary = summarySection?.blocks.flatMap((block) => (block.type === "ul" ? block.items : [])) ?? [];
	const all = [...intro, ...sections.flatMap((section) => section.blocks)];
	const words = [...sections.map((section) => section.title), ...all.map(blockText)]
		.join(" ")
		.split(WHITESPACE)
		.filter(Boolean).length;
	return {
		meta,
		intro,
		summary,
		sections: sections.filter((section) => section !== summarySection),
		faq: faqSection ? faqFrom(faqSection.blocks) : [],
		links: all.flatMap(blockLinks),
		words,
	};
}
