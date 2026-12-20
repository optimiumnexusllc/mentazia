import { afterEach, describe, expect, it, vi } from "vitest";
import { PROVIDER_ANSWER_TIMEOUT_MS, PROVIDER_TASK_TIMEOUT_MS } from "../timeouts";
import { cloro } from "./cloro";
import { mistralApi } from "./mistral-api";
import { openrouter } from "./openrouter";
import { oxylabs } from "./oxylabs";

/** A provider that accepts the connection and never answers; the only way out is the call's own signal. */
function stallingProvider() {
	const bounds: number[] = [];
	const controllers: AbortController[] = [];
	vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
		bounds.push(ms);
		const controller = new AbortController();
		controllers.push(controller);
		return controller.signal;
	});
	const fetchMock = vi.fn(
		(_url: unknown, init?: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => reject(new DOMException("timed out", "TimeoutError")));
				queueMicrotask(() => {
					for (const controller of controllers) controller.abort();
				});
			}),
	);
	vi.stubGlobal("fetch", fetchMock);
	return { bounds, fetchMock };
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe("provider calls that never answer", () => {
	it.each([
		["openrouter", () => openrouter.run("chatgpt", "prompt", { webSearch: false, version: "openai/gpt-5-mini" })],
		["mistral", () => mistralApi.run("mistral", "prompt", { webSearch: false, version: "mistral-medium-latest" })],
	])("%s gives up after the answer timeout", async (_name, run) => {
		vi.stubEnv("OPENROUTER_API_KEY", "key");
		vi.stubEnv("MISTRAL_API_KEY", "key");
		const { bounds, fetchMock } = stallingProvider();
		await expect(run()).rejects.toThrow();
		expect(fetchMock).toHaveBeenCalled();
		expect(fetchMock.mock.calls.every(([, init]) => init?.signal instanceof AbortSignal)).toBe(true);
		expect(bounds).toContain(PROVIDER_ANSWER_TIMEOUT_MS);
	});

	it.each([
		["cloro", () => cloro.run("chatgpt", "prompt", { webSearch: true })],
		["oxylabs", () => oxylabs.run("google-ai-mode", "prompt", { webSearch: true })],
	])("%s bounds the task submission", async (_name, run) => {
		vi.stubEnv("CLORO_API_KEY", "key");
		vi.stubEnv("OXYLABS_USERNAME", "user");
		vi.stubEnv("OXYLABS_PASSWORD", "pass");
		const { bounds, fetchMock } = stallingProvider();
		await expect(run()).rejects.toThrow();
		expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
		expect(bounds).toContain(PROVIDER_TASK_TIMEOUT_MS);
	});
});
