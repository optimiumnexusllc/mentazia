/** The AI crawlers Mentazia knows. Browser-safe: no network or Node code, so log analysis can run client-side. */

export type CrawlerRole = "answers" | "training";

export interface CrawlerSpec {
	id: string;
	userAgent: string;
	owner: string;
	product: string;
	role: CrawlerRole;
}

/** Crawlers that fetch pages to answer a question right now matter most; training crawlers shape future models. */
export const AI_CRAWLERS: CrawlerSpec[] = [
	{ id: "oai-searchbot", userAgent: "OAI-SearchBot", owner: "OpenAI", product: "ChatGPT Search", role: "answers" },
	{ id: "chatgpt-user", userAgent: "ChatGPT-User", owner: "OpenAI", product: "ChatGPT", role: "answers" },
	{ id: "gptbot", userAgent: "GPTBot", owner: "OpenAI", product: "GPT", role: "training" },
	{ id: "claude-searchbot", userAgent: "Claude-SearchBot", owner: "Anthropic", product: "Claude", role: "answers" },
	{ id: "claude-user", userAgent: "Claude-User", owner: "Anthropic", product: "Claude", role: "answers" },
	{ id: "claudebot", userAgent: "ClaudeBot", owner: "Anthropic", product: "Claude", role: "training" },
	{ id: "perplexitybot", userAgent: "PerplexityBot", owner: "Perplexity", product: "Perplexity", role: "answers" },
	{ id: "perplexity-user", userAgent: "Perplexity-User", owner: "Perplexity", product: "Perplexity", role: "answers" },
	{
		id: "googlebot",
		userAgent: "Googlebot",
		owner: "Google",
		product: "Google AI Overviews & AI Mode",
		role: "answers",
	},
	{ id: "google-extended", userAgent: "Google-Extended", owner: "Google", product: "Gemini", role: "training" },
	{ id: "bingbot", userAgent: "Bingbot", owner: "Microsoft", product: "Copilot & Bing", role: "answers" },
	{
		id: "applebot-extended",
		userAgent: "Applebot-Extended",
		owner: "Apple",
		product: "Apple Intelligence",
		role: "training",
	},
	{ id: "meta-externalagent", userAgent: "meta-externalagent", owner: "Meta", product: "Meta AI", role: "training" },
	{ id: "ccbot", userAgent: "CCBot", owner: "Common Crawl", product: "Common Crawl", role: "training" },
];
