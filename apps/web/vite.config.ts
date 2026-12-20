import { fileURLToPath } from "node:url";
import { sentryTanstackStart } from "@sentry/tanstackstart-react/vite";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { embedBinaries } from "@workspace/og/vite-plugin";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import pkg from "./package.json" with { type: "json" };

const tslibEsm = fileURLToPath(import.meta.resolve("tslib/tslib.es6.mjs"));

// The browser bundle can't read the server's environment at runtime, so the values the server
// reports to Sentry with are fixed here at build time.
const sentryEnvironment = process.env.ENVIRONMENT || "";
const sentryTracesSampleRate = Number.parseFloat(process.env.SENTRY_TRACES_SAMPLE_RATE ?? "");
// Nitro serves every file in .output/public, so browser source maps only exist long enough to be
// uploaded to Sentry, then the plugin deletes them (compressed copies too).
const uploadSourceMaps = Boolean(process.env.SENTRY_AUTH_TOKEN);

export default defineConfig({
	build: {
		sourcemap: uploadSourceMaps ? "hidden" : false,
	},
	define: {
		__APP_VERSION__: JSON.stringify(pkg.version),
		"import.meta.env.VITE_SENTRY_ENVIRONMENT": JSON.stringify(sentryEnvironment),
		"import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE": JSON.stringify(
			sentryTracesSampleRate >= 0 && sentryTracesSampleRate <= 1 ? sentryTracesSampleRate : 1,
		),
	},
	optimizeDeps: {
		// The translation runtime is workspace source; pre-bundling it would freeze the dictionary.
		exclude: ["@workspace/i18n"],
	},
	resolve: {
		tsconfigPaths: true,
		alias: {
			"@/": new URL("./src/", import.meta.url).pathname,
			tslib: tslibEsm,
		},
	},
	plugins: [
		embedBinaries(),
		devtools(),
		tailwindcss(),
		tanstackStart(),
		nitro({
			traceDeps: ["@takumi-rs/core"],
			exportConditions: ["import"],
			sourcemap: true,
			// Brotli and gzip copies of /assets, served by Nitro to browsers that accept them; Caddy passes them through.
			compressPublicAssets: { gzip: true, brotli: true },
			alias: {
				tslib: tslibEsm,
			},
			noExternals: ["@opentelemetry", "@sentry", "@prisma/instrumentation"],
			rollupConfig: {
				external: ["fsevents"],
			},
		}),
		// Every JSX element goes through @workspace/i18n, which translates the French source strings
		// into the visitor's language as they render.
		viteReact({ jsxImportSource: "@workspace/i18n" }),
		// Build-time instrumentation forces `pg` into the bundle, where its
		// `require("pg-pool")` resolves to an ESM namespace instead of the Pool
		// class, and any chunk that imports `pg` directly throws on load.
		...sentryTanstackStart({
			buildTimeInstrumentation: false,
			sourcemaps: uploadSourceMaps
				? {
						filesToDeleteAfterUpload: [
							"./.output/public/**/*.map",
							"./.output/public/**/*.map.gz",
							"./.output/public/**/*.map.br",
						],
					}
				: { disable: true },
		}),
	],
});
