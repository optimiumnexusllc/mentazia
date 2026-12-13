/**
 * An NLWeb `/ask` endpoint (NLWeb specification v0.55, github.com/nlweb-ai) over the same
 * verified knowledge as the Brand MCP. `list` returns schema.org objects; `summarize` adds a
 * one-line count, not a generated answer: nothing here is written by a model.
 */

import { type BrandKnowledge, type KnowledgeHit, searchKnowledge } from "./knowledge";

export const NLWEB_VERSION = "0.55";
const MAX_QUERY_CHARS = 500;
const SUPPORTED_MODES = new Set(["list", "summarize"]);

export interface AskRequest {
	query: string;
	modes: string[];
	streaming: boolean;
}

export type AskParse = { ok: true; request: AskRequest } | { ok: false; code: "INVALID_QUERY" | "UNSUPPORTED_MODE" };

function record(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The v0.55 body (`query.text`, `prefer.mode`, `prefer.streaming`), or the reference implementation's `?query=`. */
export function parseAsk(body: unknown, search: URLSearchParams): AskParse {
	const query = record(record(body).query);
	const prefer = record(record(body).prefer);
	const text = typeof query.text === "string" ? query.text : (search.get("query") ?? "");
	if (!text.trim()) return { ok: false, code: "INVALID_QUERY" };
	const modeValue = typeof prefer.mode === "string" ? prefer.mode : (search.get("mode") ?? "list");
	const modes = modeValue
		.split(",")
		.map((mode) => mode.trim())
		.filter(Boolean);
	if (modes.length === 0 || modes.some((mode) => !SUPPORTED_MODES.has(mode)))
		return { ok: false, code: "UNSUPPORTED_MODE" };
	return {
		ok: true,
		request: {
			query: text.trim().slice(0, MAX_QUERY_CHARS),
			modes,
			streaming: prefer.streaming === true || search.get("streaming") === "true",
		},
	};
}

export function failure(code: string, message?: string): Record<string, unknown> {
	return { _meta: { response_type: "failure", version: NLWEB_VERSION }, error: { code, message } };
}

function resultItem(hit: KnowledgeHit): Record<string, unknown> {
	return { ...hit.item, url: hit.url ?? undefined, name: hit.title };
}

function summary(hits: readonly KnowledgeHit[], knowledge: BrandKnowledge, query: string): string {
	if (hits.length === 0) return `${knowledge.brand.name} has published nothing matching "${query}".`;
	const kinds = [...new Set(hits.map((hit) => hit.kind))];
	const counts = kinds.map((kind) => [kind, hits.filter((hit) => hit.kind === kind).length] as const);
	const parts = counts.map(([kind, count]) => `${count} ${kind}${count > 1 ? "s" : ""}`);
	return `${parts.join(", ")} from ${knowledge.brand.name}'s verified information match "${query}".`;
}

export function answerAsk(request: AskRequest, knowledge: BrandKnowledge): Record<string, unknown> {
	const hits = searchKnowledge(knowledge, request.query);
	if (hits.length === 0) return failure("NO_RESULTS", summary(hits, knowledge, request.query));
	return {
		_meta: { response_type: "answer", response_format: "conversational_search", version: NLWEB_VERSION },
		results: hits.map(resultItem),
		...(request.modes.includes("summarize") ? { summary: summary(hits, knowledge, request.query) } : {}),
	};
}

/** The same answer as server-sent events: `start`, one `result` per item, `complete`. */
export function answerAskStream(request: AskRequest, knowledge: BrandKnowledge): string {
	const answer = answerAsk(request, knowledge);
	const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
	const results = Array.isArray(answer.results) ? answer.results : [];
	if (results.length === 0) return event("error", answer) + event("complete", {});
	return [
		event("start", { _meta: answer._meta }),
		...results.map((item, index) => event("result", { index, item })),
		event("complete", answer.summary ? { summary: answer.summary } : {}),
	].join("");
}
