import path from "node:path";
import { fileURLToPath } from "node:url";
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import pkg from "./package.json" with { type: "json" };

const dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
	define: {
		__APP_VERSION__: JSON.stringify(pkg.version),
	},
	resolve: {
		alias: {
			"@/": `${path.resolve(dirname, "./src")}/`,
		},
	},
	test: {
		projects: [
			{
				extends: true,
				test: {
					name: "unit",
					include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
					exclude: ["src/**/*.integration.test.ts"],
					// Modules that build the auth instance need an app URL; CI has no .env, so pin one for every run.
					env: { APP_URL: "http://localhost:3000" },
				},
			},
			{
				extends: true,
				test: {
					name: "integration",
					include: ["src/**/*.integration.test.ts"],
					globalSetup: ["src/test/integration/global-setup.ts"],
					// Its own variable rather than DATABASE_URL, which in a dev checkout
					// points at data these tests would write into. The rest is the local
					// install a dev .env describes, which CI has none of; a test that needs
					// another mode stubs it.
					env: {
						DATABASE_URL: process.env.TEST_DATABASE_URL ?? "",
						DEPLOYMENT_MODE: "local",
						SCRAPE_TARGETS: "stub:stub",
						APP_URL: "http://localhost:3000",
						BETTER_AUTH_SECRET: "integration-tests-only-secret-0123456789abcdef",
					},
					// One file at a time: some hold instance-wide state (a GA4 property linked
					// once, the public audits running at once), so two files at once see each other's.
					fileParallelism: false,
				},
			},
			{
				extends: true,
				plugins: [storybookTest({ configDir: path.join(dirname, ".storybook") })],
				// The app's JSX runtime, so stories render the translated strings visitors see.
				oxc: { jsx: { importSource: "@workspace/i18n" } },
				test: {
					name: "storybook",
					browser: {
						enabled: true,
						headless: true,
						provider: playwright({}),
						instances: [{ browser: "chromium" }],
					},
				},
			},
		],
	},
});
