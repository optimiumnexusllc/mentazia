/**
 * Every AI crawler and agent Mentazia recognizes, in one place: how it names itself, what it reads for, and how its
 * owner lets a site check that a request really comes from it. Browser-safe data: no network or Node code.
 *
 * Each entry cites the owner's own page in `source`. `documented: false` marks the few that have no such page (the
 * user agent is known from observed traffic only), so the UI can say so and the verification never trusts them.
 */

/**
 * - live: fetches a page because someone asked the assistant something right now;
 * - index: builds the index an AI search or answer engine reads from;
 * - training: gathers content for training models;
 * - agent: a browser driven by an AI that acts for a person (clicks, fills forms, buys).
 */
export type CrawlerKind = "live" | "index" | "training" | "agent";

export interface CatalogEntry {
	id: string;
	/** As written in user agents and robots.txt. */
	name: string;
	/** Lower-case substrings of the User-Agent header; empty for agents that are only known by their signature. */
	tokens: string[];
	owner: string;
	product: string;
	kind: CrawlerKind;
	/** robots.txt tokens that control this crawler; empty when the owner says it does not follow robots.txt. */
	robotsTokens: string[];
	/** Official IP range lists, `{ prefixes: [{ ipv4Prefix | ipv6Prefix }] }` or close to it. */
	ipRanges?: string[];
	/** Host name suffixes a reverse DNS lookup must end with, confirmed by a forward lookup. */
	reverseDns?: string[];
	/** The `Signature-Agent` the owner's signed requests carry (Web Bot Auth, RFC 9421). */
	signatureAgent?: string;
	source: string;
	documented: boolean;
}

const OPENAI_BOTS = "https://developers.openai.com/api/docs/bots";
const ANTHROPIC_BOTS = "https://support.claude.com/en/articles/8896518";
const ANTHROPIC_RANGES = "https://claude.com/crawling/bots.json";
const PERPLEXITY_BOTS = "https://docs.perplexity.ai/guides/bots";
const GOOGLE_CRAWLERS = "https://developers.google.com/search/docs/crawling-indexing/google-common-crawlers";
const GOOGLE_FETCHERS = "https://developers.google.com/search/docs/crawling-indexing/google-user-triggered-fetchers";
const GOOGLE_RANGES = "https://developers.google.com/static/crawling/ipranges";
const META_CRAWLERS = "https://developers.facebook.com/docs/sharing/webmasters/web-crawlers/";
const AMAZON_BOTS = "https://developer.amazon.com/amazonbot";
const MISTRAL_BOTS = "https://docs.mistral.ai/robots";

export const AI_CATALOG: readonly CatalogEntry[] = [
	// OpenAI
	{
		id: "gptbot",
		name: "GPTBot",
		tokens: ["gptbot"],
		owner: "OpenAI",
		product: "GPT",
		kind: "training",
		robotsTokens: ["GPTBot"],
		ipRanges: ["https://openai.com/gptbot.json"],
		source: OPENAI_BOTS,
		documented: true,
	},
	{
		id: "oai-searchbot",
		name: "OAI-SearchBot",
		tokens: ["oai-searchbot"],
		owner: "OpenAI",
		product: "ChatGPT Search",
		kind: "index",
		robotsTokens: ["OAI-SearchBot"],
		ipRanges: ["https://openai.com/searchbot.json"],
		source: OPENAI_BOTS,
		documented: true,
	},
	{
		id: "chatgpt-user",
		name: "ChatGPT-User",
		tokens: ["chatgpt-user"],
		owner: "OpenAI",
		product: "ChatGPT",
		kind: "live",
		robotsTokens: [],
		ipRanges: ["https://openai.com/chatgpt-user.json"],
		source: OPENAI_BOTS,
		documented: true,
	},
	{
		// ChatGPT agent (formerly Operator) browses with an ordinary Chrome user agent; only its signature names it.
		id: "chatgpt-agent",
		name: "ChatGPT Agent",
		tokens: [],
		owner: "OpenAI",
		product: "ChatGPT Agent",
		kind: "agent",
		robotsTokens: [],
		signatureAgent: "https://chatgpt.com",
		source: "https://developers.openai.com/commerce/agent-access",
		documented: true,
	},
	// Anthropic: one list covers the three crawlers.
	{
		id: "claudebot",
		name: "ClaudeBot",
		tokens: ["claudebot"],
		owner: "Anthropic",
		product: "Claude",
		kind: "training",
		robotsTokens: ["ClaudeBot"],
		ipRanges: [ANTHROPIC_RANGES],
		source: ANTHROPIC_BOTS,
		documented: true,
	},
	{
		id: "claude-searchbot",
		name: "Claude-SearchBot",
		tokens: ["claude-searchbot"],
		owner: "Anthropic",
		product: "Claude",
		kind: "index",
		robotsTokens: ["Claude-SearchBot"],
		ipRanges: [ANTHROPIC_RANGES],
		source: ANTHROPIC_BOTS,
		documented: true,
	},
	{
		id: "claude-user",
		name: "Claude-User",
		tokens: ["claude-user"],
		owner: "Anthropic",
		product: "Claude",
		kind: "live",
		robotsTokens: ["Claude-User"],
		ipRanges: [ANTHROPIC_RANGES],
		source: ANTHROPIC_BOTS,
		documented: true,
	},
	{
		id: "claude-agent",
		name: "Claude-Agent",
		tokens: ["claude-agent"],
		owner: "Anthropic",
		product: "Claude (browser)",
		kind: "agent",
		robotsTokens: [],
		ipRanges: ["https://claude.com/.well-known/sail"],
		source: "https://support.claude.com/en/articles/18234133",
		documented: true,
	},
	// Perplexity
	{
		id: "perplexitybot",
		name: "PerplexityBot",
		tokens: ["perplexitybot"],
		owner: "Perplexity",
		product: "Perplexity",
		kind: "index",
		robotsTokens: ["PerplexityBot"],
		ipRanges: ["https://www.perplexity.ai/perplexitybot.json"],
		source: PERPLEXITY_BOTS,
		documented: true,
	},
	{
		id: "perplexity-user",
		name: "Perplexity-User",
		tokens: ["perplexity-user"],
		owner: "Perplexity",
		product: "Perplexity",
		kind: "live",
		robotsTokens: [],
		ipRanges: ["https://www.perplexity.ai/perplexity-user.json"],
		source: PERPLEXITY_BOTS,
		documented: true,
	},
	// Google
	{
		id: "googlebot",
		name: "Googlebot",
		tokens: ["googlebot"],
		owner: "Google",
		product: "Google AI Overviews & AI Mode",
		kind: "index",
		robotsTokens: ["Googlebot"],
		ipRanges: [`${GOOGLE_RANGES}/common-crawlers.json`],
		reverseDns: ["googlebot.com"],
		source: GOOGLE_CRAWLERS,
		documented: true,
	},
	{
		id: "google-cloudvertexbot",
		name: "Google-CloudVertexBot",
		tokens: ["google-cloudvertexbot"],
		owner: "Google",
		product: "Vertex AI Agents",
		kind: "index",
		robotsTokens: ["Google-CloudVertexBot"],
		ipRanges: [`${GOOGLE_RANGES}/common-crawlers.json`],
		reverseDns: ["googlebot.com"],
		source: GOOGLE_CRAWLERS,
		documented: true,
	},
	{
		id: "google-geminibook",
		name: "Google-GeminiNotebook",
		tokens: ["google-gemininotebook", "google-notebooklm"],
		owner: "Google",
		product: "Gemini Notebook (NotebookLM)",
		kind: "live",
		robotsTokens: [],
		ipRanges: [`${GOOGLE_RANGES}/user-triggered-fetchers.json`, `${GOOGLE_RANGES}/user-triggered-fetchers-google.json`],
		reverseDns: ["googleusercontent.com", "google.com"],
		source: GOOGLE_FETCHERS,
		documented: true,
	},
	{
		id: "google-agent",
		name: "Google-Agent",
		tokens: ["google-agent"],
		owner: "Google",
		product: "Gemini agents",
		kind: "agent",
		robotsTokens: [],
		ipRanges: [`${GOOGLE_RANGES}/user-triggered-agents.json`],
		signatureAgent: "https://agent.bot.goog",
		source: "https://developers.google.com/crawling/docs/crawlers-fetchers/allow-google-agent",
		documented: true,
	},
	// Microsoft
	{
		id: "bingbot",
		name: "Bingbot",
		tokens: ["bingbot"],
		owner: "Microsoft",
		product: "Copilot & Bing",
		kind: "index",
		robotsTokens: ["Bingbot"],
		ipRanges: ["https://www.bing.com/toolbox/bingbot.json"],
		reverseDns: ["search.msn.com"],
		source: "https://blogs.bing.com/webmaster/2012/08/31/how-to-verify-that-bingbot-is-bingbot",
		documented: true,
	},
	// Apple: Applebot-Extended is a robots.txt token, never a visitor.
	{
		id: "applebot",
		name: "Applebot",
		tokens: ["applebot"],
		owner: "Apple",
		product: "Siri, Spotlight & Apple Intelligence",
		kind: "index",
		robotsTokens: ["Applebot"],
		ipRanges: ["https://search.developer.apple.com/applebot.json"],
		reverseDns: ["applebot.apple.com"],
		source: "https://support.apple.com/en-us/119829",
		documented: true,
	},
	// Meta checks by AS32934 only, which a site can't do from a published list.
	{
		id: "meta-externalagent",
		name: "Meta-ExternalAgent",
		tokens: ["meta-externalagent"],
		owner: "Meta",
		product: "Meta AI",
		kind: "training",
		robotsTokens: ["meta-externalagent"],
		source: META_CRAWLERS,
		documented: true,
	},
	{
		id: "meta-webindexer",
		name: "Meta-WebIndexer",
		tokens: ["meta-webindexer"],
		owner: "Meta",
		product: "Meta AI Search",
		kind: "index",
		robotsTokens: ["meta-webindexer"],
		source: META_CRAWLERS,
		documented: true,
	},
	{
		id: "meta-externalfetcher",
		name: "Meta-ExternalFetcher",
		tokens: ["meta-externalfetcher"],
		owner: "Meta",
		product: "Meta AI",
		kind: "live",
		robotsTokens: [],
		source: META_CRAWLERS,
		documented: true,
	},
	{
		// No longer on Meta's crawler page; still seen in logs.
		id: "facebookbot",
		name: "FacebookBot",
		tokens: ["facebookbot"],
		owner: "Meta",
		product: "Meta AI",
		kind: "training",
		robotsTokens: ["FacebookBot"],
		source: META_CRAWLERS,
		documented: false,
	},
	// Amazon publishes its lists as JSON inside an HTML page.
	{
		id: "amazonbot",
		name: "Amazonbot",
		tokens: ["amazonbot"],
		owner: "Amazon",
		product: "Alexa & Amazon AI",
		kind: "training",
		robotsTokens: ["Amazonbot"],
		ipRanges: ["https://developer.amazon.com/amazonbot/ip-addresses/"],
		source: AMAZON_BOTS,
		documented: true,
	},
	{
		id: "amzn-searchbot",
		name: "Amzn-SearchBot",
		tokens: ["amzn-searchbot"],
		owner: "Amazon",
		product: "Alexa & Rufus",
		kind: "index",
		robotsTokens: ["Amzn-SearchBot"],
		ipRanges: ["https://developer.amazon.com/amazonbot/searchbot-ip-addresses/"],
		source: AMAZON_BOTS,
		documented: true,
	},
	{
		id: "amzn-user",
		name: "Amzn-User",
		tokens: ["amzn-user"],
		owner: "Amazon",
		product: "Alexa",
		kind: "live",
		robotsTokens: [],
		ipRanges: ["https://developer.amazon.com/amazonbot/live-ip-addresses/"],
		source: AMAZON_BOTS,
		documented: true,
	},
	{
		id: "novaact",
		name: "NovaAct",
		tokens: ["novaact"],
		owner: "Amazon",
		product: "Nova Act",
		kind: "agent",
		robotsTokens: [],
		source: "https://docs.aws.amazon.com/nova-act/latest/userguide/what-is-nova-act.html",
		documented: false,
	},
	// ByteDance publishes nothing about its crawler.
	{
		id: "bytespider",
		name: "Bytespider",
		tokens: ["bytespider"],
		owner: "ByteDance",
		product: "Doubao",
		kind: "training",
		robotsTokens: ["Bytespider"],
		source: "https://knownagents.com/agents/bytespider",
		documented: false,
	},
	// Mistral
	{
		id: "mistralai-user",
		name: "MistralAI-User",
		tokens: ["mistralai-user"],
		owner: "Mistral AI",
		product: "Le Chat",
		kind: "live",
		robotsTokens: [],
		ipRanges: ["https://mistral.ai/mistralai-user-ips.json"],
		source: MISTRAL_BOTS,
		documented: true,
	},
	{
		id: "mistralai-index",
		name: "MistralAI-Index",
		tokens: ["mistralai-index"],
		owner: "Mistral AI",
		product: "Le Chat",
		kind: "index",
		robotsTokens: ["MistralAI-Index"],
		ipRanges: ["https://mistral.ai/mistralai-index-ips.json"],
		source: MISTRAL_BOTS,
		documented: true,
	},
	{
		id: "mistralai-training",
		name: "MistralAI-Training",
		tokens: ["mistralai-training"],
		owner: "Mistral AI",
		product: "Mistral",
		kind: "training",
		robotsTokens: ["MistralAI-Training"],
		source: MISTRAL_BOTS,
		documented: true,
	},
	// Cohere publishes no crawler page.
	{
		id: "cohere-ai",
		name: "cohere-ai",
		tokens: ["cohere-ai"],
		owner: "Cohere",
		product: "Cohere",
		kind: "live",
		robotsTokens: ["cohere-ai"],
		source: "https://knownagents.com/agents/cohere-ai",
		documented: false,
	},
	{
		id: "cohere-training-data-crawler",
		name: "cohere-training-data-crawler",
		tokens: ["cohere-training-data-crawler"],
		owner: "Cohere",
		product: "Cohere",
		kind: "training",
		robotsTokens: ["cohere-training-data-crawler"],
		source: "https://knownagents.com/agents/cohere-training-data-crawler",
		documented: false,
	},
	{
		id: "youbot",
		name: "YouBot",
		tokens: ["youbot"],
		owner: "You.com",
		product: "You.com",
		kind: "index",
		robotsTokens: ["YouBot"],
		source: "https://knownagents.com/agents/youbot",
		documented: false,
	},
	{
		id: "duckassistbot",
		name: "DuckAssistBot",
		tokens: ["duckassistbot"],
		owner: "DuckDuckGo",
		product: "DuckAssist",
		kind: "live",
		robotsTokens: ["DuckAssistBot"],
		ipRanges: ["https://duckduckgo.com/duckassistbot.json"],
		source: "https://duckduckgo.com/duckduckgo-help-pages/results/duckassistbot",
		documented: true,
	},
	{
		id: "ccbot",
		name: "CCBot",
		tokens: ["ccbot"],
		owner: "Common Crawl",
		product: "Common Crawl",
		kind: "training",
		robotsTokens: ["CCBot"],
		ipRanges: ["https://index.commoncrawl.org/ccbot.json"],
		reverseDns: ["crawl.commoncrawl.org"],
		source: "https://commoncrawl.org/ccbot",
		documented: true,
	},
	{
		id: "diffbot",
		name: "Diffbot",
		tokens: ["diffbot"],
		owner: "Diffbot",
		product: "Diffbot Knowledge Graph",
		kind: "training",
		robotsTokens: ["Diffbot"],
		source: "https://knownagents.com/agents/diffbot",
		documented: false,
	},
	{
		id: "timpibot",
		name: "Timpibot",
		tokens: ["timpibot"],
		owner: "Timpi",
		product: "Timpi",
		kind: "training",
		robotsTokens: ["Timpibot"],
		source: "https://knownagents.com/agents/timpibot",
		documented: false,
	},
	{
		id: "ai2bot",
		name: "AI2Bot",
		tokens: ["ai2bot"],
		owner: "Allen Institute for AI",
		product: "OLMo",
		kind: "training",
		robotsTokens: ["AI2Bot"],
		source: "https://allenai.org/crawler",
		documented: true,
	},
	{
		id: "omgilibot",
		name: "omgilibot",
		tokens: ["omgilibot", "omgili/"],
		owner: "Webz.io",
		product: "Webz.io datasets",
		kind: "training",
		robotsTokens: ["omgilibot", "omgili"],
		source: "https://knownagents.com/agents/omgilibot",
		documented: false,
	},
	{
		id: "petalbot",
		name: "PetalBot",
		tokens: ["petalbot"],
		owner: "Huawei",
		product: "Petal Search & Celia",
		kind: "index",
		robotsTokens: ["PetalBot"],
		source: "https://knownagents.com/agents/petalbot",
		documented: false,
	},
	{
		// Yandex's AI answers are written from its search index; YandexAdditional only controls that use.
		id: "yandexbot",
		name: "YandexBot",
		tokens: ["yandexbot"],
		owner: "Yandex",
		product: "Yandex AI answers",
		kind: "index",
		robotsTokens: ["Yandex"],
		reverseDns: ["yandex.ru", "yandex.net", "yandex.com"],
		source: "https://yandex.com/support/search/robots/user-agent.html",
		documented: true,
	},
	{
		// No distinct ERNIE crawler is documented: Baidu's AI search reads the Baiduspider index.
		id: "baiduspider",
		name: "Baiduspider",
		tokens: ["baiduspider"],
		owner: "Baidu",
		product: "Baidu AI Search (ERNIE)",
		kind: "index",
		robotsTokens: ["Baiduspider"],
		source: "https://knownagents.com/agents/baiduspider",
		documented: false,
	},
];

/**
 * robots.txt tokens that are not visitors: they control how content already crawled by another robot may be used.
 * They will never appear in a log.
 */
export const ROBOTS_ONLY_TOKENS: ReadonlyArray<{ token: string; owner: string; controls: string; source: string }> = [
	{
		token: "Google-Extended",
		owner: "Google",
		controls: "Gemini training and grounding, from pages Googlebot already crawled",
		source: GOOGLE_CRAWLERS,
	},
	{
		token: "Applebot-Extended",
		owner: "Apple",
		controls: "Apple's foundation model training, from pages Applebot already crawled",
		source: "https://support.apple.com/en-us/119829",
	},
	{
		token: "YandexAdditional",
		owner: "Yandex",
		controls: "Yandex AI answers, from pages YandexBot already indexed",
		source: "https://yandex.com/support/webmaster/en/yandex-ai.md",
	},
	{
		token: "YandexAdditionalBot",
		owner: "Yandex",
		controls: "Yandex AI answers, from pages YandexBot already indexed",
		source: "https://yandex.com/support/webmaster/en/yandex-ai.md",
	},
];

/**
 * Assistants whose fetches can't be told apart from a person's browser: the owner documents no user agent, no IP
 * list and no signature. Shown on the page so nobody looks for them in vain.
 */
export const UNIDENTIFIABLE_AGENTS: ReadonlyArray<{ owner: string; product: string; source: string }> = [
	{ owner: "Perplexity", product: "Comet", source: PERPLEXITY_BOTS },
	{
		owner: "Microsoft",
		product: "Copilot Actions",
		source: "https://support.microsoft.com/en-gb/topic/5ed5e17e-42df-40a3-984a-20420eba86e2",
	},
	{ owner: "Brave", product: "Brave Search", source: "https://search.brave.com/help/brave-search-crawler" },
	{ owner: "DeepSeek", product: "DeepSeek", source: "https://chat.deepseek.com" },
	{ owner: "xAI", product: "Grok", source: "https://x.ai/legal" },
	{ owner: "Kagi", product: "Kagi Assistant", source: "https://help.kagi.com" },
	{ owner: "Phind", product: "Phind", source: "https://www.phind.com" },
];

const BY_ID = new Map(AI_CATALOG.map((entry) => [entry.id, entry]));

/** Longest tokens first, so "Claude-SearchBot" is never taken for a shorter name it contains. */
const MATCHERS = AI_CATALOG.flatMap((entry) => entry.tokens.map((token) => ({ token, entry }))).sort(
	(a, b) => b.token.length - a.token.length,
);

export function catalogEntry(id: string): CatalogEntry | undefined {
	return BY_ID.get(id);
}

export function entryForUserAgent(userAgent: string): CatalogEntry | null {
	if (!userAgent) return null;
	const ua = userAgent.toLowerCase();
	return MATCHERS.find((matcher) => ua.includes(matcher.token))?.entry ?? null;
}

// Slashes ending a URL: "https://chatgpt.com/" → "https://chatgpt.com"; "https://a.test/x" is unchanged.
// https://regex101.com/?flavor=javascript&regex=%5C%2F%2B%24&flags=gm&testString=https%3A%2F%2Fchatgpt.com%2F%0Ahttps%3A%2F%2Fa.test%2Fx
const TRAILING_SLASHES = /\/+$/;

function signatureAgentUrl(header: string): string {
	// The first quoted string: `g="https://agent.bot.goog"` → "https://agent.bot.goog"; `https://x.test` has none.
	// https://regex101.com/?flavor=javascript&regex=%22(%5B%5E%22%5D*)%22&flags=gm&testString=g%3D%22https%3A%2F%2Fagent.bot.goog%22%0Ahttps%3A%2F%2Fx.test
	const match = /"([^"]*)"/.exec(header);
	return (match?.[1] ?? header).trim().replace(TRAILING_SLASHES, "").toLowerCase();
}

export function entryForSignatureAgent(header: string | undefined | null): CatalogEntry | null {
	if (!header) return null;
	const url = signatureAgentUrl(header);
	return AI_CATALOG.find((entry) => entry.signatureAgent?.toLowerCase() === url) ?? null;
}

/** Every user-agent token, for collectors that must recognize AI traffic before sending it. */
export function userAgentTokens(): string[] {
	return [...new Set(MATCHERS.map((matcher) => matcher.token))].sort();
}

/** A case-insensitive regular expression source matching any known user-agent token. */
export function userAgentPattern(): string {
	return (
		userAgentTokens()
			// Escapes regex syntax and slashes: "omgili/" → "omgili\\/"; "gptbot" is unchanged.
			// https://regex101.com/?flavor=javascript&regex=%5B.*%2B%3F%5E%24%7B%7D()%7C%5B%5C%5D%5C%5C%2F-%5D&flags=g&testString=omgili%2F%0Agptbot
			.map((token) => token.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&"))
			.join("|")
	);
}

/** The `Signature-Agent` values of the agents that sign their requests. */
export function signatureAgents(): string[] {
	return AI_CATALOG.flatMap((entry) => (entry.signatureAgent ? [entry.signatureAgent] : []));
}
