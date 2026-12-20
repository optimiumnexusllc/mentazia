import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ENV_REGISTRY } from "./env-registry";

// These tests keep the three env var declaration sites in sync. The registry
// is the source of truth; turbo.json and apps/web/src/env.d.ts must match it.

const turboJsonPath = fileURLToPath(new URL("../../../turbo.json", import.meta.url));
const envDtsPath = fileURLToPath(new URL("../../../apps/web/src/env.d.ts", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

// Read by the code but not configuration: runtime conventions, Vite's own flags and `define`d
// values, test-only settings, and a name that only appears in snippets for customers' sites.
const NOT_CONFIGURATION = new Set([
	"NODE_ENV",
	"PORT",
	"DEV",
	"MODE",
	"VITE_SENTRY_ENVIRONMENT",
	"VITE_SENTRY_TRACES_SAMPLE_RATE",
	"TEST_DATABASE_URL",
	"MENTAZIA_COLLECT_KEY",
]);

// process.env.X, import.meta.env.X, env.X, env["X"], and the helpers that take the name as a string.
const ENV_READ =
	/(?:\benv(?:\.([A-Z][A-Z0-9_]+)|\[\s*["']([A-Z][A-Z0-9_]+)["']\s*\]))|\b(?:getEnv|limitFromEnv)\(\s*["']([A-Z][A-Z0-9_]+)["']/g;

function sourceFiles(dir: string): string[] {
	return readdirSync(dir, { recursive: true, encoding: "utf8" })
		.filter((file) => /\.(ts|tsx|mjs)$/.test(file) && !/(\.test\.|__tests__|\/test\/|\.stories\.)/.test(file))
		.map((file) => join(dir, file));
}

function envVarsReadByTheApps(): Set<string> {
	const packages = readdirSync(join(repoRoot, "packages")).map((name) => join("packages", name, "src"));
	const dirs = ["apps/web/src", "apps/worker/src", ...packages].map((dir) => join(repoRoot, dir));
	const names = new Set<string>();
	for (const dir of dirs) {
		let files: string[];
		try {
			files = sourceFiles(dir);
		} catch {
			continue;
		}
		for (const file of files) {
			for (const match of readFileSync(file, "utf8").matchAll(ENV_READ)) names.add(match[1] ?? match[2] ?? match[3]);
		}
	}
	return names;
}

describe("ENV_REGISTRY", () => {
	it("has no duplicate names", () => {
		const names = ENV_REGISTRY.map((spec) => spec.name);
		expect(names).toEqual([...new Set(names)]);
	});

	it("uses the VITE_ prefix exactly for client vars", () => {
		const misScoped = ENV_REGISTRY.filter((spec) => (spec.scope === "client") !== spec.name.startsWith("VITE_"));
		expect(
			misScoped.map((spec) => spec.name),
			"client vars must be VITE_-prefixed and VITE_ vars must be client-scoped",
		).toEqual([]);
	});

	it("never requires www-only vars in the product", () => {
		const wrong = ENV_REGISTRY.filter((spec) => spec.wwwOnly && spec.requiredBy !== "optional");
		expect(wrong.map((spec) => spec.name)).toEqual([]);
	});

	it("declares a provider id exactly on dynamic-scrape-targets entries", () => {
		const wrong = ENV_REGISTRY.filter(
			(spec) => (spec.requiredBy === "dynamic-scrape-targets") !== (spec.provider !== undefined),
		);
		expect(wrong.map((spec) => spec.name)).toEqual([]);
	});

	it("lists every env var the web app, the worker, and the packages read", () => {
		const registered = new Set(ENV_REGISTRY.map((spec) => spec.name));
		const missing = [...envVarsReadByTheApps()].filter((name) => !registered.has(name) && !NOT_CONFIGURATION.has(name));
		expect(missing.sort(), "add these vars to packages/config/src/env-registry.ts").toEqual([]);
	});

	it("matches turbo.json globalEnv", () => {
		const turbo = JSON.parse(readFileSync(turboJsonPath, "utf8")) as { globalEnv: string[] };
		const turboVars = new Set(turbo.globalEnv);
		const registryVars = new Set(ENV_REGISTRY.map((spec) => spec.name));

		const missingFromTurbo = [...registryVars].filter((name) => !turboVars.has(name));
		const missingFromRegistry = [...turboVars].filter((name) => !registryVars.has(name));

		expect(missingFromTurbo, "add these vars to turbo.json globalEnv").toEqual([]);
		expect(missingFromRegistry, "add these vars to packages/config/src/env-registry.ts").toEqual([]);
	});

	it("is fully declared in apps/web/src/env.d.ts", () => {
		const envDts = readFileSync(envDtsPath, "utf8");
		// Neither interface body contains braces, so a non-greedy match to the
		// first "}" captures the whole block.
		const importMetaEnv = envDts.match(/interface ImportMetaEnv \{([^}]*)\}/)?.[1];
		const processEnv = envDts.match(/interface ProcessEnv \{([^}]*)\}/)?.[1];
		expect(importMetaEnv, "could not find ImportMetaEnv in env.d.ts").toBeDefined();
		expect(processEnv, "could not find NodeJS.ProcessEnv in env.d.ts").toBeDefined();

		const undeclared = ENV_REGISTRY.filter((spec) => {
			if (spec.wwwOnly) return false;
			const block = spec.scope === "client" ? importMetaEnv! : processEnv!;
			return !new RegExp(`readonly ${spec.name}\\??:`).test(block);
		});

		expect(
			undeclared.map((spec) => `${spec.name} (${spec.scope === "client" ? "ImportMetaEnv" : "NodeJS.ProcessEnv"})`),
			"declare these vars in apps/web/src/env.d.ts",
		).toEqual([]);
	});
});
