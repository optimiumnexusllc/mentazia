/** The published guidance the recommendations rest on, cited in the app, the kit and the docs. */

export const KIT_SOURCES = {
	princeton: {
		title: "Aggarwal et al., « GEO: Generative Engine Optimization » (Princeton, KDD 2024)",
		url: "https://arxiv.org/abs/2311.09735",
	},
	"google-ai-features": {
		title: "Google Search Central — AI features and your website",
		url: "https://developers.google.com/search/docs/appearance/ai-features",
	},
	"google-helpful-content": {
		title: "Google Search Central — Creating helpful, reliable, people-first content",
		url: "https://developers.google.com/search/docs/fundamentals/creating-helpful-content",
	},
	"google-structured-data": {
		title: "Google Search Central — Introduction to structured data",
		url: "https://developers.google.com/search/docs/appearance/structured-data/intro-structured-data",
	},
	"google-organization": {
		title: "Google Search Central — Organization structured data",
		url: "https://developers.google.com/search/docs/appearance/structured-data/organization",
	},
	"google-local-business": {
		title: "Google Search Central — Local business structured data",
		url: "https://developers.google.com/search/docs/appearance/structured-data/local-business",
	},
	"google-product": {
		title: "Google Search Central — Product structured data",
		url: "https://developers.google.com/search/docs/appearance/structured-data/product",
	},
	"google-article": {
		title: "Google Search Central — Article structured data",
		url: "https://developers.google.com/search/docs/appearance/structured-data/article",
	},
	"google-breadcrumb": {
		title: "Google Search Central — Breadcrumb structured data",
		url: "https://developers.google.com/search/docs/appearance/structured-data/breadcrumb",
	},
	"google-faq-howto-changes": {
		title: "Google Search Central Blog — Changes to HowTo and FAQ rich results (2023)",
		url: "https://developers.google.com/search/blog/2023/08/howto-faq-changes",
	},
	"google-javascript": {
		title: "Google Search Central — JavaScript SEO basics",
		url: "https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics",
	},
	"google-sitemaps": {
		title: "Google Search Central — Build and submit a sitemap",
		url: "https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap",
	},
	"google-title-snippets": {
		title: "Google Search Central — Title links and snippets",
		url: "https://developers.google.com/search/docs/appearance/title-link",
	},
	"google-business-profile": {
		title: "Google Business Profile — Guidelines for representing your business",
		url: "https://support.google.com/business/answer/3038177",
	},
	"google-reviews-policy": {
		title: "Google Maps — Prohibited and restricted content (fake engagement, incentives)",
		url: "https://support.google.com/contributionpolicy/answer/7400114",
	},
	"google-merchant": {
		title: "Google Merchant Center — Product data specification",
		url: "https://support.google.com/merchants/answer/7052112",
	},
	"openai-bots": {
		title: "OpenAI — Overview of OpenAI crawlers (OAI-SearchBot, GPTBot, ChatGPT-User)",
		url: "https://platform.openai.com/docs/bots",
	},
	"openai-publishers": {
		title: "OpenAI — Publishers and developers FAQ",
		url: "https://help.openai.com/en/articles/12627856-publishers-and-developers-faq",
	},
	"openai-product-feed": {
		title: "OpenAI — Product feed specification (ChatGPT shopping)",
		url: "https://developers.openai.com/commerce/specs/feed",
	},
	"bing-guidelines": {
		title: "Bing Webmaster Guidelines",
		url: "https://www.bing.com/webmasters/help/webmaster-guidelines-30fba23a",
	},
	indexnow: { title: "IndexNow protocol", url: "https://www.indexnow.org/documentation" },
	"perplexity-bots": { title: "Perplexity — Perplexity crawlers", url: "https://docs.perplexity.ai/guides/bots" },
	"anthropic-bots": {
		title: "Anthropic — Does Anthropic crawl data from the web, and how can site owners block the crawler?",
		url: "https://support.anthropic.com/en/articles/8896518",
	},
	"schema-org": { title: "schema.org — Full schema hierarchy", url: "https://schema.org/docs/full.html" },
	llmstxt: { title: "llms.txt proposal", url: "https://llmstxt.org/" },
	wikidata: { title: "Wikidata — Notability", url: "https://www.wikidata.org/wiki/Wikidata:Notability" },
	quickstatements: {
		title: "Wikidata — Help:QuickStatements",
		url: "https://www.wikidata.org/wiki/Help:QuickStatements",
	},
	"wikipedia-coi": {
		title: "Wikipedia — Conflict of interest guideline",
		url: "https://en.wikipedia.org/wiki/Wikipedia:Conflict_of_interest",
	},
	"bing-places": { title: "Bing Places for Business", url: "https://www.bingplaces.com/" },
	"apple-business-connect": { title: "Apple Business Connect", url: "https://businessconnect.apple.com/" },
	"open-graph": { title: "The Open Graph protocol", url: "https://ogp.me/" },
	mentazia: { title: "Mentazia — données de la marque (réponses IA suivies)", url: "" },
} as const;

export type KitSourceId = keyof typeof KIT_SOURCES;
