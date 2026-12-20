import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveCrispWebsiteId, resolvePosthogHost } from "../config";

afterEach(() => vi.unstubAllEnvs());

describe("resolveCrispWebsiteId", () => {
	it.each(["cloud", "demo"])("returns the configured website ID in %s mode", (mode) => {
		vi.stubEnv("DEPLOYMENT_MODE", mode);
		vi.stubEnv("VITE_CRISP_WEBSITE_ID", "website-id");

		expect(resolveCrispWebsiteId()).toBe("website-id");
	});

	it("returns nothing in cloud mode until a website ID is configured", () => {
		vi.stubEnv("DEPLOYMENT_MODE", "cloud");
		vi.stubEnv("VITE_CRISP_WEBSITE_ID", "");

		expect(resolveCrispWebsiteId()).toBeUndefined();
	});

	it.each(["local", "whitelabel"])("returns nothing in %s mode", (mode) => {
		vi.stubEnv("DEPLOYMENT_MODE", mode);

		expect(resolveCrispWebsiteId()).toBeUndefined();
	});

	// READ_ONLY makes a local deployment resolve to mode "demo".
	it("returns nothing for a read-only local deployment", () => {
		vi.stubEnv("DEPLOYMENT_MODE", "local");
		vi.stubEnv("READ_ONLY", "true");

		expect(resolveCrispWebsiteId()).toBeUndefined();
	});
});

// Read when the server runs: the Docker images are built without the deployment's .env.
describe("resolvePosthogHost", () => {
	it("returns the configured PostHog region", () => {
		vi.stubEnv("VITE_POSTHOG_HOST", "https://us.i.posthog.com");

		expect(resolvePosthogHost()).toBe("https://us.i.posthog.com");
	});

	it("defaults to the EU region", () => {
		vi.stubEnv("VITE_POSTHOG_HOST", "");

		expect(resolvePosthogHost()).toBe("https://eu.i.posthog.com");
	});

	// The Content-Security-Policy only lets the browser reach *.posthog.com.
	it.each(["http://us.i.posthog.com", "https://analytics.example.com", "https://posthog.com.example.com"])(
		"ignores %s, which the browser could not reach",
		(host) => {
			vi.stubEnv("VITE_POSTHOG_HOST", host);

			expect(resolvePosthogHost()).toBe("https://eu.i.posthog.com");
		},
	);
});
