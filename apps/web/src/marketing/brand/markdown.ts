/**
 * The Markdown version of every public page, as Mentazia Edge does for its
 * customers: `/<page>.md` (`/index.md` for the home page) or the page's own
 * address asked with `Accept: text/markdown`. The Markdown is written from the
 * page's own server-rendered `<main>`, so it can never say something the page
 * does not. Any page that `isMarketingPath` knows gets one, with no extra work.
 */

import { BRAND } from "@workspace/config/brand";
import { extractMain, markdownPath, normalizePath, pageOfMarkdownPath } from "@workspace/lib/edge";
import { absolute, isMarketingPath, localeOfPath } from "../paths";

export interface MarkdownRequest {
	/** The page whose Markdown is asked for, normalized ("/" for the home page). */
	readonly page: string;
	/** Asked at the .md address, rather than by content negotiation at the page's own one. */
	readonly suffix: boolean;
}

export const MARKDOWN_TYPE = "text/markdown; charset=utf-8";
const RENDERER_AGENT = "MentaziaMarkdown/1.0";
const HTTP_OK = 200;

// One media range of an Accept header with its optional weight: "text/markdown;q=0.9" → type, q.
// https://regex101.com/?flavor=javascript&regex=%5E%5Cs*(%5B%5E%3B%5Cs%5D%2B)(%3F%3A.*%3F%3B%5Cs*q%3D(%5B0-9.%5D%2B))%3F&flags=i&testString=text%2Fmarkdown%3Bq%3D0.9%0Atext%2Fhtml
const MEDIA_RANGE = /^\s*([^;\s]+)(?:.*?;\s*q=([0-9.]+))?/i;

function weightOf(part: string): [string, number] | null {
	const match = MEDIA_RANGE.exec(part);
	if (!match?.[1]) return null;
	const q = match[2] === undefined ? 1 : Number(match[2]);
	return [match[1].toLowerCase(), Number.isFinite(q) ? q : 0];
}

function weights(accept: string): Map<string, number> {
	return new Map(
		accept
			.split(",")
			.map(weightOf)
			.filter((entry): entry is [string, number] => entry !== null),
	);
}

/** Markdown is listed, and weighted at least as high as HTML. Browsers never list it. */
export function prefersMarkdown(accept: string | null | undefined): boolean {
	if (!accept) return false;
	const q = weights(accept);
	const markdown = q.get("text/markdown") ?? 0;
	if (markdown <= 0) return false;
	return markdown >= (q.get("text/html") ?? q.get("*/*") ?? 0);
}

export function isPublicPage(page: string): boolean {
	return page === "/" || isMarketingPath(page);
}

/** Whether this request asks for a page's Markdown, and for which page. */
export function markdownRequestOf(request: Request): MarkdownRequest | null {
	if (request.method !== "GET" && request.method !== "HEAD") return null;
	const { pathname } = new URL(request.url);
	const fromSuffix = pageOfMarkdownPath(pathname);
	if (fromSuffix) return isPublicPage(fromSuffix) ? { page: fromSuffix, suffix: true } : null;
	if (!prefersMarkdown(request.headers.get("accept"))) return null;
	const page = normalizePath(pathname);
	return isPublicPage(page) ? { page, suffix: false } : null;
}

/** The address host routing should decide on: the page's own, so its Markdown lives on the same host. */
export function routingUrl(request: Request, markdown: MarkdownRequest | null): URL {
	const url = new URL(request.url);
	if (markdown?.suffix) url.pathname = markdown.page;
	return url;
}

/** A redirect of a page, turned into the redirect of its Markdown. */
export function markdownLocation(location: string): string {
	const url = new URL(location);
	url.pathname = markdownPath(url.pathname);
	return url.toString();
}

/** The public address of a page's Markdown. */
export function markdownUrl(page: string): string {
	return absolute(markdownPath(page));
}

const yaml = (value: string) => JSON.stringify(value);

export interface MarkdownDocumentInput {
	readonly page: string;
	readonly title: string;
	readonly description: string | null;
	readonly markdown: string;
}

/** The page's Markdown under a short header saying what it is and where it comes from. */
export function markdownDocument(input: MarkdownDocumentInput): string {
	const header = [
		"---",
		`title: ${yaml(input.title)}`,
		...(input.description ? [`description: ${yaml(input.description)}`] : []),
		`url: ${yaml(absolute(input.page))}`,
		`markdown: ${yaml(markdownUrl(input.page))}`,
		`lang: ${localeOfPath(input.page)}`,
		`publisher: ${yaml(`${BRAND.name} (${BRAND.legalEntity})`)}`,
		"---",
	];
	return `${header.join("\n")}\n\n${input.markdown.trim()}\n`;
}

export type PageFetcher = (request: Request) => Promise<Response> | Response;

/** The page rendered as an anonymous visitor would get it (no cookies), as Markdown; null when it is not a page. */
export async function renderMarkdown(request: Request, page: string, fetchPage: PageFetcher): Promise<Response | null> {
	const origin = new URL(request.url);
	const pageUrl = new URL(page, origin);
	const response = await fetchPage(
		new Request(pageUrl, {
			headers: { accept: "text/html", host: origin.host, "user-agent": RENDERER_AGENT },
		}),
	);
	if (response.status !== HTTP_OK || !(response.headers.get("content-type") ?? "").includes("text/html")) return null;
	const extracted = extractMain(await response.text(), absolute(page));
	if (!extracted?.markdown) return null;
	const body = markdownDocument({ page, ...extracted });
	return new Response(request.method === "HEAD" ? null : body, {
		headers: {
			"Content-Type": MARKDOWN_TYPE,
			"Cache-Control": "public, max-age=3600",
			Vary: "Accept",
			Link: `<${absolute(page)}>; rel="canonical", <${absolute("/llms.txt")}>; rel="describedby"`,
			"Content-Language": localeOfPath(page),
		},
	});
}

function appendHeader(headers: Headers, name: string, value: string): void {
	const current = headers.get(name);
	if (!current) headers.set(name, value);
	else if (!current.toLowerCase().includes(value.toLowerCase())) headers.set(name, `${current}, ${value}`);
}

/** An HTML public page says where its Markdown is, and that its address also serves Markdown. */
export function withMarkdownAlternate(request: Request, response: Response): Response {
	if (request.method !== "GET" && request.method !== "HEAD") return response;
	if (!(response.headers.get("content-type") ?? "").includes("text/html")) return response;
	const page = normalizePath(new URL(request.url).pathname);
	if (!isPublicPage(page)) return response;
	appendHeader(response.headers, "Vary", "Accept");
	appendHeader(response.headers, "Link", `<${markdownUrl(page)}>; rel="alternate"; type="text/markdown"`);
	return response;
}
