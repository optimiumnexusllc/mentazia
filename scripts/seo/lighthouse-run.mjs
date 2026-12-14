#!/usr/bin/env node
// Lighthouse on the public pages of a running build, mobile and desktop.
// Usage: node scripts/seo/lighthouse-run.mjs --base http://localhost:3101 --out /tmp/lh-before.json
// LIGHTHOUSE_BIN points at a lighthouse CLI (it is not a repo dependency); CHROME_PATH at Chrome.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

const PAGES = [
	["/", "/en"],
	["/fonctionnalites", "/en/features"],
	["/tarifs", "/en/pricing"],
	["/geo", "/en/geo"],
	["/secteurs", "/en/industries"],
	["/secteurs/banques", "/en/industries/banks"],
	["/villes", "/en/locations"],
	["/villes/abidjan", "/en/locations/abidjan"],
	["/glossaire", "/en/glossary"],
	["/glossaire/geo", "/en/glossary/geo"],
	["/a-propos", "/en/about"],
	["/comment-ca-marche", "/en/how-it-works"],
	["/accompagnement-geo", "/en/geo-services"],
	["/audit", "/en/audit"],
	["/test-ia", "/en/ai-check"],
	["/methodologie", "/en/methodology"],
	["/etudes-de-cas", "/en/case-studies"],
	["/barometre", "/en/ai-barometer"],
].flat();

function arg(name, fallback) {
	const index = process.argv.indexOf(`--${name}`);
	return index > -1 ? process.argv[index + 1] : fallback;
}

const base = arg("base", "http://localhost:3101");
const out = arg("out", join(tmpdir(), "lighthouse-summary.json"));
const only = arg("pages");
const bin = process.env.LIGHTHOUSE_BIN ?? "lighthouse";
const chrome = process.env.CHROME_PATH ?? "/usr/bin/google-chrome";

async function audit(path, preset) {
	const dir = await mkdtemp(join(tmpdir(), "lh-"));
	const file = join(dir, "report.json");
	const flags = [
		`${base}${path}`,
		"--quiet",
		"--output=json",
		`--output-path=${file}`,
		"--only-categories=performance,accessibility,best-practices,seo",
		"--chrome-flags=--headless=new --no-sandbox --disable-dev-shm-usage",
		...(preset === "desktop" ? ["--preset=desktop"] : []),
	];
	try {
		await run(bin, flags, { env: { ...process.env, CHROME_PATH: chrome }, maxBuffer: 64 * 1024 * 1024 });
		const report = JSON.parse(await readFile(file, "utf8"));
		const score = (key) => Math.round((report.categories[key]?.score ?? 0) * 100);
		const value = (key) => report.audits[key]?.numericValue ?? null;
		return {
			path,
			preset,
			performance: score("performance"),
			accessibility: score("accessibility"),
			bestPractices: score("best-practices"),
			seo: score("seo"),
			lcpMs: Math.round(value("largest-contentful-paint")),
			cls: Number((value("cumulative-layout-shift") ?? 0).toFixed(3)),
			tbtMs: Math.round(value("total-blocking-time")),
			fcpMs: Math.round(value("first-contentful-paint")),
			jsKb: Math.round(
				(report.audits["resource-summary"]?.details?.items?.find((item) => item.resourceType === "script")
					?.transferSize ?? 0) / 1024,
			),
			totalKb: Math.round(value("total-byte-weight") / 1024),
		};
	} catch (error) {
		return { path, preset, error: String(error.message ?? error).slice(0, 300) };
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

const pages = only ? only.split(",") : PAGES;
const results = [];
for (const path of pages) {
	for (const preset of ["mobile", "desktop"]) {
		let result = await audit(path, preset);
		if (result.error) result = await audit(path, preset);
		results.push(result);
		console.log(JSON.stringify(result));
	}
}
await writeFile(out, `${JSON.stringify(results, null, 2)}\n`);
console.log(`Wrote ${results.length} results to ${out}`);
