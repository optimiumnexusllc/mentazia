import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const constructed: { key: string; host?: string }[] = [];

vi.mock("posthog-node", () => ({
	PostHog: class {
		constructor(key: string, options?: { host?: string }) {
			constructed.push({ key, host: options?.host });
		}
		capture() {}
		async shutdown() {}
	},
}));

describe("worker telemetry", () => {
	beforeEach(() => {
		constructed.length = 0;
		vi.resetModules();
		vi.stubEnv("DEPLOYMENT_ID", "11111111-1111-1111-1111-111111111111");
		vi.stubEnv("DISABLE_TELEMETRY", "");
	});

	afterEach(() => {
		vi.unstubAllEnvs();
	});

	// Elmo's project key was hardcoded here: a Mentazia worker reported to Elmo.
	it("sends nothing without the deployment's own PostHog key", async () => {
		vi.stubEnv("VITE_POSTHOG_KEY", "");
		const { trackWorkerEvent } = await import("./telemetry.js");
		trackWorkerEvent("prompt_processed");
		expect(constructed).toEqual([]);
	});

	it("reports to the project and region set in the deployment's .env", async () => {
		vi.stubEnv("VITE_POSTHOG_KEY", "phc_operator");
		vi.stubEnv("VITE_POSTHOG_HOST", "https://us.i.posthog.com");
		const { trackWorkerEvent } = await import("./telemetry.js");
		trackWorkerEvent("prompt_processed");
		expect(constructed).toEqual([{ key: "phc_operator", host: "https://us.i.posthog.com" }]);
	});

	it("falls back to the EU host, like the web app", async () => {
		vi.stubEnv("VITE_POSTHOG_KEY", "phc_operator");
		vi.stubEnv("VITE_POSTHOG_HOST", "https://analytics.example.com");
		const { trackWorkerEvent } = await import("./telemetry.js");
		trackWorkerEvent("prompt_processed");
		expect(constructed).toEqual([{ key: "phc_operator", host: "https://eu.i.posthog.com" }]);
	});
});
