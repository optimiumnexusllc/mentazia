/**
 * Checks a third-party page before any DOM is built from it. linkedom and
 * Readability take time that grows with the square of the nesting depth, and
 * the work is synchronous: one page of a few thousand nested `<div>` would
 * block the whole process for minutes. The depth is counted with the very
 * tokenizer linkedom builds its tree from (same options), so it is the depth
 * of the tree linkedom would build, measured in one pass without building it.
 */

import { Parser } from "htmlparser2";

/** Real pages rarely nest past 60 levels; four times that leaves room without letting the cost run away. */
export const MAX_HTML_DEPTH = 256;
/** No fetcher here returns more (the largest cap is 3 MB); this bounds the callers that read a body whole. */
export const MAX_HTML_CHARS = 4_194_304;
/** Readability scores every block against its ancestors: a larger page (512 KiB) is read whole instead. */
export const MAX_READABILITY_CHARS = 524_288;

export class HtmlTooComplexError extends Error {
	constructor(readonly reason: "too-large" | "too-deep") {
		super(
			reason === "too-deep"
				? `Page refused: HTML nested deeper than ${MAX_HTML_DEPTH} levels`
				: `Page refused: HTML larger than ${MAX_HTML_CHARS} characters`,
		);
		this.name = "HtmlTooComplexError";
	}
}

class DepthExceeded extends Error {}

/**
 * The deepest element nesting of `html`, as linkedom would build it. Counting stops once it passes `stopAt`, which
 * also keeps the tokenizer's own stack (searched on every closing tag) that small.
 */
export function htmlNestingDepth(html: string, stopAt = Number.POSITIVE_INFINITY): number {
	let depth = 0;
	let max = 0;
	const parser = new Parser(
		{
			onopentag() {
				depth += 1;
				if (depth <= max) return;
				max = depth;
				if (max > stopAt) throw new DepthExceeded();
			},
			onclosetag() {
				depth -= 1;
			},
		},
		{ lowerCaseAttributeNames: false, decodeEntities: true },
	);
	try {
		parser.write(html);
		parser.end();
	} catch (error) {
		if (!(error instanceof DepthExceeded)) throw error;
	}
	return max;
}

/** Throws HtmlTooComplexError for a page too large or too deeply nested to parse safely. */
export function assertParsableHtml(html: string): void {
	if (html.length > MAX_HTML_CHARS) throw new HtmlTooComplexError("too-large");
	if (htmlNestingDepth(html, MAX_HTML_DEPTH) > MAX_HTML_DEPTH) throw new HtmlTooComplexError("too-deep");
}

export function affordsReadability(html: string): boolean {
	return html.length <= MAX_READABILITY_CHARS;
}
