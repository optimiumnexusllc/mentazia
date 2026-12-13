/**
 * Which AI crawler a request comes from, and what it reads for: answering a
 * person right now, indexing for AI search, or training a model. Browser-safe.
 */

import { detectAiAssistant } from "@workspace/config/ai-referral";
import { aiSourceFor, crawlerFor } from "../ai-traffic/analyze";
import { AI_CRAWLERS } from "../site-audit/crawlers";

export type CrawlerKind = "live" | "index" | "training";

export interface AiCrawler {
	id: string;
	userAgent: string;
	owner: string;
	product: string;
	kind: CrawlerKind;
}

/** Fetchers a person triggers from a chat, on top of the crawlers the site audit knows. */
const LIVE = new Set(["chatgpt-user", "claude-user", "perplexity-user", "mistralai-user", "meta-externalfetcher"]);
const TRAINING = new Set([
	"gptbot",
	"claudebot",
	"google-extended",
	"applebot-extended",
	"meta-externalagent",
	"ccbot",
	"bytespider",
	"amazonbot",
]);

const EXTRA: Array<Omit<AiCrawler, "kind">> = [
	{ id: "mistralai-user", userAgent: "MistralAI-User", owner: "Mistral AI", product: "Le Chat" },
	{ id: "meta-externalfetcher", userAgent: "Meta-ExternalFetcher", owner: "Meta", product: "Meta AI" },
	{ id: "duckassistbot", userAgent: "DuckAssistBot", owner: "DuckDuckGo", product: "DuckAssist" },
	{ id: "bytespider", userAgent: "Bytespider", owner: "ByteDance", product: "Doubao" },
	{ id: "amazonbot", userAgent: "Amazonbot", owner: "Amazon", product: "Alexa & Rufus" },
];

function kindOf(id: string): CrawlerKind {
	if (LIVE.has(id)) return "live";
	if (TRAINING.has(id)) return "training";
	return "index";
}

export function classifyCrawler(userAgent: string): AiCrawler | null {
	if (!userAgent) return null;
	const known = crawlerFor(userAgent);
	if (known) {
		return {
			id: known.id,
			userAgent: known.userAgent,
			owner: known.owner,
			product: known.product,
			kind: kindOf(known.id),
		};
	}
	const ua = userAgent.toLowerCase();
	const extra = EXTRA.find((spec) => ua.includes(spec.userAgent.toLowerCase()));
	return extra ? { ...extra, kind: kindOf(extra.id) } : null;
}

const ALL_CRAWLERS = new Map(
	[...AI_CRAWLERS, ...EXTRA].map((spec) => [
		spec.id,
		{ id: spec.id, userAgent: spec.userAgent, owner: spec.owner, product: spec.product, kind: kindOf(spec.id) },
	]),
);

/** What to show for a stored crawler id. */
export function crawlerInfo(id: string): AiCrawler {
	return ALL_CRAWLERS.get(id) ?? { id, userAgent: id, owner: "", product: "", kind: kindOf(id) };
}

// Files that say nothing about which content AI reads: "/app.css", "/logo.PNG"; not "/blog/css-tips".
const ASSET = /\.(?:css|js|mjs|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|mp4|webm|mp3)$/i;

export function isAssetPath(path: string): boolean {
	return ASSET.test(path);
}

const ASSISTANT_IDS: Record<string, string> = {
	ChatGPT: "chatgpt",
	Perplexity: "perplexity",
	Claude: "claude",
	Gemini: "gemini",
	Copilot: "copilot",
	DeepSeek: "deepseek",
	Grok: "grok",
	"Meta AI": "meta",
	"You.com": "you",
	Phind: "phind",
	Doubao: "doubao",
	Kimi: "kimi",
	"Le Chat": "mistral",
};

export const ASSISTANT_LABELS: Record<string, string> = {
	chatgpt: "ChatGPT",
	perplexity: "Perplexity",
	claude: "Claude",
	gemini: "Gemini",
	copilot: "Copilot",
	deepseek: "DeepSeek",
	grok: "Grok",
	meta: "Meta AI",
	you: "You.com",
	phind: "Phind",
	doubao: "Doubao",
	kimi: "Kimi",
	mistral: "Le Chat (Mistral)",
};

/** The assistant a visit came from, by its Referer or the utm_source of its landing address. */
export function assistantFor(input: { referrer?: string; url?: string }): string | null {
	const referrer = input.referrer ?? "";
	const url = input.url ?? "";
	const fromLog = aiSourceFor({ referrer, path: url });
	if (fromLog) return fromLog.id;
	const query = url.includes("?") ? url.slice(url.indexOf("?")) : "";
	const label = detectAiAssistant({ referrer, search: query });
	return label ? (ASSISTANT_IDS[label] ?? null) : null;
}
