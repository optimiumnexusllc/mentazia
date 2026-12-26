/**
 * Reads a handful of the brand's own pages (home, about, pricing, FAQ, a few
 * articles, the pages AI already cites) and notes what answer engines look for:
 * structured data, dates, authors, figures, sources, tables, FAQ shape.
 */

import { parseHTML } from "linkedom";
import { jsonLdTypes } from "../site-audit/audit";
import { assertParsableHtml, HtmlTooComplexError } from "../site-audit/html-guard";
import { classifyUrl, onDomains, type PageKind, type PageScan, type SiteScan } from "./signals";

const PROFILE_HOSTS = [
	"facebook.com",
	"linkedin.com",
	"instagram.com",
	"x.com",
	"twitter.com",
	"youtube.com",
	"tiktok.com",
	"wikipedia.org",
	"wikidata.org",
	"crunchbase.com",
	"github.com",
	"g.page",
	"maps.app.goo.gl",
];
const DATE_META = ["article:modified_time", "og:updated_time", "article:published_time", "dc.date", "date"];
const UPDATE_WORDS = ["mis à jour", "mise à jour", "updated", "last updated", "dernière modification"];
const AUTHOR_CLASSES = ["author", "byline", "auteur"];
const LEAD_MIN = 60;
const LEAD_MAX = 300;
const PERCENT_SIGN = "%";
const TEL_SCHEME = "tel:";
const QUESTION_MARK = "?";
const MAX_LINKS = 400;

type Root = ReturnType<typeof parseHTML>["document"];

// Runs of whitespace (spaces, tabs, newlines) split words: "a \n b" → ["a", "b"]; "ab" stays whole.
// https://regex101.com/?flavor=javascript&regex=%5Cs%2B&flags=gu&testString=a%20%0A%20b%0Aab
const WHITESPACE = /\s+/u;

function textOf(node: { textContent?: string | null } | null | undefined): string {
	return (node?.textContent ?? "").split(WHITESPACE).filter(Boolean).join(" ");
}

function metaValue(document: Root, key: string): string {
	const node =
		document.querySelector(`meta[name="${key}"]`) ?? document.querySelector(`meta[property="${key}"]`) ?? null;
	return (node?.getAttribute("content") ?? "").trim();
}

function visibleText(document: Root): string {
	const body = document.querySelector("body");
	if (!body) return "";
	const clone = body.cloneNode(true) as typeof body;
	clone.querySelectorAll("script,style,noscript,svg,template").forEach((node) => {
		node.remove();
	});
	return textOf(clone);
}

/** "42 %", "42%" and "+15 %" count as figures; "2024" alone does not. */
export function countStatistics(text: string): number {
	const tokens = text.split(" ");
	return tokens.filter((token, index) => {
		const hasDigit = [...token].some((char) => char >= "0" && char <= "9");
		if (!hasDigit) return false;
		return token.endsWith(PERCENT_SIGN) || tokens[index + 1] === PERCENT_SIGN;
	}).length;
}

function hrefs(document: Root): string[] {
	return [...document.querySelectorAll("a[href]")]
		.slice(0, MAX_LINKS)
		.map((node) => (node.getAttribute("href") ?? "").trim());
}

function absolute(href: string, base: string): string | null {
	try {
		return new URL(href, base).toString();
	} catch {
		return null;
	}
}

function hasUpdateDate(document: Root, html: string, text: string): boolean {
	if (DATE_META.some((key) => metaValue(document, key))) return true;
	if (document.querySelector("time[datetime]")) return true;
	if (html.includes('"dateModified"')) return true;
	const lower = text.toLowerCase();
	return UPDATE_WORDS.some((word) => lower.includes(word));
}

function hasAuthorMark(document: Root, html: string): boolean {
	if (metaValue(document, "author")) return true;
	if (document.querySelector('[rel="author"]')) return true;
	if (html.includes('"author"')) return true;
	return AUTHOR_CLASSES.some((name) => document.querySelector(`[class*="${name}"]`));
}

function leadParagraph(document: Root): string {
	const paragraphs = [...document.querySelectorAll("main p, article p, p")].map((node) => textOf(node));
	const first = paragraphs.find((text) => text.length >= LEAD_MIN) ?? "";
	return first.slice(0, LEAD_MAX);
}

const OK_STATUS = 200;

/** Throws HtmlTooComplexError, before any parsing, for a page too large or too deeply nested. */
export function analyzePage(html: string, url: string, status = OK_STATUS, kind?: PageKind): PageScan {
	assertParsableHtml(html);
	const { document } = parseHTML(html);
	const text = visibleText(document);
	const links = hrefs(document);
	const absoluteLinks = links.map((href) => absolute(href, url)).filter((href): href is string => href !== null);
	const external = absoluteLinks.filter((href) => href.startsWith("http") && !onDomains(href, [url]));
	const headings = [...document.querySelectorAll("h2,h3")].map((node) => textOf(node)).filter(Boolean);
	return {
		url,
		kind: kind ?? classifyUrl(url),
		status,
		title: textOf(document.querySelector("title")),
		metaDescription: metaValue(document, "description"),
		lead: leadParagraph(document),
		h1: [...document.querySelectorAll("h1")].map((node) => textOf(node)).filter(Boolean),
		headings,
		words: text ? text.split(" ").length : 0,
		lang: (document.querySelector("html")?.getAttribute("lang") ?? "").trim().toLowerCase(),
		jsonLdTypes: jsonLdTypes(html),
		hasDateModified: hasUpdateDate(document, html, text),
		hasAuthor: hasAuthorMark(document, html),
		tables: document.querySelectorAll("table").length,
		statistics: countStatistics(text),
		outboundLinks: new Set(external.map((href) => new URL(href).hostname)).size,
		quotations: document.querySelectorAll("blockquote,q").length,
		questionHeadings: headings.filter((heading) => heading.trim().endsWith(QUESTION_MARK)).length,
		imagesWithoutAlt: [...document.querySelectorAll("img")].filter((node) => !node.getAttribute("alt")?.trim()).length,
		hasOpenGraph: Boolean(metaValue(document, "og:title")),
		phones: [
			...new Set(
				links.filter((href) => href.toLowerCase().startsWith(TEL_SCHEME)).map((href) => href.slice(TEL_SCHEME.length)),
			),
		],
		profileLinks: [...new Set(external.filter((href) => onDomains(href, PROFILE_HOSTS)))],
	};
}

export type PageFetcher = (url: string) => Promise<{ status: number; body: string } | null>;

const KEY_KINDS: PageKind[] = ["about", "pricing", "contact", "faq", "glossary", "comparison", "press", "service"];
const ARTICLES = 3;
const PRODUCTS = 2;
const CITED = 3;
export const MAX_SCANNED_PAGES = 14;
const SUCCESS_MIN = 200;
const SUCCESS_MAX = 299;

/** Which pages to read: home, one of each key kind, a few articles and products, then pages AI cites. */
export function pickPages(origin: string, sitemapUrls: readonly string[], citedUrls: readonly string[]): string[] {
	const home = `${origin}/`;
	const own = sitemapUrls.filter((url) => onDomains(url, [origin]));
	const firstOf = (kind: PageKind) => own.find((url) => classifyUrl(url) === kind);
	const keyPages = KEY_KINDS.map(firstOf).filter((url): url is string => Boolean(url));
	const several = (kind: PageKind, count: number) => own.filter((url) => classifyUrl(url) === kind).slice(0, count);
	const picked = [
		home,
		...keyPages,
		...several("article", ARTICLES),
		...several("product", PRODUCTS),
		...citedUrls.slice(0, CITED),
	];
	return [...new Set(picked)].slice(0, MAX_SCANNED_PAGES);
}

function analyzeOrSkip(html: string, url: string, status: number): PageScan | null {
	try {
		return analyzePage(html, url, status);
	} catch (error) {
		if (!(error instanceof HtmlTooComplexError)) throw error;
		console.warn(`[kit] page left out of the scan: ${url}`, error.message);
		return null;
	}
}

/** Reads the picked pages; a page that fails, or is too complex to parse safely, is left out. */
export async function scanSite(
	origin: string,
	sitemapUrls: readonly string[],
	citedUrls: readonly string[],
	fetchPage: PageFetcher,
): Promise<SiteScan> {
	const urls = pickPages(origin, sitemapUrls, citedUrls);
	const results = await Promise.all(
		urls.map(async (url) => {
			const page = await fetchPage(url).catch(() => null);
			if (!page || page.status < SUCCESS_MIN || page.status > SUCCESS_MAX) return null;
			return analyzeOrSkip(page.body, url, page.status);
		}),
	);
	return {
		origin,
		sitemapUrls: [...sitemapUrls],
		pages: results.filter((page): page is PageScan => page !== null),
	};
}
