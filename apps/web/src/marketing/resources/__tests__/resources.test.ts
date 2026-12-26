import { runWithLocale } from "@workspace/i18n/server";
import { describe, expect, it } from "vitest";
import { FEATURES } from "../../content";
import { allPages, siteSitemap } from "../../feeds";
import { isMarketingPath, PAGES, resourcePath } from "../../paths";
import { ARTICLES, findArticle, readingMinutes } from "../articles";
import { resourcesRss } from "../feed";
import { articleHead, resourcesIndexHead } from "../heads";
import { parseArticle } from "../markdown";

const LOCALES = ["fr", "en"] as const;
const MIN_TITLE = 20;
const MAX_TITLE = 65;
const MIN_DESCRIPTION = 70;
const MAX_DESCRIPTION = 165;
const ARTICLE_COUNT = 12;
const MIN_SUMMARY_POINTS = 3;
const MIN_SECTIONS = 3;
const MIN_INTERNAL_LINKS = 3;
const MIN_SOURCES = 2;
const MIN_FRENCH_WORDS = 1200;
const MAX_FRENCH_WORDS = 2200;
const MIN_READING_MINUTES = 5;
const ITEM_TAG = "<item>";
// A raw "&" that does not start an XML entity: matches the "&" in "Tom & Jerry"; rejects "Tom &amp; Jerry".
// https://regex101.com/?flavor=javascript&regex=%26(%3F!amp%3B%7Clt%3B%7Cgt%3B%7Cquot%3B%7Capos%3B)&flags=g&testString=Tom%20%26%20Jerry%0ATom%20%26amp%3B%20Jerry
const UNESCAPED_AMPERSAND = /&(?!amp;|lt;|gt;|quot;|apos;)/;
const EXTERNAL = "https://";
const SITE = "https://www.mentazia.com";

const knownPaths = new Set(allPages().flatMap((pair) => [pair.fr, pair.en]));
const featureIds = new Set(FEATURES.map((feature) => feature.id));

/** An internal link resolves when its page exists; an anchor on the features page must name a real feature. */
function internalLinkIsValid(href: string): boolean {
	const [path = "", anchor] = href.split("#");
	if (!knownPaths.has(path)) return false;
	const isFeatures = path === PAGES.features.fr || path === PAGES.features.en;
	return !anchor || !isFeatures || featureIds.has(anchor);
}

const cases = ARTICLES.flatMap((article) => LOCALES.map((locale) => ({ key: article.key, locale, article })));

describe("resource articles", () => {
	it("are twelve, with unique slugs in both languages", () => {
		expect(ARTICLES).toHaveLength(ARTICLE_COUNT);
		LOCALES.forEach((locale) => {
			const slugs = ARTICLES.map((article) => article.slug[locale]);
			expect(new Set(slugs).size).toBe(slugs.length);
		});
	});

	it.each(cases)("$key ($locale) has search-friendly title and description", ({ article, locale }) => {
		const body = article.body[locale];
		expect(body.title.length).toBeGreaterThan(MIN_TITLE);
		expect(body.metaTitle.length).toBeGreaterThanOrEqual(MIN_TITLE);
		expect(body.metaTitle.length).toBeLessThanOrEqual(MAX_TITLE);
		expect(body.description.length).toBeGreaterThanOrEqual(MIN_DESCRIPTION);
		expect(body.description.length).toBeLessThanOrEqual(MAX_DESCRIPTION);
	});

	it.each(cases)(
		"$key ($locale) has a summary, sections, internal links that resolve and sources",
		({ article, locale }) => {
			const body = article.body[locale];
			expect(body.summary.length).toBeGreaterThanOrEqual(MIN_SUMMARY_POINTS);
			expect(body.sections.length).toBeGreaterThanOrEqual(MIN_SECTIONS);
			const internal = body.links.filter((href) => href.startsWith("/"));
			expect(new Set(internal).size).toBeGreaterThanOrEqual(MIN_INTERNAL_LINKS);
			expect(internal.filter((href) => !internalLinkIsValid(href))).toEqual([]);
			const localePrefixOk = internal.every((href) => (locale === "en") === href.startsWith("/en"));
			expect(localePrefixOk).toBe(true);
			expect(article.sources.length).toBeGreaterThanOrEqual(MIN_SOURCES);
			const sourceUrls = new Set(article.sources.map((source) => source.url));
			const external = body.links.filter((href) => href.startsWith(EXTERNAL));
			expect(external.filter((href) => !sourceUrls.has(href))).toEqual([]);
			expect(body.links.every((href) => href.startsWith("/") || href.startsWith(EXTERNAL))).toBe(true);
		},
	);

	it.each(ARTICLES.map((article) => ({ key: article.key, article })))(
		"$key is substantial in French",
		({ article }) => {
			expect(article.body.fr.words).toBeGreaterThanOrEqual(MIN_FRENCH_WORDS);
			expect(article.body.fr.words).toBeLessThanOrEqual(MAX_FRENCH_WORDS);
			expect(readingMinutes(article, "fr")).toBeGreaterThanOrEqual(MIN_READING_MINUTES);
		},
	);

	it("link related articles that exist and are not themselves", () => {
		const keys = new Set(ARTICLES.map((article) => article.key));
		ARTICLES.forEach((article) => {
			expect(article.related.length).toBeTruthy();
			expect(article.related).not.toContain(article.key);
			expect(article.related.filter((key) => !keys.has(key))).toEqual([]);
		});
	});

	it("are found by their own slug only", () => {
		const [first] = ARTICLES;
		expect(first && findArticle(first.slug.fr, "fr")).toBe(first);
		expect(first && findArticle(first.slug.fr, "en")).toBeUndefined();
	});
});

describe("resource pages", () => {
	it("are public, in the sitemap, with hreflang pairs", () => {
		const sitemap = siteSitemap();
		expect(isMarketingPath(PAGES.resources.fr) && isMarketingPath(PAGES.resources.en)).toBe(true);
		ARTICLES.forEach((article) => {
			const path = resourcePath(article.slug);
			expect(isMarketingPath(path.fr) && isMarketingPath(path.en)).toBe(true);
			expect(sitemap).toContain(`<loc>${SITE}${path.fr}</loc>`);
			expect(sitemap).toContain(`<loc>${SITE}${path.en}</loc>`);
		});
		expect(isMarketingPath("/ressources/rss.xml")).toBe(true);
	});

	it("describe each article as an Article with breadcrumbs, and its visible FAQ", () => {
		const article = ARTICLES[0];
		if (!article) throw new Error("no article");
		const head = runWithLocale("en", () => articleHead(article));
		const graph = JSON.parse(head.scripts[0]?.children ?? "{}")["@graph"] as { "@type": string }[];
		const types = graph.map((node) => node["@type"]);
		expect(types).toEqual(expect.arrayContaining(["Article", "BreadcrumbList", "FAQPage"]));
		const node = graph.find((item) => item["@type"] === "Article") as Record<string, unknown>;
		expect(node.headline).toBe(article.body.en.title);
		expect(node.datePublished).toBe(article.published);
		const shareImage = head.meta.find((tag) => "property" in tag && tag.property === "og:image");
		expect(node.image, "the share image the page already declares").toBe(shareImage?.content);
		expect(head.links).toContainEqual({ rel: "canonical", href: `${SITE}${resourcePath(article.slug).en}` });
		expect(head.links).toContainEqual({
			rel: "alternate",
			hrefLang: "fr",
			href: `${SITE}${resourcePath(article.slug).fr}`,
		});
	});

	it("leave FAQPage out when an article has no FAQ", () => {
		const article = ARTICLES[0];
		if (!article) throw new Error("no article");
		const withoutFaq = { ...article, body: { ...article.body, fr: { ...article.body.fr, faq: [] } } };
		const head = runWithLocale("fr", () => articleHead(withoutFaq));
		expect(head.scripts[0]?.children).not.toContain("FAQPage");
	});

	it("list every article on the index page and in a valid RSS feed", () => {
		const head = runWithLocale("fr", () => resourcesIndexHead());
		expect(head.scripts[0]?.children).toContain("CollectionPage");
		expect(head.links).toContainEqual(expect.objectContaining({ type: "application/rss+xml" }));
		const rss = resourcesRss("en");
		expect(rss.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
		expect(rss.split(ITEM_TAG).length - 1).toBe(ARTICLES.length);
		expect(rss).not.toMatch(UNESCAPED_AMPERSAND);
	});
});

describe("article markdown", () => {
	const sample = [
		"---",
		"title: T",
		"description: D",
		"---",
		"Intro with [a link](/geo) and **bold**.",
		"",
		"## En bref {#en-bref}",
		"",
		"- One",
		"- Two",
		"",
		"## Section {#s}",
		"",
		"^ Caption",
		"| A | B |",
		"|---|---|",
		"| 1 | [x](https://example.com) |",
		"",
		"```",
		"# not a heading",
		"",
		"User-agent: *",
		"```",
		"",
		"> A note.",
		"",
		"## Questions {#faq}",
		"",
		"### First?",
		"Answer one.",
		"",
		"### Second?",
		"",
		"Answer two.",
	].join("\n");
	const parsed = parseArticle(sample);

	it("reads metadata, summary, sections, tables, code and FAQ", () => {
		expect(parsed.meta).toEqual({ title: "T", description: "D" });
		expect(parsed.summary.map((item) => item.map((part) => part.text).join(""))).toEqual(["One", "Two"]);
		expect(parsed.sections.map((section) => section.id)).toEqual(["s", "faq"]);
		const [table, code, note] = parsed.sections[0]?.blocks ?? [];
		expect(table).toMatchObject({ type: "table", caption: "Caption" });
		expect(code).toEqual({ type: "code", text: "# not a heading\n\nUser-agent: *" });
		expect(note?.type).toBe("note");
		expect(parsed.faq).toEqual([
			{ q: "First?", a: "Answer one." },
			{ q: "Second?", a: "Answer two." },
		]);
		expect(parsed.links).toEqual(["/geo", "https://example.com"]);
	});
});
