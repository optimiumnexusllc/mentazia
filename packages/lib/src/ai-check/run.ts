/** Asks the deployment's engines the prospect's question, a few at once, each with its own time limit. */

import { getModelMeta } from "@workspace/config/models";
import type { ModelConfig } from "@workspace/config/scrape-targets";
import { marketFor, marketFromDomain } from "../markets";
import type { Provider } from "../providers/types";
import { extractorFor, extractRun } from "../text-extraction";
import { type AnswerReading, buildQuestion, type CheckLocale, checkScore, readAnswer } from "./analyze";

/** The engines prospects recognize first. Anything else configured fills the remaining slots. */
const PREFERRED = ["chatgpt", "perplexity", "gemini", "google-ai-mode", "claude", "mistral", "deepseek", "copilot"];

export const MAX_ENGINES = 3;

export function pickTargets(
	targets: ModelConfig[],
	isConfigured: (provider: string) => boolean,
	max = MAX_ENGINES,
): ModelConfig[] {
	const usable = targets.filter((t) => isConfigured(t.provider));
	const rank = (t: ModelConfig) => {
		const index = PREFERRED.indexOf(t.model);
		return index === -1 ? PREFERRED.length : index;
	};
	const seen = new Set<string>();
	return [...usable]
		.sort((a, b) => rank(a) - rank(b))
		.filter((t) => {
			if (seen.has(t.model)) return false;
			seen.add(t.model);
			return true;
		})
		.slice(0, max);
}

export interface EngineResult extends AnswerReading {
	model: string;
	label: string;
	ok: boolean;
}

export interface AiCheckResult {
	question: string;
	brandName: string;
	website: string;
	score: number;
	engines: EngineResult[];
	checkedAt: string;
}

export interface AiCheckInput {
	brandName: string;
	website: string;
	need: string;
	locale: CheckLocale;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error) => {
				clearTimeout(timer);
				reject(error);
			},
		);
	});
}

export async function runAiCheck(
	input: AiCheckInput,
	deps: { targets: ModelConfig[]; getProvider: (id: string) => Provider; timeoutMs?: number },
): Promise<AiCheckResult> {
	const question = buildQuestion(input.need, input.locale);
	const market = marketFromDomain(input.website) ?? marketFor(input.locale === "fr" ? "FR" : "US");
	const locale = { country: market?.code ?? "FR", language: input.locale };
	const engines = await Promise.all(
		deps.targets.map(async (target): Promise<EngineResult> => {
			const label = getModelMeta(target.model).label;
			try {
				const provider = deps.getProvider(target.provider);
				const result = await withTimeout(
					provider.run(target.model, question, { webSearch: target.webSearch, version: target.version, locale }),
					deps.timeoutMs ?? 45_000,
				);
				const text = extractRun(result.rawOutput, extractorFor(target)).textContent ?? "";
				if (!text.trim()) throw new Error("empty answer");
				return { model: target.model, label, ok: true, ...readAnswer(text, input.brandName, input.website) };
			} catch (error) {
				console.error(`[ai-check] ${target.model} failed:`, error instanceof Error ? error.message : error);
				return {
					model: target.model,
					label,
					ok: false,
					mentioned: false,
					position: null,
					excerpt: "",
					recommended: [],
				};
			}
		}),
	);
	const answered = engines.filter((engine) => engine.ok);
	if (answered.length === 0) throw new Error("No engine answered");
	return {
		question,
		brandName: input.brandName,
		website: input.website,
		score: checkScore(answered),
		engines,
		checkedAt: new Date().toISOString(),
	};
}
