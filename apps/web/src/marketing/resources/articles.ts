/**
 * The "Ressources" section: articles around the /geo pillar guide. Each
 * article's text lives in ./articles/<key>.<locale>.md; this file holds what
 * the two languages share (theme, dates, sources, related articles).
 */

import type { Locale } from "@workspace/i18n";
import { fillEngineTokens } from "../engines";
import type { Localized } from "../paths";
import { type ParsedArticle, parseArticle } from "./markdown";

export const THEMES = {
	strategy: { fr: "Stratégie", en: "Strategy" },
	content: { fr: "Contenu et notoriété", en: "Content and Reputation" },
	technical: { fr: "Technique", en: "Technical" },
	measurement: { fr: "Mesure", en: "Measurement" },
} as const satisfies Record<string, Localized>;

export type ThemeKey = keyof typeof THEMES;

export const SearchIntent = {
	informational: "informational",
	commercial: "commercial",
} as const;
export type SearchIntent = (typeof SearchIntent)[keyof typeof SearchIntent];

export interface Source {
	readonly title: string;
	readonly publisher: string;
	/** ISO date of publication, or of the last update the source shows; absent for living documentation. */
	readonly date?: string;
	readonly url: string;
}

export interface ArticleMeta {
	/** Stable identifier, also the French slug and the file name. */
	readonly key: string;
	readonly slug: Localized;
	readonly theme: ThemeKey;
	readonly pillar: boolean;
	readonly keyword: Localized;
	readonly intent: SearchIntent;
	readonly published: string;
	readonly updated: string;
	readonly sources: readonly Source[];
	/** Keys of the articles shown as further reading. */
	readonly related: readonly string[];
}

export interface Article extends ArticleMeta {
	readonly body: Readonly<
		Record<Locale, ParsedArticle & { readonly title: string; readonly metaTitle: string; readonly description: string }>
	>;
}

export const RESOURCES_AUTHOR = "L’équipe Mentazia (Optimium Nexus, LLC)";
export const RESOURCES_AUTHOR_EN = "The Mentazia team (Optimium Nexus, LLC)";
/** When the sources below were last checked. */
export const SOURCES_CHECKED = "2026-12-13";

const WORDS_PER_MINUTE = 220;
const PUBLISHED = "2026-12-14";

const SRC = {
	googleAiFeatures: {
		title: "AI features and your website",
		publisher: "Google Search Central",
		date: "2026-12-02",
		url: "https://developers.google.com/search/docs/appearance/ai-features",
	},
	googleAiGuide: {
		title: "Optimizing your website for generative AI features on Google Search",
		publisher: "Google Search Central",
		date: "2026-12-02",
		url: "https://developers.google.com/search/docs/fundamentals/ai-optimization-guide",
	},
	googleExtended: {
		title: "Overview of the Google-Extended token",
		publisher: "Google",
		url: "https://developers.google.com/crawling/docs/google-extended",
	},
	googleFranceLaunch: {
		title: "Lancement des Aperçus IA et du Mode IA dans la Recherche Google en France",
		publisher: "Google France (blog officiel)",
		date: "2026-07-22",
		url: "https://blog.google/intl/fr-fr/nouveautes-produits/explorez-obtenez-des-r%C3%A9ponses/recherche-ia-apercus-mode/",
	},
	jdnFrance: {
		title: "Google va déployer AI Mode et AI Overviews en France durant l’été 2026",
		publisher: "Journal du Net",
		date: "2026-06-30",
		url: "https://www.journaldunet.com/business/1552077-google-va-deployer-ses-fonctionnalites-d-intelligence-artificielle-ai-mode-et-ai-overviews-sur-son-moteur-de-recherche-en-france-durant-l-ete-2026/",
	},
	alphabetQ2: {
		title: "Q2 2026 earnings call: Remarks from our CEO",
		publisher: "Google (blog officiel)",
		date: "2026-07-22",
		url: "https://blog.google/company-news/inside-google/message-ceo/alphabet-earnings-q2-2026/",
	},
	aiModeExpansion: {
		title: "AI Mode is now available in more languages and locations around the world",
		publisher: "Google (blog officiel)",
		date: "2025-10-07",
		url: "https://blog.google/products/search/ai-mode-expands-languages-locations/",
	},
	aiModeAfrica: {
		title: "Google Search: Introducing AI Mode in Africa",
		publisher: "Google Africa (blog officiel)",
		date: "2025-08-21",
		url: "https://blog.google/intl/en-africa/products/explore-get-answers/google-search-introducing-ai-mode-in-africa/",
	},
	ahrefsAioCtr: {
		title: "Update: AI Overviews Reduce Clicks by 58%",
		publisher: "Ahrefs",
		date: "2026-02-04",
		url: "https://ahrefs.com/blog/ai-overviews-reduce-clicks-update/",
	},
	pew: {
		title: "Google users are less likely to click on links when an AI summary appears in the results",
		publisher: "Pew Research Center",
		date: "2025-07-22",
		url: "https://www.pewresearch.org/short-reads/2025/07/22/google-users-are-less-likely-to-click-on-links-when-an-ai-summary-appears-in-the-results/",
	},
	openaiBots: {
		title: "Overview of OpenAI Crawlers",
		publisher: "OpenAI",
		url: "https://developers.openai.com/api/docs/bots",
	},
	openaiSearch: {
		title: "ChatGPT search",
		publisher: "OpenAI Help Center",
		url: "https://help.openai.com/en/articles/9237897-chatgpt-search",
	},
	anthropicBots: {
		title: "Does Anthropic crawl data from the web, and how can site owners block the crawler?",
		publisher: "Anthropic",
		url: "https://support.claude.com/en/articles/8896518",
	},
	perplexityBots: {
		title: "Perplexity Crawlers",
		publisher: "Perplexity",
		url: "https://docs.perplexity.ai/docs/resources/perplexity-crawlers",
	},
	cloudflareCrawl: {
		title: "The crawl-to-click gap: Cloudflare data on AI bots, training, and referrals",
		publisher: "Cloudflare",
		date: "2025-08-29",
		url: "https://blog.cloudflare.com/crawlers-click-ai-bots-training/",
	},
	ahrefsLlmsTxt: {
		title: "We Analyzed 137K Sites: 97% of llms.txt Files Never Get Read",
		publisher: "Ahrefs",
		date: "2026-06-15",
		url: "https://ahrefs.com/blog/llmstxt-study/",
	},
	seRankingLlmsTxt: {
		title: "Does LLMs.txt impact your AI visibility and citations? No, according to research",
		publisher: "SE Ranking",
		date: "2026-10-15",
		url: "https://seranking.com/blog/llms-txt/",
	},
	sejLlmsTxt: {
		title: "llms.txt Shows No Clear Effect On AI Citations, Based On 300k Domains",
		publisher: "Search Engine Journal",
		date: "2025-11-20",
		url: "https://www.searchenginejournal.com/llms-txt-shows-no-clear-effect-on-ai-citations-based-on-300k-domains/561542/",
	},
	llmsTxtSpec: {
		title: "The /llms.txt file",
		publisher: "llmstxt.org (Jeremy Howard)",
		date: "2024-09-03",
		url: "https://llmstxt.org/",
	},
	princetonGeo: {
		title: "GEO: Generative Engine Optimization (KDD 2024)",
		publisher: "Aggarwal et al., arXiv",
		url: "https://arxiv.org/abs/2311.09735",
	},
	ahrefsBrand: {
		title: "An Analysis of AI Overview Brand Visibility Factors (75K Brands Studied)",
		publisher: "Ahrefs",
		date: "2025-05-26",
		url: "https://ahrefs.com/blog/ai-overview-brand-correlation/",
	},
	ahrefsSchema: {
		title: "We Tracked 1,885 Pages Adding Schema. AI Citations Barely Moved.",
		publisher: "Ahrefs",
		date: "2026-05-11",
		url: "https://ahrefs.com/blog/schema-ai-citations/",
	},
	semrushTech: {
		title: "How Do Technical SEO Factors Impact AI Search? [Study]",
		publisher: "Semrush",
		date: "2026-01-05",
		url: "https://www.semrush.com/blog/technical-seo-impact-on-ai-search-study/",
	},
	semrushValue: {
		title: "We Studied the Impact of AI Search on SEO Traffic. Here’s What We Learned.",
		publisher: "Semrush",
		date: "2025-07-21",
		url: "https://www.semrush.com/blog/ai-search-seo-traffic-study/",
	},
	sparktoro: {
		title: "AI Recommendations Change With Nearly Every Query: SparkToro",
		publisher: "Search Engine Journal",
		date: "2026-01-30",
		url: "https://www.searchenginejournal.com/ai-recommendations-change-with-nearly-every-query-sparktoro/566242/",
	},
	bingAiPerformance: {
		title: "Introducing AI Performance in Bing Webmaster Tools Public Preview",
		publisher: "Microsoft Bing",
		date: "2026-02-10",
		url: "https://blogs.bing.com/webmaster/February-2026/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview",
	},
	bingAiInsights: {
		title: "New AI Visibility Insights in Bing Webmaster Tools: Intents, Topics, Citation Share, Compare",
		publisher: "Microsoft Bing",
		date: "2026-06-16",
		url: "https://blogs.bing.com/search/June-2026/New-AI-Visibility-Insights-in-Bing-Webmaster-Tools-Intents-Topics-Citation-Share-Compare",
	},
	chatgptUtm: {
		title: "OpenAI Drops UTM Parameters From ChatGPT Results (GPT-6)",
		publisher: "Search Engine Roundtable",
		date: "2026-10-14",
		url: "https://www.seroundtable.com/utm-parameters-missing-chatgpt-42299.html",
	},
	googleStructuredIntro: {
		title: "Introduction to structured data markup in Google Search",
		publisher: "Google Search Central",
		url: "https://developers.google.com/search/docs/appearance/structured-data/intro-structured-data",
	},
	gaChannelGroups: {
		title: "Custom channel groups",
		publisher: "Google Analytics Help",
		url: "https://support.google.com/analytics/answer/13051316",
	},
	chatgpt900m: {
		title: "ChatGPT reaches 900M weekly active users",
		publisher: "TechCrunch",
		date: "2026-02-27",
		url: "https://techcrunch.com/2026/02/27/chatgpt-reaches-900m-weekly-active-users/",
	},
} as const satisfies Record<string, Source>;

const meta = (
	key: string,
	en: string,
	rest: Omit<ArticleMeta, "key" | "slug" | "published" | "updated">,
): ArticleMeta => ({ key, slug: { fr: key, en }, published: PUBLISHED, updated: PUBLISHED, ...rest });

export const ARTICLE_META: readonly ArticleMeta[] = [
	meta("apparaitre-dans-chatgpt", "get-your-brand-mentioned-in-chatgpt", {
		theme: "strategy",
		pillar: true,
		keyword: { fr: "apparaître dans ChatGPT", en: "get mentioned in ChatGPT" },
		intent: SearchIntent.informational,
		sources: [SRC.chatgpt900m, SRC.openaiSearch, SRC.openaiBots, SRC.ahrefsBrand, SRC.princetonGeo, SRC.sparktoro],
		related: ["mentions-de-marque-ia", "robots-ia-robots-txt", "mesurer-visibilite-ia"],
	}),
	meta("optimiser-apercus-ia-google", "optimize-for-google-ai-overviews", {
		theme: "strategy",
		pillar: true,
		keyword: { fr: "optimiser pour les Aperçus IA de Google", en: "optimize for Google AI Overviews" },
		intent: SearchIntent.informational,
		sources: [
			SRC.googleAiFeatures,
			SRC.googleAiGuide,
			SRC.googleFranceLaunch,
			SRC.jdnFrance,
			SRC.alphabetQ2,
			SRC.ahrefsAioCtr,
			SRC.pew,
			SRC.aiModeExpansion,
			SRC.googleExtended,
			SRC.ahrefsSchema,
		],
		related: ["geo-ou-seo", "donnees-structurees-ia", "trafic-ia-analytics"],
	}),
	meta("mesurer-visibilite-ia", "measure-ai-visibility", {
		theme: "measurement",
		pillar: true,
		keyword: { fr: "mesurer sa visibilité dans les IA", en: "measure AI visibility" },
		intent: SearchIntent.informational,
		sources: [SRC.sparktoro, SRC.bingAiPerformance, SRC.bingAiInsights, SRC.googleAiGuide],
		related: ["trafic-ia-analytics", "choisir-outil-geo", "apparaitre-dans-chatgpt"],
	}),
	meta("geo-ou-seo", "geo-vs-seo", {
		theme: "strategy",
		pillar: false,
		keyword: { fr: "GEO SEO différence", en: "GEO vs SEO" },
		intent: SearchIntent.informational,
		sources: [SRC.googleAiGuide, SRC.princetonGeo, SRC.ahrefsBrand, SRC.ahrefsAioCtr, SRC.semrushValue],
		related: ["apparaitre-dans-chatgpt", "optimiser-apercus-ia-google", "rediger-pour-les-ia"],
	}),
	meta("llms-txt-utile", "is-llms-txt-worth-it", {
		theme: "technical",
		pillar: false,
		keyword: { fr: "llms.txt utile", en: "does llms.txt work" },
		intent: SearchIntent.informational,
		sources: [SRC.llmsTxtSpec, SRC.ahrefsLlmsTxt, SRC.seRankingLlmsTxt, SRC.sejLlmsTxt, SRC.googleAiGuide],
		related: ["robots-ia-robots-txt", "donnees-structurees-ia", "geo-ou-seo"],
	}),
	meta("robots-ia-robots-txt", "ai-crawlers-robots-txt", {
		theme: "technical",
		pillar: false,
		keyword: { fr: "robots.txt robots IA (GPTBot, ClaudeBot)", en: "robots.txt for AI crawlers" },
		intent: SearchIntent.informational,
		sources: [SRC.openaiBots, SRC.anthropicBots, SRC.perplexityBots, SRC.googleExtended, SRC.cloudflareCrawl],
		related: ["llms-txt-utile", "trafic-ia-analytics", "apparaitre-dans-chatgpt"],
	}),
	meta("donnees-structurees-ia", "structured-data-ai-search", {
		theme: "technical",
		pillar: false,
		keyword: { fr: "données structurées IA", en: "schema markup for AI search" },
		intent: SearchIntent.informational,
		sources: [SRC.ahrefsSchema, SRC.semrushTech, SRC.googleAiGuide, SRC.googleAiFeatures, SRC.googleStructuredIntro],
		related: ["llms-txt-utile", "optimiser-apercus-ia-google", "rediger-pour-les-ia"],
	}),
	meta("mentions-de-marque-ia", "brand-mentions-ai-visibility", {
		theme: "content",
		pillar: false,
		keyword: { fr: "visibilité de marque dans ChatGPT", en: "brand visibility in ChatGPT" },
		intent: SearchIntent.informational,
		sources: [SRC.ahrefsBrand, SRC.pew, SRC.googleAiGuide, SRC.princetonGeo],
		related: ["apparaitre-dans-chatgpt", "referencement-ia-afrique", "rediger-pour-les-ia"],
	}),
	meta("rediger-pour-les-ia", "write-content-ai-cites", {
		theme: "content",
		pillar: false,
		keyword: { fr: "rédiger un contenu cité par les IA", en: "write content AI will cite" },
		intent: SearchIntent.informational,
		sources: [SRC.princetonGeo, SRC.googleAiGuide, SRC.semrushTech],
		related: ["mentions-de-marque-ia", "donnees-structurees-ia", "optimiser-apercus-ia-google"],
	}),
	meta("trafic-ia-analytics", "track-ai-referral-traffic", {
		theme: "measurement",
		pillar: false,
		keyword: { fr: "trafic ChatGPT Google Analytics", en: "track AI referral traffic" },
		intent: SearchIntent.informational,
		sources: [
			SRC.chatgptUtm,
			SRC.semrushValue,
			SRC.cloudflareCrawl,
			SRC.googleAiFeatures,
			SRC.bingAiPerformance,
			SRC.gaChannelGroups,
		],
		related: ["mesurer-visibilite-ia", "robots-ia-robots-txt", "choisir-outil-geo"],
	}),
	meta("choisir-outil-geo", "choose-a-geo-tool", {
		theme: "measurement",
		pillar: false,
		keyword: { fr: "outil GEO", en: "AI visibility tool" },
		intent: SearchIntent.commercial,
		sources: [SRC.sparktoro, SRC.bingAiPerformance, SRC.googleAiGuide],
		related: ["mesurer-visibilite-ia", "trafic-ia-analytics", "geo-ou-seo"],
	}),
	meta("referencement-ia-afrique", "ai-search-francophone-africa", {
		theme: "strategy",
		pillar: false,
		keyword: { fr: "référencement IA Afrique francophone", en: "AI search visibility in francophone Africa" },
		intent: SearchIntent.informational,
		sources: [SRC.aiModeAfrica, SRC.aiModeExpansion, SRC.googleAiGuide, SRC.openaiSearch, SRC.ahrefsBrand],
		related: ["mentions-de-marque-ia", "apparaitre-dans-chatgpt", "mesurer-visibilite-ia"],
	}),
];

const FILES = import.meta.glob<string>("./articles/*.md", { query: "?raw", import: "default", eager: true });

function bodyOf(key: string, locale: Locale): Article["body"][Locale] {
	const source = FILES[`./articles/${key}.${locale}.md`];
	if (source === undefined) throw new Error(`Missing article file ${key}.${locale}.md`);
	const parsed = parseArticle(fillEngineTokens(source, locale));
	return {
		...parsed,
		title: parsed.meta.title ?? "",
		metaTitle: parsed.meta.metaTitle ?? "",
		description: parsed.meta.description ?? "",
	};
}

export const ARTICLES: readonly Article[] = ARTICLE_META.map((item) => ({
	...item,
	body: { fr: bodyOf(item.key, "fr"), en: bodyOf(item.key, "en") },
}));

export function readingMinutes(article: Article, locale: Locale): number {
	return Math.max(1, Math.round(article.body[locale].words / WORDS_PER_MINUTE));
}

export function findArticle(slug: string, locale: Locale): Article | undefined {
	return ARTICLES.find((article) => article.slug[locale] === slug);
}

export function articleByKey(key: string): Article | undefined {
	return ARTICLES.find((article) => article.key === key);
}

/** The newest update across the section, for the sitemap and the feed. */
export const RESOURCES_UPDATED =
	ARTICLE_META.map((item) => item.updated)
		.sort()
		.at(-1) ?? PUBLISHED;
