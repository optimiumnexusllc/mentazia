/**
 * Which AI crawler a request comes from, and what it reads for: answering a
 * person right now, indexing for AI search, or training a model. Browser-safe.
 */

import { detectAiAssistant } from "@workspace/config/ai-referral";
import { aiSourceFor } from "../ai-traffic/analyze";
import {
	type CatalogEntry,
	type CrawlerKind,
	catalogEntry,
	entryForSignatureAgent,
	entryForUserAgent,
} from "./catalog";

export type { CrawlerKind } from "./catalog";

export interface AiCrawler {
	id: string;
	userAgent: string;
	owner: string;
	product: string;
	kind: CrawlerKind;
}

function toCrawler(entry: CatalogEntry): AiCrawler {
	return { id: entry.id, userAgent: entry.name, owner: entry.owner, product: entry.product, kind: entry.kind };
}

/** By user agent first; an agent with an ordinary browser user agent is known by its `Signature-Agent`. */
export function classifyCrawler(userAgent: string, signatureAgent?: string | null): AiCrawler | null {
	const entry = entryForUserAgent(userAgent) ?? entryForSignatureAgent(signatureAgent);
	return entry ? toCrawler(entry) : null;
}

/** What to show for a stored crawler id. */
export function crawlerInfo(id: string): AiCrawler {
	const entry = catalogEntry(id);
	return entry ? toCrawler(entry) : { id, userAgent: id, owner: "", product: "", kind: "index" };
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
