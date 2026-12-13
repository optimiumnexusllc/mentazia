/**
 * The integration bench: one read-only, low-cost probe per external service, run by the operator's smoke
 * command, the daily worker task and the admin page. Each probe calls the app's own client for that service
 * through a recording fetch, then checks what came back against the shapes the app reads.
 */

import type { z } from "zod";
import { redact, secretValues } from "./redact";
import { shapeProblem } from "./shapes";

export type CheckStatus = "ok" | "warn" | "ko" | "not-configured";
export type CheckGroup = "ai" | "search" | "analytics" | "email" | "billing" | "bots" | "network";
/** "free" probes cost nothing upstream, so the daily task may run them; "paid" ones only run on demand. */
export type CheckCost = "free" | "paid";
export type ShapeState = "valid" | "invalid" | "unchecked";

export interface Recorded {
	url: string;
	status: number;
	body: unknown;
}

export interface CheckContext {
	fetch: typeof fetch;
	now: Date;
	/** Answers the probe's requests received, last one last. */
	recorded: Recorded[];
}

export interface CheckOutcome {
	detail: string;
	/** Reachable and well formed, but something needs the operator (low balance, unverified domain…). */
	warning?: string;
	/** Raw answers to validate, with the schema each must match. */
	shapes?: Array<{ name: string; schema: z.ZodType; value: unknown }>;
}

export interface IntegrationCheck {
	id: string;
	label: string;
	group: CheckGroup;
	cost: CheckCost;
	/** Why it is not configured, or null when it is. */
	missing(): string | null;
	run(context: CheckContext): Promise<CheckOutcome>;
}

export interface CheckResult {
	id: string;
	label: string;
	group: CheckGroup;
	cost: CheckCost;
	status: CheckStatus;
	durationMs: number;
	message: string;
	shape: ShapeState;
}

export class ShapeError extends Error {}

const DEFAULT_TIMEOUT_MS = 90_000;

/** A fetch that keeps a copy of each JSON (or text) answer, so the probe can check its shape afterwards. */
export function recordingFetch(base: typeof fetch, recorded: Recorded[]): typeof fetch {
	return (async (input: RequestInfo | URL, init?: RequestInit) => {
		const response = await base(input, init);
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		const text = await response
			.clone()
			.text()
			.catch(() => "");
		let body: unknown = text;
		try {
			body = JSON.parse(text);
		} catch {
			// Not JSON: kept as text (IP lists embedded in HTML pages).
		}
		recorded.push({ url: url.split("?")[0] ?? url, status: response.status, body });
		return response;
	}) as typeof fetch;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`délai dépassé (${Math.round(ms / 1000)} s)`)), ms);
		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error: unknown) => {
				clearTimeout(timer);
				reject(error);
			},
		);
	});
}

/** An error as one readable line, with the network cause fetch hides behind "fetch failed". */
export function describeError(error: unknown): string {
	if (!(error instanceof Error)) return String(error);
	const status = (error as { status?: unknown }).status ?? (error as { code?: unknown }).code;
	const cause = (error as { cause?: { code?: unknown; message?: unknown } }).cause;
	const causeText =
		typeof cause?.code === "string" ? cause.code : typeof cause?.message === "string" ? cause.message : null;
	const parts = [error.message.split("\n")[0] ?? error.message];
	if (typeof status === "number" || typeof status === "string") parts.push(`(${status})`);
	if (causeText) parts.push(`(${causeText})`);
	return parts.join(" ");
}

function shapeOf(outcome: CheckOutcome): { state: ShapeState; problem: string | null } {
	if (!outcome.shapes || outcome.shapes.length === 0) return { state: "unchecked", problem: null };
	for (const shape of outcome.shapes) {
		const problem = shapeProblem(shape.schema, shape.value);
		if (problem) return { state: "invalid", problem: `${shape.name} : ${problem}` };
	}
	return { state: "valid", problem: null };
}

export async function runCheck(
	check: IntegrationCheck,
	options: { fetch?: typeof fetch; now?: Date; timeoutMs?: number; secrets?: readonly string[] } = {},
): Promise<CheckResult> {
	const secrets = options.secrets ?? secretValues();
	const base = { id: check.id, label: check.label, group: check.group, cost: check.cost };
	const missing = check.missing();
	if (missing)
		return { ...base, status: "not-configured", durationMs: 0, message: redact(missing, secrets), shape: "unchecked" };
	const recorded: Recorded[] = [];
	const context: CheckContext = {
		fetch: recordingFetch(options.fetch ?? fetch, recorded),
		now: options.now ?? new Date(),
		recorded,
	};
	const started = performance.now();
	try {
		const outcome = await withTimeout(check.run(context), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
		const durationMs = Math.round(performance.now() - started);
		const shape = shapeOf(outcome);
		if (shape.problem) {
			return {
				...base,
				status: "ko",
				durationMs,
				message: redact(`Format de réponse inattendu, ${shape.problem}`, secrets),
				shape: shape.state,
			};
		}
		const message = outcome.warning ? `${outcome.detail} · ${outcome.warning}` : outcome.detail;
		return {
			...base,
			status: outcome.warning ? "warn" : "ok",
			durationMs,
			message: redact(message, secrets),
			shape: shape.state,
		};
	} catch (error) {
		const durationMs = Math.round(performance.now() - started);
		const shape: ShapeState = error instanceof ShapeError ? "invalid" : "unchecked";
		return { ...base, status: "ko", durationMs, message: redact(describeError(error), secrets), shape };
	}
}

export interface RunOptions {
	fetch?: typeof fetch;
	now?: Date;
	timeoutMs?: number;
	/** Only these ids (or id prefixes such as "provider"); every check when empty. */
	only?: readonly string[];
	/** Free checks only, for the daily task. */
	freeOnly?: boolean;
	/** How many probes run at once. */
	concurrency?: number;
}

export function selectChecks(checks: readonly IntegrationCheck[], options: RunOptions): IntegrationCheck[] {
	const wanted = (options.only ?? []).map((value) => value.trim().toLowerCase()).filter(Boolean);
	return checks.filter((check) => {
		if (options.freeOnly && check.cost !== "free") return false;
		if (wanted.length === 0) return true;
		const id = check.id.toLowerCase();
		return wanted.some((value) => id === value || id.startsWith(`${value}:`) || id.endsWith(`:${value}`));
	});
}

export async function runChecks(checks: readonly IntegrationCheck[], options: RunOptions = {}): Promise<CheckResult[]> {
	const selected = selectChecks(checks, options);
	const secrets = secretValues();
	const results: CheckResult[] = new Array(selected.length);
	let next = 0;
	const worker = async () => {
		while (next < selected.length) {
			const index = next++;
			const check = selected[index];
			if (check) results[index] = await runCheck(check, { ...options, secrets });
		}
	};
	await Promise.all(Array.from({ length: Math.max(1, options.concurrency ?? 4) }, worker));
	return results;
}

/** The last recorded answer from a URL starting with this prefix. */
export function recordedBody(context: CheckContext, prefix: string): unknown {
	return [...context.recorded].reverse().find((entry) => entry.url.startsWith(prefix))?.body;
}
