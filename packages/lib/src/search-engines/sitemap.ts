/**
 * Reads a site's sitemap (and the sitemaps an index lists) to know which pages
 * exist and when they last changed: what IndexNow submits, and which pages
 * Search Console and Bing are asked about.
 */

import { safeFetch } from "../site-audit/safe-fetch";

export interface SitemapEntry {
	url: string;
	lastmod: Date | null;
}

const MAX_CHILD_SITEMAPS = 20;
const MAX_ENTRIES = 10_000;

function text(block: string, tag: string): string | undefined {
	const match = block.match(new RegExp(`<${tag}>\\s*(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?\\s*</${tag}>`, "i"));
	return match?.[1]?.trim().replace(/&amp;/g, "&");
}

function date(value: string | undefined): Date | null {
	if (!value) return null;
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Entries of a <urlset>, or the child sitemaps of a <sitemapindex>. */
export function parseSitemap(xml: string): { entries: SitemapEntry[]; children: string[] } {
	if (/<sitemapindex[\s>]/i.test(xml)) {
		const children = (xml.match(/<sitemap>[\s\S]*?<\/sitemap>/gi) ?? [])
			.map((block) => text(block, "loc"))
			.filter((loc): loc is string => Boolean(loc));
		return { entries: [], children };
	}
	const entries = (xml.match(/<url>[\s\S]*?<\/url>/gi) ?? []).flatMap((block) => {
		const loc = text(block, "loc");
		return loc ? [{ url: loc, lastmod: date(text(block, "lastmod")) }] : [];
	});
	return { entries, children: [] };
}

/** Every page listed, following one level of sitemap index, up to 10,000. */
export async function readSitemap(sitemapUrl: string, fetcher = safeFetch): Promise<SitemapEntry[]> {
	const first = await fetcher(new URL(sitemapUrl), { accept: "application/xml,text/xml,*/*", maxBytes: 10_000_000 });
	if (!first || first.status !== 200) return [];
	const { entries, children } = parseSitemap(first.body);
	const all = [...entries];
	for (const child of children.slice(0, MAX_CHILD_SITEMAPS)) {
		if (all.length >= MAX_ENTRIES) break;
		const page = await fetcher(new URL(child), { accept: "application/xml,text/xml,*/*", maxBytes: 10_000_000 }).catch(
			() => null,
		);
		if (page?.status === 200) all.push(...parseSitemap(page.body).entries);
	}
	const seen = new Set<string>();
	return all.filter((entry) => !seen.has(entry.url) && seen.add(entry.url)).slice(0, MAX_ENTRIES);
}
