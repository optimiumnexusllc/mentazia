import { getCredential } from "../../secrets";
import { type Citation, cloroAnswer, extractCitationsFromCloro, tryExtractTextContent } from "../../text-extraction";
import { configuredWhen, reportedWebQueries } from "../config";
import {
	type AiLocale,
	googleLanguage,
	type Localization,
	NATIVE,
	supportedCountries,
	unlocalized,
} from "../localization";
import { taskSignal } from "../timeouts";
import type { ModelConfig, Provider, ProviderOptions, ScrapeResult } from "../types";
import { pollTask, type TaskState } from "./poll-task";
import { failureDetails, isTransientStatus, queriesFromKeys, responseError } from "./scrape-shared";

// Google AI Overview rides on the Google Search task, so it sends a `query`
// rather than a `prompt`.
type CloroTaskConfig = {
	taskType: string;
	field: "prompt" | "query";
	include: Record<string, unknown>;
	params?: Record<string, unknown>;
	/** The `model` Cloro's countries endpoint lists this surface under. */
	countries: string;
	/** Google surfaces also take an interface language. */
	hl?: boolean;
};

const CLORO_TASKS: Record<string, CloroTaskConfig> = {
	// Only ChatGPT's `legacy` desktop interface streams its search queries. Cloro
	// calls it best-effort: OpenAI may stop serving it without notice.
	chatgpt: {
		taskType: "CHATGPT",
		field: "prompt",
		include: { markdown: true, searchQueries: true },
		params: { legacy: true },
		countries: "chatgpt",
	},
	// bing.com/copilotsearch. Cloro's COPILOT task reads the Copilot app, which now requires a login.
	"bing-ai-mode": {
		taskType: "BING_AIMODE",
		field: "prompt",
		include: { markdown: true },
		countries: "bing_aimode",
	},
	gemini: { taskType: "GEMINI", field: "prompt", include: { markdown: true }, countries: "gemini" },
	"google-ai-mode": { taskType: "AIMODE", field: "prompt", include: { markdown: true }, countries: "aimode", hl: true },
	"google-ai-overview": {
		taskType: "GOOGLE",
		field: "query",
		include: { aioverview: { markdown: true } },
		countries: "aioverview",
		hl: true,
	},
};

// Answers can take minutes, so tasks go through the async queue. It absorbs work
// past the plan's concurrency rather than 429ing, and everything queued is billed.
const CLORO_TASK_URL = "https://api.cloro.dev/v1/async/task";

/**
 * Excludes time spent queued: a task is billed whether or not anyone waits for
 * it, and abandoning one only queues a replacement behind it.
 */
const CLORO_GENERATION_TIMEOUT_MS = 10 * 60 * 1000;

/** Sized past the deepest backlog one cycle can queue, so a queue that never drains can't pin a worker. */
const CLORO_TOTAL_TIMEOUT_MS = 60 * 60 * 1000;

// Cloro requires a country on every task, so an unserved market falls back to this audience.
const CLORO_FALLBACK_COUNTRY = "US";
const CLORO_COUNTRIES_URL = "https://api.cloro.dev/v1/countries";

/** Statuses meaning "accepted, not started" — see CLORO_GENERATION_TIMEOUT_MS. */
const CLORO_QUEUED_STATUSES = new Set(["QUEUED", "PENDING", "CREATED", "SCHEDULED"]);

interface CloroTask {
	id?: string;
	status?: string;
	error?: unknown;
}

interface CloroTaskResponse {
	task?: CloroTask;
	response?: Record<string, any>;
}

function requestHeaders(): Record<string, string> {
	return {
		Authorization: `Bearer ${getCredential("CLORO_API_KEY")}`,
		"Content-Type": "application/json",
	};
}

async function submitTask(taskType: string, payload: Record<string, any>): Promise<CloroTask> {
	const res = await fetch(CLORO_TASK_URL, {
		method: "POST",
		signal: taskSignal(),
		headers: requestHeaders(),
		body: JSON.stringify({ taskType, payload }),
	});

	if (!res.ok) {
		throw new Error(`Cloro task submission failed (${await responseError(res)})`);
	}

	const body = (await res.json()) as { task?: CloroTask };
	if (!body.task?.id) throw new Error("Cloro task submission returned no task id");
	return body.task;
}

async function getTask(taskId: string): Promise<CloroTaskResponse | null> {
	try {
		const res = await fetch(`${CLORO_TASK_URL}/${taskId}`, { headers: requestHeaders(), signal: taskSignal() });
		if (res.status === 204 || isTransientStatus(res.status)) return null;
		if (!res.ok) {
			throw new Error(`Cloro task status request failed (${await responseError(res)})`);
		}
		return (await res.json()) as CloroTaskResponse;
	} catch (error) {
		if (error instanceof Error && error.message.startsWith("Cloro task status request failed")) throw error;
		return null;
	}
}

function cloroTaskState(payload: CloroTaskResponse): TaskState {
	const status = payload.task?.status?.toUpperCase();
	if (status === "COMPLETED") return "ready";
	if (status === "FAILED") return "failed";
	// An unreported status counts as running so a silent status endpoint can't
	// keep the task alive for the full ceiling.
	return status && CLORO_QUEUED_STATUSES.has(status) ? "queued" : "running";
}

async function runAsyncTask(
	taskType: string,
	payload: Record<string, any>,
): Promise<{ taskId: string; response: Record<string, any> }> {
	const submitted = await submitTask(taskType, payload);
	const taskId = submitted.id!;

	const settled = await pollTask<CloroTaskResponse>({
		describe: `Cloro task ${taskId}`,
		initial: { task: submitted },
		poll: () => getTask(taskId),
		classify: cloroTaskState,
		describeFailure: (latest) => failureDetails(latest.task?.error),
		describeStatus: (latest) => latest?.task?.status?.toUpperCase() ?? "unknown",
		totalTimeoutMs: CLORO_TOTAL_TIMEOUT_MS,
		runningTimeoutMs: CLORO_GENERATION_TIMEOUT_MS,
	});

	return { taskId, response: settled?.response ?? {} };
}

/** ChatGPT's shopping cards are a paid add-on, so they are asked for only when the operator opts in. */
function chatgptShopping(): boolean {
	return process.env.CLORO_CHATGPT_SHOPPING === "1";
}

async function loadCountries(model: string): Promise<string[]> {
	const res = await fetch(`${CLORO_COUNTRIES_URL}?model=${model}`, { headers: requestHeaders(), signal: taskSignal() });
	if (!res.ok) throw new Error(`Cloro countries request failed (${await responseError(res)})`);
	const body = (await res.json()) as unknown;
	return Array.isArray(body) ? body.filter((code): code is string => typeof code === "string") : [];
}

function servedCountries(task: CloroTaskConfig): Promise<Set<string> | null> {
	return supportedCountries(`cloro:${task.countries}`, () => loadCountries(task.countries));
}

async function cloroLocale(
	task: CloroTaskConfig,
	locale: AiLocale | undefined,
): Promise<{ fields: Record<string, string>; localization?: Localization }> {
	if (!locale) return { fields: { country: CLORO_FALLBACK_COUNTRY } };
	const served = await servedCountries(task);
	if (served && !served.has(locale.country)) {
		return {
			fields: { country: CLORO_FALLBACK_COUNTRY },
			localization: unlocalized(`Cloro doesn't serve ${locale.country} for ${task.countries}`),
		};
	}
	return {
		fields: { country: locale.country, ...(task.hl ? { hl: googleLanguage(locale) } : {}) },
		localization: NATIVE,
	};
}

const CLORO_CREDITS_URL = "https://api.cloro.dev/v1/credits";

export interface CloroCredits {
	remaining: number;
	perCycle: number;
	cycleResetsAt: string | null;
}

/** The organization's credit balance; Cloro does not bill this call. */
export async function cloroCredits(fetcher: typeof fetch = fetch): Promise<CloroCredits> {
	const res = await fetcher(CLORO_CREDITS_URL, { headers: requestHeaders(), signal: AbortSignal.timeout(15_000) });
	if (!res.ok) throw new Error(`Cloro credits request failed (${await responseError(res)})`);
	const body = (await res.json()) as { remaining?: unknown; perCycle?: unknown; cycleResetsAt?: unknown };
	if (typeof body.remaining !== "number") throw new Error("Cloro credits response has no remaining balance");
	return {
		remaining: body.remaining,
		perCycle: typeof body.perCycle === "number" ? body.perCycle : 0,
		cycleResetsAt: typeof body.cycleResetsAt === "string" ? body.cycleResetsAt : null,
	};
}

const CLORO_QUERY_KEYS = ["searchQueries", "mapSearchQueries"] as const;

export const cloro: Provider = {
	id: "cloro",
	name: "Cloro",
	access: "scraped",
	docsAnchor: "cloro",

	isConfigured: configuredWhen("CLORO_API_KEY"),

	validateTarget(config: ModelConfig) {
		if (!CLORO_TASKS[config.model]) {
			return `Cloro does not support model "${config.model}". Supported: ${Object.keys(CLORO_TASKS).join(", ")}`;
		}
		// Cloro scrapes the live answer engines, all of which web-search.
		if (!config.webSearch) {
			return `${config.model}:cloro requires :online — Cloro tracks the live web-search UIs`;
		}
		return null;
	},

	expectedLocalization(config) {
		return CLORO_TASKS[config.model] ? "varies" : "none";
	},

	async servedCountries(config) {
		const task = CLORO_TASKS[config.model];
		return task ? servedCountries(task) : null;
	},

	async run(model: string, prompt: string, options?: ProviderOptions): Promise<ScrapeResult> {
		const task = CLORO_TASKS[model];
		if (!task) {
			throw new Error(`Cloro: no task mapping for model "${model}". Supported: ${Object.keys(CLORO_TASKS).join(", ")}`);
		}

		const { fields, localization } = await cloroLocale(task, options?.locale);
		const payload: Record<string, any> = {
			[task.field]: prompt,
			...fields,
			include: { ...task.include, ...(model === "chatgpt" && chatgptShopping() ? { shopping: true } : {}) },
			...task.params,
		};

		const { taskId, response } = await runAsyncTask(task.taskType, payload);
		// Google showing no AI Overview is a real reading; a chatbot with no answer is a failed task.
		if (model !== "google-ai-overview" && tryExtractTextContent(response, "cloro") === null) {
			throw new Error(`Cloro task ${taskId} returned no ${model} answer`);
		}
		const answer = cloroAnswer(response) ?? {};

		const citations: Citation[] = extractCitationsFromCloro(response);
		const webQueries = queriesFromKeys(answer, CLORO_QUERY_KEYS);

		return {
			rawOutput: response,
			// Every Cloro surface web-searches, so surface the queries Cloro
			// exposed, or mark them unavailable when citations prove a search
			// happened but no query strings came back.
			webQueries: reportedWebQueries(webQueries, { searchProven: citations.length > 0 }),
			modelVersion: typeof answer.model === "string" ? answer.model : undefined,
			localization,
		};
	},
};
