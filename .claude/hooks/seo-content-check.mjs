#!/usr/bin/env node
// PostToolUse hook: after an edit under apps/web/src/marketing/, checks the declared
// titles, descriptions and slugs of the public site (no build, a few tens of ms).
// It reports only errors that involve the edited file, and never blocks for anything
// else: a crash, a file outside the site, or a check it cannot run all exit 0.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const MARKETING = "apps/web/src/marketing";
const MAX_REPORTED = 20;

function sources(dir) {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return name === "__tests__" ? [] : sources(path);
		return /\.tsx?$/.test(name) ? [path] : [];
	});
}

async function main() {
	const input = JSON.parse(readFileSync(0, "utf8") || "{}");
	const root = resolve(process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd());
	const edited = input.tool_input?.file_path ? resolve(root, input.tool_input.file_path) : "";
	const marketing = join(root, MARKETING);
	if (!edited.startsWith(`${marketing}/`) || !/\.tsx?$/.test(edited)) return;

	const { staticContentErrors } = await import(join(root, "scripts/check-seo-lib.mjs"));
	const files = sources(marketing).map((path) => ({ path: relative(root, path), source: readFileSync(path, "utf8") }));
	const mine = relative(root, edited);
	const errors = staticContentErrors(files).filter(
		(error) => error.path === mine || error.message.includes(`${mine}:`),
	);
	if (errors.length === 0) return;
	process.stderr.write(
		[
			`SEO : ${errors.length} problème(s) dans ${mine} (titres 20-65 caractères, descriptions 70-165, uniques ; slugs FR/EN en paires) :`,
			// Messages quote page text through quoted() (one short line): what reaches the agent stays data.
			...errors.slice(0, MAX_REPORTED).map((error) => `- ${error.path}:${error.line} ${error.message}`),
			"Corrigez-les, puis vérifiez le site construit avec « pnpm check:seo » (docs/features/seo-du-site.md).",
		].join("\n"),
	);
	process.exitCode = 2;
}

main().catch(() => {
	process.exitCode = 0;
});
