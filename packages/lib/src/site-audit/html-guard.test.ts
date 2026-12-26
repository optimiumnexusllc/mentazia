import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import {
	assertParsableHtml,
	HtmlTooComplexError,
	htmlNestingDepth,
	MAX_HTML_CHARS,
	MAX_HTML_DEPTH,
} from "./html-guard";

const FAST_MS = 500;
const HOSTILE_LEVELS = 1_000;
const FULL_SIZE_LEVELS = 400_000;
const SHALLOW_LEVELS = 5;
const COUNTED_LEVELS = 50;
const STOP_AT = 10;
const SECTIONS = 200;
// The page's own <html> and <body> come on top of the nesting under test.
const WRAPPERS = 2;

function nested(levels: number, close = true): string {
	return `${"<div>".repeat(levels)}text${close ? "</div>".repeat(levels) : ""}`;
}

/** The depth of the tree linkedom actually builds, counted from <body>. */
function linkedomDepth(html: string): number {
	const { document } = parseHTML(`<!DOCTYPE html><html><body>${html}</body></html>`);
	const depthOf = (element: Element): number =>
		Array.from(element.children).reduce((deepest, child) => Math.max(deepest, depthOf(child) + 1), 0);
	return document.body ? depthOf(document.body) : 0;
}

function elapsedMs(work: () => void): number {
	const start = performance.now();
	work();
	return performance.now() - start;
}

describe("htmlNestingDepth", () => {
	it.each([
		nested(SHALLOW_LEVELS),
		"<p>a<br>b<img src=x><hr><input></p>",
		// Not self-closing in HTML: each of these opens an element.
		"<div/><div/><div/>text",
		// Closing tags of elements that are not open are ignored.
		"<div></span><div></span><div></x>text",
		"<ul><li>a<li>b<li>c</ul>",
		"<p>a<p>b<p>c",
		"<div title='>'><div>text</div></div>",
		"<script><div><div><div></script><div>text</div>",
		"<!-- <div><div> --><div>text</div>",
		"<svg><g><g><path/></g></g></svg>",
	])("counts the depth linkedom builds for %s", (html) => {
		expect(htmlNestingDepth(html)).toBe(linkedomDepth(html));
	});

	it("stops counting past the limit", () => {
		expect(htmlNestingDepth(nested(COUNTED_LEVELS), STOP_AT)).toBe(STOP_AT + 1);
	});
});

describe("assertParsableHtml", () => {
	it("lets an ordinary page through", () => {
		const page = `<!DOCTYPE html><html><head><title>Acme</title></head><body><header><nav><ul><li><a href="/">Home</a></li></ul></nav></header><main><article><h1>Acme</h1>${"<section><div><p>Some <strong>text</strong>.</p></div></section>".repeat(SECTIONS)}</article></main></body></html>`;
		expect(() => assertParsableHtml(page)).not.toThrow();
		expect(() => assertParsableHtml(nested(MAX_HTML_DEPTH - WRAPPERS))).not.toThrow();
	});

	it("refuses a page of a thousand nested levels in milliseconds", () => {
		let error: unknown;
		const ms = elapsedMs(() => {
			try {
				assertParsableHtml(nested(HOSTILE_LEVELS));
			} catch (caught) {
				error = caught;
			}
		});
		expect(error).toBeInstanceOf(HtmlTooComplexError);
		expect((error as HtmlTooComplexError).reason).toBe("too-deep");
		expect(ms).toBeLessThan(FAST_MS);
	});

	it("refuses a full-size page of unclosed tags just as fast", () => {
		const page = nested(FULL_SIZE_LEVELS, false);
		expect(elapsedMs(() => expect(() => assertParsableHtml(page)).toThrow(HtmlTooComplexError))).toBeLessThan(FAST_MS);
	});

	it("refuses a page too large to parse", () => {
		expect(() => assertParsableHtml("a".repeat(MAX_HTML_CHARS + 1))).toThrow(HtmlTooComplexError);
	});
});
