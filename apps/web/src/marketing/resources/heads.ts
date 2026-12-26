/** Titles, descriptions and structured data for the resources index and articles. */

import { getLocale, type Locale } from "@workspace/i18n";
import { absolute, PAGES, resourcePath } from "../paths";
import { breadcrumbLd, faqLd, marketingHead, ogImageUrl } from "../seo";
import { ARTICLES, type Article, RESOURCES_AUTHOR, RESOURCES_AUTHOR_EN, readingMinutes, THEMES } from "./articles";

export const RESOURCES_TITLE = {
	fr: "Ressources GEO : guides pratiques pour être cité par les IA",
	en: "GEO Resources: Practical Guides to Getting Cited by AI",
};

export const RESOURCES_INTRO = {
	fr: "Des guides concrets et sourcés pour apparaître dans ChatGPT, les Aperçus IA de Google, Gemini et Perplexity : méthode, technique, contenus et mesure.",
	en: "Practical, sourced guides to appearing in ChatGPT, Google AI Overviews, Gemini and Perplexity: method, technical setup, content and measurement.",
};

export const RSS_PATH = { fr: "/ressources/rss.xml", en: "/en/resources/rss.xml" };

const HOME = { fr: "Accueil", en: "Home" };
const RESOURCES = { fr: "Ressources", en: "Resources" };
const ORGANIZATION_ID = `${absolute("/")}/#organization`;

export const authorName = (locale: Locale): string => (locale === "fr" ? RESOURCES_AUTHOR : RESOURCES_AUTHOR_EN);

function rssLink(locale: Locale) {
	return {
		rel: "alternate",
		type: "application/rss+xml",
		title: RESOURCES[locale],
		href: absolute(RSS_PATH[locale]),
	};
}

export function resourcesIndexHead() {
	const locale = getLocale();
	const head = marketingHead({
		path: PAGES.resources,
		title: { fr: "Ressources GEO et visibilité IA · Mentazia", en: "GEO and AI Visibility Resources · Mentazia" },
		description: RESOURCES_INTRO,
		jsonLd: [
			{
				"@type": "CollectionPage",
				"@id": `${absolute(PAGES.resources[locale])}#collection`,
				name: RESOURCES_TITLE[locale],
				description: RESOURCES_INTRO[locale],
				url: absolute(PAGES.resources[locale]),
				inLanguage: locale,
				publisher: { "@id": ORGANIZATION_ID },
				mainEntity: {
					"@type": "ItemList",
					itemListElement: ARTICLES.map((article, index) => ({
						"@type": "ListItem",
						position: index + 1,
						url: absolute(resourcePath(article.slug)[locale]),
						name: article.body[locale].title,
					})),
				},
			},
			breadcrumbLd([
				{ name: HOME[locale], path: PAGES.home[locale] },
				{ name: RESOURCES[locale], path: PAGES.resources[locale] },
			]),
		],
	});
	return { ...head, links: [...head.links, rssLink(locale)] };
}

export function articleLd(article: Article, locale: Locale): object {
	const body = article.body[locale];
	const url = absolute(resourcePath(article.slug)[locale]);
	return {
		"@type": "Article",
		"@id": `${url}#article`,
		headline: body.title,
		description: body.description,
		inLanguage: locale,
		datePublished: article.published,
		dateModified: article.updated,
		author: {
			"@type": "Organization",
			name: authorName(locale),
			url: absolute(PAGES.about[locale]),
		},
		publisher: { "@id": ORGANIZATION_ID },
		mainEntityOfPage: url,
		url,
		image: ogImageUrl(resourcePath(article.slug)[locale]),
		articleSection: THEMES[article.theme][locale],
		keywords: article.keyword[locale],
		wordCount: body.words,
		timeRequired: `PT${readingMinutes(article, locale)}M`,
		isPartOf: { "@id": `${absolute(PAGES.resources[locale])}#collection` },
		citation: article.sources.map((source) => source.url),
	};
}

export function articleHead(article: Article) {
	const locale = getLocale();
	const body = article.body[locale];
	const path = resourcePath(article.slug);
	const faqs = body.faq.map((item) => ({ q: { fr: item.q, en: item.q }, a: { fr: item.a, en: item.a } }));
	const head = marketingHead({
		path,
		title: { fr: article.body.fr.metaTitle, en: article.body.en.metaTitle },
		description: { fr: article.body.fr.description, en: article.body.en.description },
		ogType: "article",
		jsonLd: [
			articleLd(article, locale),
			...(faqs.length ? [faqLd(faqs, locale)] : []),
			breadcrumbLd([
				{ name: HOME[locale], path: PAGES.home[locale] },
				{ name: RESOURCES[locale], path: PAGES.resources[locale] },
				{ name: body.title, path: path[locale] },
			]),
		],
	});
	return {
		...head,
		meta: [
			...head.meta,
			{ property: "article:published_time", content: article.published },
			{ property: "article:modified_time", content: article.updated },
			{ property: "article:section", content: THEMES[article.theme][locale] },
		],
		links: [...head.links, rssLink(locale)],
	};
}
