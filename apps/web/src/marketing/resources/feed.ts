/** RSS 2.0 feed of the resources section, one per language, and the sitemap pairs. */

import { BRAND } from "@workspace/config/brand";
import type { Locale } from "@workspace/i18n";
import { absolute, type Localized, PAGES, resourcePath } from "../paths";
import { ARTICLES, RESOURCES_UPDATED } from "./articles";
import { authorName, RESOURCES_INTRO, RESOURCES_TITLE, RSS_PATH } from "./heads";

const escapeXml = (value: string): string =>
	value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&apos;");

const rfc822 = (isoDate: string): string => new Date(`${isoDate}T08:00:00Z`).toUTCString();

/** Every article as its French/English pair, for the sitemap (the index page is in PAGES). */
export function articlePages(): Localized[] {
	return ARTICLES.map((article) => resourcePath(article.slug));
}

export function resourcesRss(locale: Locale): string {
	const items = [...ARTICLES]
		.sort((a, b) => b.published.localeCompare(a.published))
		.map((article) => {
			const url = absolute(resourcePath(article.slug)[locale]);
			const body = article.body[locale];
			return [
				"<item>",
				`<title>${escapeXml(body.title)}</title>`,
				`<link>${escapeXml(url)}</link>`,
				`<guid isPermaLink="true">${escapeXml(url)}</guid>`,
				`<pubDate>${rfc822(article.published)}</pubDate>`,
				`<dc:creator>${escapeXml(authorName(locale))}</dc:creator>`,
				`<description>${escapeXml(body.description)}</description>`,
				"</item>",
			].join("");
		});
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">',
		"<channel>",
		`<title>${escapeXml(`${BRAND.name} · ${RESOURCES_TITLE[locale]}`)}</title>`,
		`<link>${escapeXml(absolute(PAGES.resources[locale]))}</link>`,
		`<atom:link href="${escapeXml(absolute(RSS_PATH[locale]))}" rel="self" type="application/rss+xml"/>`,
		`<description>${escapeXml(RESOURCES_INTRO[locale])}</description>`,
		`<language>${locale === "fr" ? "fr-FR" : "en-US"}</language>`,
		`<lastBuildDate>${rfc822(RESOURCES_UPDATED)}</lastBuildDate>`,
		...items,
		"</channel>",
		"</rss>",
		"",
	].join("\n");
}

/** Lines for llms.txt (llmstxt.org link format), ready to append under a "## Resources" heading. */
export function resourcesLlmsLines(locale: Locale): string[] {
	return ARTICLES.map(
		(article) =>
			`- [${article.body[locale].title}](${absolute(resourcePath(article.slug)[locale])}): ${article.body[locale].description}`,
	);
}
