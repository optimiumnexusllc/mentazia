/**
 * /og/<page>.png: the share image of a public page. The URL names only the
 * page; its title and description are read from the page itself, rendered on
 * the server, so a card can only ever show what the page says. Unknown pages
 * get a 404, and each card is drawn once per day at most.
 */

import { TtlCache } from "./lru";
import { cardPath } from "./og-card";
import { bareTitle } from "./seo";
import { isKnownSitePage } from "./site-pages";

const OG_PREFIX = "/og/";
const RENDERER_AGENT = "MentaziaShareCard/1.0";
const HTTP_OK = 200;
const NOT_FOUND = 404;
const DAY_SECONDS = 86_400;
const MS_PER_SECOND = 1000;
/** More than the site's pages in both languages, so the whole site stays drawn. */
const CACHED_CARDS = 500;
/** A drawn card; backed by a plain ArrayBuffer, as a Response body needs. */
export type Png = Uint8Array<ArrayBuffer>;
const CARD_CACHE = new TtlCache<Png | null>({ max: CACHED_CARDS, ttlMs: DAY_SECONDS * MS_PER_SECOND });
const MISS_SECONDS = 60;
/** Pages that had no image a moment ago: asked again within a minute, they are not rendered again. */
const MISSES = new TtlCache<true>({ max: CACHED_CARDS, ttlMs: MISS_SECONDS * MS_PER_SECOND });

/** The page an /og/ address draws, or null when it is not the card of a known page. */
export function ogPageOf(pathname: string): string | null {
	if (!pathname.startsWith(OG_PREFIX)) return null;
	const page = cardPath(pathname.slice(OG_PREFIX.length));
	return page && isKnownSitePage(page) ? page : null;
}

export function isOgPath(pathname: string): boolean {
	return pathname.startsWith(OG_PREFIX);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const MAX_CODE_POINT = 0x10ffff;
/** "&#x27;": the digits follow "#x". */
const HEX_DIGITS_FROM = 2;
const HEX = 16;

// An HTML character reference: matches "&amp;", "&#39;", "&#x27;"; rejects a lone "&".
// https://regex101.com/?flavor=javascript&regex=%26%28%23x%5B0-9a-f%5D%2B%7C%23%5Cd%2B%7C%5Ba-z%5D%2B%29%3B&flags=gi&testString=%26amp%3B%20%26%2339%3B%20%26%23x27%3B%20%26nbsp%3B%0A%26%20alone
const ENTITY = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
// A meta tag: matches '<meta property="og:title" content="Tarifs"/>', not '<link rel="x">'.
// https://regex101.com/?flavor=javascript&regex=%3Cmeta%5Cb%5B%5E%3E%5D%2A%3E&flags=gi&testString=%3Cmeta%20property%3D%22og%3Atitle%22%20content%3D%22Tarifs%22%2F%3E%0A%3Clink%20rel%3D%22x%22%3E
const META = /<meta\b[^>]*>/gi;
// A double-quoted attribute: matches 'content="A &amp; B"' → (content, A &amp; B); rejects "content=unquoted".
// https://regex101.com/?flavor=javascript&regex=%28%5Ba-zA-Z%3A-%5D%2B%29%3D%22%28%5B%5E%22%5D%2A%29%22&flags=g&testString=property%3D%22og%3Atitle%22%20content%3D%22A%20%26amp%3B%20B%22%0Acontent%3Dunquoted
const ATTRIBUTE = /([a-zA-Z:-]+)="([^"]*)"/g;

function decodeEntities(text: string): string {
	return text.replace(ENTITY, (whole, code: string) => {
		if (!code.startsWith("#")) return ENTITIES[code.toLowerCase()] ?? whole;
		const hex = code[1]?.toLowerCase() === "x";
		const value = hex ? Number.parseInt(code.slice(HEX_DIGITS_FROM), HEX) : Number(code.slice(1));
		return Number.isInteger(value) && value >= 0 && value <= MAX_CODE_POINT ? String.fromCodePoint(value) : whole;
	});
}

function metaContents(html: string): Map<string, string> {
	const head = html.slice(0, Math.max(0, html.indexOf("</head>")) || html.length);
	const entries = [...head.matchAll(META)].flatMap((match) => {
		const attributes = new Map([...match[0].matchAll(ATTRIBUTE)].map((pair) => [pair[1] ?? "", pair[2] ?? ""]));
		const key = attributes.get("property") ?? attributes.get("name");
		const content = attributes.get("content");
		return key && content !== undefined ? [[key, decodeEntities(content)] as const] : [];
	});
	return new Map(entries);
}

export interface CardText {
	title: string;
	description: string;
}

/** The title and description a page declares for sharing, read from its HTML. */
export function cardTextFromHtml(html: string): CardText | null {
	const metas = metaContents(html);
	const title = metas.get("og:title") ?? metas.get("twitter:title");
	const description = metas.get("og:description") ?? metas.get("description");
	if (!title || !description) return null;
	return { title: bareTitle(title), description };
}

export type PageFetcher = (request: Request) => Promise<Response> | Response;
export type CardRenderer = (page: string, text: CardText) => Promise<Png>;

async function defaultRenderer(page: string, text: CardText): Promise<Png> {
	const [{ OG_FONTS }, { renderOgPng }, { OG_HEIGHT, OG_WIDTH }, { ogCard }, { iconDataUri }] = await Promise.all([
		import("@workspace/og/fonts"),
		import("@workspace/og/rasterize"),
		import("@workspace/og/render"),
		import("./og-card"),
		import("@/server/og-icon"),
	]);
	const png = await renderOgPng(ogCard({ path: page, ...text, iconDataUri: iconDataUri() }), {
		width: OG_WIDTH,
		height: OG_HEIGHT,
		fonts: OG_FONTS,
	});
	return new Uint8Array(png);
}

async function drawCard(origin: URL, page: string, fetchPage: PageFetcher, render: CardRenderer): Promise<Png | null> {
	const response = await fetchPage(
		new Request(`${origin.origin}${page}`, {
			headers: { accept: "text/html", host: origin.host, "user-agent": RENDERER_AGENT },
		}),
	);
	if (response.status !== HTTP_OK || !(response.headers.get("content-type") ?? "").includes("text/html")) return null;
	const text = cardTextFromHtml(await response.text());
	return text ? await render(page, text) : null;
}

export interface OgImageOptions {
	render?: CardRenderer;
	cache?: TtlCache<Png | null>;
	misses?: TtlCache<true>;
}

/** The share image of `page`, drawn from the page's own head; 404 when the page does not exist. */
export async function ogImageResponse(
	request: Request,
	page: string | null,
	fetchPage: PageFetcher,
	{ render = defaultRenderer, cache = CARD_CACHE, misses = MISSES }: OgImageOptions = {},
): Promise<Response> {
	const notFound = () =>
		new Response("Not found", {
			status: NOT_FOUND,
			headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" },
		});
	if (!page || (request.method !== "GET" && request.method !== "HEAD")) return notFound();
	const origin = new URL(request.url);
	if (misses.has(page)) return notFound();
	// A missing page is remembered for a minute only: a case study just published soon gets its image.
	const png = await cache.getOrCompute(
		page,
		() => drawCard(origin, page, fetchPage, render),
		(drawn) => drawn !== null,
	);
	if (!png) {
		misses.set(page, true);
		return notFound();
	}
	return new Response(request.method === "HEAD" ? null : png, {
		headers: {
			"Content-Type": "image/png",
			// A day, not forever: the page's title can change; OG_CARD_VERSION (seo.ts) in the URL renews cards after a redesign.
			"Cache-Control": `public, max-age=${DAY_SECONDS}`,
		},
	});
}
