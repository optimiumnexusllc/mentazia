#!/usr/bin/env node
// node scripts/readme/check.mjs — fails when README.md or README.en.md shows an image or
// links to a file of this repository that does not exist (a renamed doc, a capture not committed).

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const READMES = ["README.md", "README.en.md"];

const PATTERNS = [
	/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g,
	/<(?:img|a|source)\b[^>]*?\b(?:src|href|srcset)=["']([^"']+)["']/gi,
	/^\s*\[[^\]]+\]:\s*<?(\S+?)>?(?:\s+.*)?$/gm,
];

/** Every link or image target in the text that points inside the repository. */
export function localTargets(markdown) {
	const text = markdown.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
	const targets = new Set();
	for (const pattern of PATTERNS) {
		for (const match of text.matchAll(pattern)) {
			const target = match[1].trim();
			if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target)) continue;
			const path = decodeURIComponent(target.split(/[?#]/)[0]);
			if (path) targets.add(path);
		}
	}
	return [...targets];
}

/** The targets of `markdown`, read from `baseDir`, that do not exist. */
export function missingTargets(markdown, baseDir) {
	return localTargets(markdown).filter((target) => !existsSync(resolve(baseDir, target)));
}

function main() {
	let failures = 0;
	for (const name of READMES) {
		const file = join(ROOT, name);
		if (!existsSync(file)) {
			console.error(`${name} : fichier absent`);
			failures++;
			continue;
		}
		for (const target of missingTargets(readFileSync(file, "utf8"), ROOT)) {
			console.error(`${name} : ${target} n’existe pas`);
			failures++;
		}
	}
	if (failures) process.exit(1);
	console.log(`${READMES.join(" et ")} : chaque image et lien relatif existe.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
