#!/usr/bin/env node
// pnpm check:seo — starts the built site (apps/web/.output), reads its sitemap and
// checks every public page: titles, descriptions, h1, canonical, hreflang, links,
// images, JSON-LD, robots, share images and status codes. Exits 1 on any error.
//
//   pnpm build && pnpm check:seo
//   pnpm check:seo --base http://localhost:3101   (a server already running with PUBLIC_SITE_URL set to it)
//
// The site it starts reads DATABASE_URL (from the environment, else apps/web/.env): only a database
// whose name ends in _test is accepted, unless --any-database is given.

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	checkDuplicates,
	checkPage,
	checkReciprocity,
	checkRobots,
	firstDifference,
	parsePage,
	refusedDatabase,
	sitemapLocs,
} from "./check-seo-lib.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WEB = join(ROOT, "apps/web");
const CONCURRENCY = 6;
/** Everything a visitor's request may carry that a static page must ignore. */
const VISITOR_HEADERS = {
	cookie: "mentazia_currency=xof; mentazia_locale=en",
	"cf-ipcountry": "CI",
	"accept-language": "fr-CI,fr;q=0.9",
};
const STARTUP_TIMEOUT_MS = 60_000;

function arg(name) {
	const index = process.argv.indexOf(`--${name}`);
	return index > -1 ? process.argv[index + 1] : undefined;
}

function envFile(path) {
	if (!existsSync(path)) return {};
	const values = {};
	for (const line of readFileSync(path, "utf8").split("\n")) {
		const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
		if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
	}
	return values;
}

async function waitFor(url, deadline) {
	while (Date.now() < deadline) {
		try {
			const response = await fetch(url, { redirect: "manual" });
			if (response.status < 500) return;
		} catch {
			// Not listening yet.
		}
		await new Promise((resolve) => setTimeout(resolve, 300));
	}
	throw new Error(`Le site ne répond pas sur ${url}`);
}

async function startServer() {
	const server = join(WEB, ".output/server/index.mjs");
	if (!existsSync(server)) throw new Error("Aucune version construite : lancez d’abord « pnpm build ».");
	const port = Number(arg("port") ?? 3190);
	const base = `http://localhost:${port}`;
	// The site and the app on two hosts, as in production, so host routing and real 404s are exercised.
	const env = {
		...envFile(join(WEB, ".env")),
		...process.env,
		PORT: String(port),
		PUBLIC_SITE_URL: base,
		APP_URL: `http://127.0.0.1:${port}`,
		NODE_ENV: "production",
	};
	const refused = refusedDatabase(env.DATABASE_URL, process.argv.includes("--any-database"));
	if (refused) throw new Error(refused);
	const child = spawn(process.execPath, [server], { env, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	child.stdout.on("data", (chunk) => {
		output += chunk;
	});
	child.stderr.on("data", (chunk) => {
		output += chunk;
	});
	try {
		await waitFor(`${base}/robots.txt`, Date.now() + STARTUP_TIMEOUT_MS);
	} catch (error) {
		child.kill();
		throw new Error(`${error.message}\n${output.slice(-2000)}`);
	}
	return { base, stop: () => child.kill() };
}

async function pool(items, worker) {
	const results = [];
	let next = 0;
	await Promise.all(
		Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
			while (next < items.length) {
				const index = next++;
				results[index] = await worker(items[index]);
			}
		}),
	);
	return results;
}

async function statusOf(url) {
	try {
		const response = await fetch(url, { redirect: "manual" });
		await response.arrayBuffer();
		return { status: response.status, location: response.headers.get("location"), type: response.headers.get("content-type") };
	} catch (error) {
		return { status: 0, error: String(error) };
	}
}

async function main() {
	const external = arg("base");
	const { base, stop } = external ? { base: external.replace(/\/+$/, ""), stop: () => {} } : await startServer();
	const errors = [];
	const fail = (where, message) => errors.push(`${where}\n    ${message}`);
	try {
		const sitemapResponse = await fetch(`${base}/sitemap.xml`);
		if (!sitemapResponse.ok) throw new Error(`sitemap.xml répond ${sitemapResponse.status}`);
		const locs = sitemapLocs(await sitemapResponse.text());
		if (locs.length === 0) throw new Error("sitemap.xml ne liste aucune page");
		const siteUrl = new URL(locs[0]).origin;
		const local = (url) => (url.startsWith(siteUrl) ? `${base}${url.slice(siteUrl.length)}` : url);
		const published = (url) => (url.startsWith(base) ? `${siteUrl}${url.slice(base.length)}` : url);

		const robots = await fetch(`${base}/robots.txt`);
		for (const message of checkRobots(await robots.text(), siteUrl)) fail("/robots.txt", message);

		const pages = new Map();
		const staticDelivery = !process.argv.includes("--hydrated");
		await pool(locs, async (loc) => {
			const response = await fetch(local(loc), { redirect: "manual" });
			const html = await response.text();
			if (response.status !== 200) return fail(loc, `répond ${response.status} (page du sitemap en erreur)`);
			if (/noindex/i.test(response.headers.get("x-robots-tag") ?? "")) fail(loc, "en-tête X-Robots-Tag noindex");
			const page = parsePage(html);
			pages.set(loc, page);
			for (const message of checkPage(loc, page, { staticDelivery })) fail(loc, message);
			// A page served as the same HTML to everyone (and cached as such) must not read the request.
			if (staticDelivery && !page.hasModuleScript) {
				const other = await fetch(local(loc), { redirect: "manual", headers: VISITOR_HEADERS });
				const difference = firstDifference(html, await other.text());
				if (difference) fail(loc, `page statique différente selon le visiteur (cookie, pays, langue) : ${difference}`);
			}
		});
		for (const [url, message] of [...checkReciprocity(pages), ...checkDuplicates(pages)]) fail(url, message);

		// Every internal link, every share image, and the status codes of a few address variants.
		const linked = new Map();
		for (const [url, page] of pages) {
			for (const href of page.anchors) {
				if (href.startsWith("#") || /^(mailto|tel|javascript):/i.test(href)) continue;
				const target = new URL(href, url);
				if (target.origin !== siteUrl) continue;
				target.hash = "";
				const address = target.pathname === "/" && !target.search ? target.origin : target.href;
				if (!linked.has(address)) linked.set(address, url);
			}
			const image = page.metas.find((meta) => meta.property === "og:image")?.content;
			if (image?.startsWith(siteUrl)) linked.set(image, url);
		}
		const sitemapSet = new Set(locs);
		await pool([...linked], async ([target, from]) => {
			const result = await statusOf(local(target));
			if (result.status >= 400 || result.status === 0) {
				fail(from, `lien interne cassé : ${target} répond ${result.status || result.error}`);
			} else if (result.status >= 300) {
				fail(from, `lien interne vers une redirection : ${target} → ${published(result.location ?? "?")}`);
			} else if (result.type?.includes("text/html") && !sitemapSet.has(target)) {
				fail(target, `page publique liée depuis ${from} mais absente du sitemap`);
			} else if (target.includes("/og/") && !result.type?.startsWith("image/")) {
				fail(from, `image de partage ${target} n’est pas une image`);
			}
		});

		const probes = [
			{ path: "/tarifs/", status: 301, location: "/tarifs" },
			{ path: "/TARIFS", status: 301, location: "/tarifs" },
			{ path: "/en/Pricing", status: 301, location: "/en/pricing" },
			{ path: "/cette-page-n-existe-pas", status: 404 },
			{ path: "/en/this-page-does-not-exist", status: 404 },
			{ path: "/glossaire/terme-inconnu", status: 404 },
		];
		await pool(probes, async (probe) => {
			const result = await statusOf(`${base}${probe.path}`);
			if (result.status !== probe.status) fail(probe.path, `répond ${result.status}, ${probe.status} attendu`);
			else if (probe.location && !result.location?.endsWith(probe.location)) {
				fail(probe.path, `redirige vers ${result.location}, ${probe.location} attendu`);
			}
		});

		console.log(`${pages.size} pages du sitemap, ${linked.size} liens internes et images vérifiés.`);
	} finally {
		stop();
	}
	if (errors.length > 0) {
		console.error(`\n${errors.length} erreur(s) SEO :\n\n${errors.join("\n")}`);
		process.exit(1);
	}
	console.log("SEO : aucune erreur.");
}

main().catch((error) => {
	console.error(error.message ?? error);
	process.exit(1);
});
