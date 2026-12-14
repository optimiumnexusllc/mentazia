/**
 * RSS 2.0 and Atom feeds for any list of dated pages (resources, articles, case
 * studies), one feed per language. Pure: a route only picks the items and sends
 * the string with its content type (FEED_CONTENT_TYPES).
 */

import { BRAND } from "@workspace/config/brand";
import type { Locale } from "@workspace/i18n";
import { absolute } from "./paths";

export interface FeedItem {
	title: string;
	/** Path of the page on the public site. */
	path: string;
	summary: string;
	/** ISO date or date-time, as shown on the page. */
	published: string;
	updated?: string;
	/** A named author when the page credits one; the brand otherwise. */
	author?: string;
	categories?: string[];
}

export interface FeedInput {
	title: string;
	description: string;
	locale: Locale;
	/** Path of the HTML page that lists the items. */
	path: string;
	/** Path of the feed itself, for its self link. */
	feedPath: string;
	items: FeedItem[];
}

export const FEED_CONTENT_TYPES = {
	rss: "application/rss+xml; charset=utf-8",
	atom: "application/atom+xml; charset=utf-8",
} as const;

const escapeXml = (value: string) =>
	value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&apos;");

const toDate = (value: string) => new Date(value.length === "YYYY-MM-DD".length ? `${value}T00:00:00Z` : value);

/** Newest first, as readers expect. */
const newestFirst = (items: FeedItem[]) =>
	[...items].sort((a, b) => toDate(b.updated ?? b.published).getTime() - toDate(a.updated ?? a.published).getTime());

const latest = (items: FeedItem[]) => {
	const [first] = newestFirst(items);
	return first ? toDate(first.updated ?? first.published) : new Date(0);
};

export function rssFeed(input: FeedInput): string {
	const items = newestFirst(input.items).map((item) =>
		[
			"<item>",
			`<title>${escapeXml(item.title)}</title>`,
			`<link>${escapeXml(absolute(item.path))}</link>`,
			`<guid isPermaLink="true">${escapeXml(absolute(item.path))}</guid>`,
			`<description>${escapeXml(item.summary)}</description>`,
			`<pubDate>${toDate(item.published).toUTCString()}</pubDate>`,
			`<dc:creator>${escapeXml(item.author ?? BRAND.name)}</dc:creator>`,
			...(item.categories ?? []).map((category) => `<category>${escapeXml(category)}</category>`),
			"</item>",
		].join(""),
	);
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">',
		"<channel>",
		`<title>${escapeXml(input.title)}</title>`,
		`<link>${escapeXml(absolute(input.path))}</link>`,
		`<description>${escapeXml(input.description)}</description>`,
		`<language>${input.locale === "fr" ? "fr-FR" : "en-US"}</language>`,
		`<lastBuildDate>${latest(input.items).toUTCString()}</lastBuildDate>`,
		`<atom:link href="${escapeXml(absolute(input.feedPath))}" rel="self" type="application/rss+xml"/>`,
		...items,
		"</channel>",
		"</rss>",
		"",
	].join("\n");
}

export function atomFeed(input: FeedInput): string {
	const entries = newestFirst(input.items).map((item) =>
		[
			"<entry>",
			`<title>${escapeXml(item.title)}</title>`,
			`<link rel="alternate" type="text/html" href="${escapeXml(absolute(item.path))}"/>`,
			`<id>${escapeXml(absolute(item.path))}</id>`,
			`<published>${toDate(item.published).toISOString()}</published>`,
			`<updated>${toDate(item.updated ?? item.published).toISOString()}</updated>`,
			`<author><name>${escapeXml(item.author ?? BRAND.name)}</name></author>`,
			`<summary>${escapeXml(item.summary)}</summary>`,
			...(item.categories ?? []).map((category) => `<category term="${escapeXml(category)}"/>`),
			"</entry>",
		].join(""),
	);
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		`<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${input.locale}">`,
		`<title>${escapeXml(input.title)}</title>`,
		`<subtitle>${escapeXml(input.description)}</subtitle>`,
		`<link rel="alternate" type="text/html" href="${escapeXml(absolute(input.path))}"/>`,
		`<link rel="self" type="application/atom+xml" href="${escapeXml(absolute(input.feedPath))}"/>`,
		`<id>${escapeXml(absolute(input.feedPath))}</id>`,
		`<updated>${latest(input.items).toISOString()}</updated>`,
		`<author><name>${escapeXml(BRAND.name)}</name></author>`,
		...entries,
		"</feed>",
		"",
	].join("\n");
}

/** The <link rel="alternate"> tags a page adds to its head so readers find its feeds. */
export function feedLinks(title: string, rssPath: string, atomPath?: string) {
	return [
		{ rel: "alternate", type: "application/rss+xml", title, href: absolute(rssPath) },
		...(atomPath ? [{ rel: "alternate", type: "application/atom+xml", title, href: absolute(atomPath) }] : []),
	];
}
