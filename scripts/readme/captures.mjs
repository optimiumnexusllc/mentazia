#!/usr/bin/env node
// pnpm readme:captures — the README screenshots, from a throwaway copy of the platform:
//   1. builds apps/web if its build is missing or older than HEAD (one build at a time);
//   2. creates a database ending in _test, migrates it and fills it with invented demo
//      data (e2e/readme-seed.ts); without a PostgreSQL on localhost:5432 it starts its own
//      in a temporary directory;
//   3. starts the built app in cloud mode on a free port, signs in as the demo admin and
//      photographs each page at 1440×900, in French, with Chromium from Playwright;
//   4. writes docs/captures/*.png and docs/captures/manifest.json, then stops the server
//      and deletes the database.
//
//   pnpm readme:captures                  every page
//   pnpm readme:captures --only tarifs    some pages (comma-separated names)
//   CAPTURES_ADMIN_URL=postgres://user:pass@host:5432/postgres pnpm readme:captures

import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID, createHmac } from "node:crypto";
import {
	chownSync,
	closeSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const WEB = join(ROOT, "apps/web");
const SERVER = join(WEB, ".output/server/index.mjs");
const OUT = join(ROOT, "docs/captures");
const e2eRequire = createRequire(join(ROOT, "e2e/package.json"));
const pg = e2eRequire("pg");

const VIEWPORT = { width: 1440, height: 900 };
const BUILD_LOCK = join(tmpdir(), "mentazia-web-build.lock");
const STARTUP_TIMEOUT_MS = 90_000;
const PAGE_TIMEOUT_MS = 45_000;
const SETTLE_MS = 800;
const MAX_BYTES = 300 * 1024;
const PG_BIN_DIRS = ["/usr/lib/postgresql/18/bin", "/usr/lib/postgresql/17/bin", "/usr/lib/postgresql/16/bin"];

const ORG = "tamtam-digital";
const BRAND = `/app/org/${ORG}/brand/kora`;
const DEMO_EMAIL = "demo@mentazia.example";

/** name → page. `site` pages are on the public host, the others on the app host. */
const PAGES = [
	{ name: "accueil", site: true, path: "/", title: "Site public : accueil" },
	{ name: "tarifs", site: true, path: "/tarifs", title: "Site public : tarifs" },
	{ name: "tableau-de-bord", path: BRAND, title: "Tableau de bord d’une marque" },
	{ name: "visibilite", path: `${BRAND}/visibility`, title: "Visibilité dans les IA" },
	{ name: "part-de-voix", path: `${BRAND}/share-of-voice`, title: "Part de voix face aux concurrents" },
	// promptId(0) in e2e/readme-seed.ts.
	{
		name: "prompt",
		path: `${BRAND}/prompts/00000000-0000-4000-8000-000000000001`,
		title: "Un prompt suivi, IA par IA",
	},
	{ name: "reponses", path: `${BRAND}/responses`, title: "Réponses des IA" },
	{ name: "sources", path: `${BRAND}/citations`, title: "Sources citées" },
	{ name: "sentiment", path: `${BRAND}/sentiment`, title: "Sentiment" },
	{ name: "opportunites", path: `${BRAND}/opportunities`, title: "Opportunités" },
	{ name: "edge", path: `${BRAND}/edge`, title: "Edge IA" },
	{ name: "portefeuille", path: `/app/org/${ORG}/portfolio`, title: "Portefeuille d’agence" },
	{ name: "mobile-money", path: `/mobile-money?org=${ORG}`, title: "Paiement par mobile money" },
	{ name: "admin-instance", path: "/admin/instance", title: "Console admin : instance" },
];

const cleanups = [];
const log = (message) => console.log(`[captures] ${message}`);

function arg(name) {
	const index = process.argv.indexOf(`--${name}`);
	return index > -1 ? process.argv[index + 1] : undefined;
}

function run(command, args, options = {}) {
	execFileSync(command, args, { cwd: ROOT, stdio: "inherit", ...options });
}

function commandExists(command) {
	try {
		execFileSync("sh", ["-c", `command -v ${command}`], { stdio: "ignore" });
		return true;
	} catch {
		return false;
	}
}

function processAlive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function acquireBuildLock() {
	for (;;) {
		try {
			const fd = openSync(BUILD_LOCK, "wx");
			writeFileSync(fd, String(process.pid));
			closeSync(fd);
			return () => rmSync(BUILD_LOCK, { force: true });
		} catch {
			const owner = Number(readFileSync(BUILD_LOCK, "utf8").trim());
			if (!owner || !processAlive(owner)) rmSync(BUILD_LOCK, { force: true });
			else {
				log(`un autre build est en cours (PID ${owner}), j’attends…`);
				await sleep(10_000);
			}
		}
	}
}

async function ensureBuild() {
	const headTime = Number(execFileSync("git", ["log", "-1", "--format=%ct"], { cwd: ROOT }).toString()) * 1000;
	if (existsSync(SERVER) && statSync(SERVER).mtimeMs >= headTime && !process.argv.includes("--rebuild")) return;
	const release = await acquireBuildLock();
	try {
		log("construction de apps/web (quelques minutes)…");
		const logFile = join(tmpdir(), "mentazia-captures-build.log");
		try {
			execFileSync("sh", ["-c", `pnpm -C apps/web run build > "${logFile}" 2>&1`], {
				cwd: ROOT,
				env: { ...process.env, NODE_OPTIONS: "--max-old-space-size=4096" },
			});
		} catch {
			throw new Error(`Le build a échoué : voir ${logFile}`);
		}
	} finally {
		release();
	}
}

function freePort() {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address();
			server.close(() => resolve(port));
		});
	});
}

async function canConnect(url) {
	const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 3000 });
	try {
		await client.connect();
		await client.end();
		return true;
	} catch {
		return false;
	}
}

/** A PostgreSQL of our own in a temporary directory, for machines whose server is not running. */
async function startTemporaryPostgres() {
	const bin = PG_BIN_DIRS.find((dir) => existsSync(join(dir, "initdb")));
	if (!bin) throw new Error("Aucun PostgreSQL joignable sur localhost:5432, et initdb est introuvable.");
	const dir = mkdtempSync(join(tmpdir(), "mentazia-captures-pg-"));
	// PostgreSQL refuses to run as root: the cluster then belongs to the postgres account.
	const asRoot = process.getuid?.() === 0;
	if (asRoot) chownSync(dir, Number(execFileSync("id", ["-u", "postgres"]).toString()), 0);
	const exec = (tool, args) =>
		asRoot
			? execFileSync("runuser", ["-u", "postgres", "--", join(bin, tool), ...args], { stdio: "ignore" })
			: execFileSync(join(bin, tool), args, { stdio: "ignore" });
	exec("initdb", ["-D", join(dir, "data"), "-U", "postgres", "--auth=trust", "-E", "UTF8"]);
	const port = await freePort();
	exec("pg_ctl", [
		"-D",
		join(dir, "data"),
		"-o",
		`-p ${port} -k ${dir} -c listen_addresses=127.0.0.1`,
		"-l",
		join(dir, "log"),
		"-w",
		"start",
	]);
	cleanups.push(() => {
		exec("pg_ctl", ["-D", join(dir, "data"), "-m", "fast", "-w", "stop"]);
		rmSync(dir, { recursive: true, force: true });
	});
	log(`PostgreSQL temporaire sur le port ${port}`);
	return `postgres://postgres:postgres@127.0.0.1:${port}/postgres`;
}

async function createDatabase() {
	let admin = process.env.CAPTURES_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
	if (!(await canConnect(admin))) admin = await startTemporaryPostgres();
	const name = `mentazia_captures_${process.pid}_test`;
	const client = new pg.Client({ connectionString: admin });
	await client.connect();
	await client.query(`CREATE DATABASE ${name}`);
	await client.end();
	cleanups.push(async () => {
		const dropper = new pg.Client({ connectionString: admin });
		await dropper.connect();
		await dropper.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
		await dropper.end();
	});
	const url = new URL(admin);
	url.pathname = `/${name}`;
	return url.toString();
}

function prepareDatabase(databaseUrl) {
	const env = { ...process.env, DATABASE_URL: databaseUrl };
	log("migrations…");
	run("pnpm", ["-C", "packages/lib", "exec", "drizzle-kit", "migrate"], {
		env,
		stdio: ["ignore", "ignore", "inherit"],
	});
	log("données de démonstration…");
	run("pnpm", ["-C", "e2e", "exec", "tsx", "readme-seed.ts"], { env });
}

/** What the host's monitoring would have written on a healthy server (docs/exploitation/supervision.md). */
function writeInstanceState() {
	const dir = mkdtempSync(join(tmpdir(), "mentazia-captures-state-"));
	cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
	const appVersion = JSON.parse(readFileSync(join(WEB, "package.json"), "utf8")).version;
	const now = new Date();
	const ago = (hours) => new Date(now.getTime() - hours * 3_600_000).toISOString();
	const service = (name) => ({ id: `service.${name}`, status: "ok", label: `Service ${name}`, detail: "en marche" });
	writeFileSync(
		join(dir, "state.json"),
		JSON.stringify({
			schema: 1,
			generatedAt: ago(0.05),
			status: "ok",
			domain: "mentazia.example",
			version: { current: appVersion, available: null, runningSince: ago(72) },
			migrations: { applied: null, pending: 0 },
			backup: { lastOkAt: ago(5), verifiedAt: ago(29), verifyOk: true },
			certificates: [
				{ host: "mentazia.example", expiresAt: ago(-24 * 61), daysLeft: 61 },
				{ host: "app.mentazia.example", expiresAt: ago(-24 * 61), daysLeft: 61 },
			],
			disks: [{ mount: "/", usedPercent: 38, inodesPercent: 6 }],
			checks: ["caddy", "web", "worker", "postgres"].map(service),
			monitor: {
				scheduled: true,
				pingConfigured: true,
				lastPingAt: ago(0.05),
				lastPingCode: 200,
				alertingSince: null,
				notifiedAt: null,
			},
		}),
	);
	const item = (id, section, title, detail) => ({ id, section, status: "ok", title, detail, action: "" });
	writeFileSync(
		join(dir, "go-live-latest.json"),
		JSON.stringify({
			schema: 1,
			generatedAt: ago(30),
			report: "go-live-latest.md",
			counts: { ok: 4, todo: 0, blocker: 0 },
			items: [
				item("dns.https", "DNS et HTTPS", "HTTPS sur les deux domaines", "certificats valides"),
				item("app.health", "Application", "Santé de l’application", "/api/health répond 200"),
				item("mail.domain", "E-mails", "Domaine d’envoi vérifié", "SPF et DKIM en place"),
				item("backup.restore", "Sauvegardes et supervision", "Restauration testée", "dernière vérification réussie"),
			],
		}),
	);
	return dir;
}

async function waitFor(url, deadline, output) {
	while (Date.now() < deadline) {
		try {
			const response = await fetch(url, { redirect: "manual" });
			if (response.status < 500) return;
		} catch {
			// Not listening yet.
		}
		await sleep(500);
	}
	throw new Error(`Le site ne répond pas sur ${url}\n${output().slice(-3000)}`);
}

async function startServer(databaseUrl, secret) {
	const port = await freePort();
	const site = `http://localhost:${port}`;
	const app = `http://127.0.0.1:${port}`;
	// Placeholders only: no worker runs, so nothing calls these providers.
	const env = {
		PATH: process.env.PATH,
		HOME: process.env.HOME,
		NODE_ENV: "production",
		PORT: String(port),
		DATABASE_URL: databaseUrl,
		DEPLOYMENT_MODE: "cloud",
		PUBLIC_SITE_URL: site,
		APP_URL: app,
		VITE_APP_URL: app,
		BETTER_AUTH_SECRET: secret,
		ELMO_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
		DISABLE_TELEMETRY: "1",
		MENTAZIA_STATE_DIR: writeInstanceState(),
		SCRAPE_TARGETS:
			"chatgpt:cloro:online,google-ai-mode:cloro:online,google-ai-overview:cloro:online,gemini:cloro:online,claude:openrouter:anthropic/claude-haiku-5.5,mistral:openrouter:mistralai/mistral-medium-3.1,perplexity:openrouter:perplexity/sonar:online",
		CLORO_API_KEY: "captures-placeholder",
		OPENROUTER_API_KEY: "captures-placeholder",
		TYPESAFE_API_KEY: "stub",
		STRIPE_SECRET_KEY: "sk_test_captures_placeholder",
		STRIPE_WEBHOOK_SECRET: "whsec_captures_placeholder",
		RESEND_API_KEY: "re_captures_placeholder",
		RESEND_FROM_EMAIL: "Mentazia <no-reply@mentazia.example>",
		GOOGLE_CLIENT_ID: "captures-google-client-id",
		GOOGLE_CLIENT_SECRET: "captures-google-client-secret",
		CLOUD_SIGNUP_ALLOWLIST: DEMO_EMAIL,
		INTEGRATION_CHECKS_DISABLED: "1",
	};
	const child = spawn(process.execPath, [SERVER], { cwd: WEB, env, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	const collect = (chunk) => {
		output = (output + chunk).slice(-20_000);
	};
	child.stdout.on("data", collect);
	child.stderr.on("data", collect);
	cleanups.push(() => {
		if (child.exitCode === null) child.kill("SIGTERM");
	});
	await waitFor(`${site}/robots.txt`, Date.now() + STARTUP_TIMEOUT_MS, () => output);
	log(`application démarrée (PID ${child.pid}) sur le port ${port}`);
	return { site, app, output: () => output };
}

/** A session as after a password and TOTP sign-in: the row, its second-factor mark, and better-auth's signed cookie. */
async function demoSession(databaseUrl, secret) {
	const client = new pg.Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		const token = randomBytes(32).toString("hex");
		const sessionId = randomUUID();
		const { rows } = await client.query(`SELECT id FROM "user" WHERE email = $1`, [DEMO_EMAIL]);
		const userId = rows[0].id;
		await client.query(
			`INSERT INTO session (id, token, user_id, expires_at, created_at, updated_at)
			 VALUES ($1, $2, $3, NOW() + INTERVAL '1 day', NOW(), NOW())`,
			[sessionId, token, userId],
		);
		await client.query(`INSERT INTO mfa_sessions (session_id, user_id) VALUES ($1, $2)`, [sessionId, userId]);
		return `${token}.${createHmac("sha256", secret).update(token).digest("base64")}`;
	} finally {
		await client.end();
	}
}

async function launchBrowser() {
	const { chromium } = e2eRequire("@playwright/test");
	try {
		return await chromium.launch();
	} catch (error) {
		const fallback = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium"].find(
			(path) => path && existsSync(path),
		);
		if (!fallback)
			throw new Error(`Chromium introuvable (pnpm -C e2e exec playwright install chromium) : ${error.message}`);
		return chromium.launch({ executablePath: fallback });
	}
}

/** Waits for the data: no loading skeleton or spinner left on screen. */
async function settle(page) {
	await page.waitForLoadState("networkidle", { timeout: PAGE_TIMEOUT_MS }).catch(() => {});
	await page
		.waitForFunction(
			() => !document.querySelector('[data-slot="skeleton"], .animate-pulse, .animate-spin, [aria-busy="true"]'),
			undefined,
			{ timeout: PAGE_TIMEOUT_MS },
		)
		.catch(() => log("  (un indicateur de chargement est resté affiché)"));
	await page.evaluate(() => document.fonts.ready);
	await sleep(SETTLE_MS);
}

function optimize(file) {
	if (commandExists("pngquant"))
		run("pngquant", ["--force", "--skip-if-larger", "--quality=70-95", "--output", file, file]);
	else if (commandExists("python3")) {
		try {
			execFileSync("python3", [
				"-I",
				"-c",
				"import sys;from PIL import Image;im=Image.open(sys.argv[1]).convert('RGB');im.quantize(256,method=Image.Quantize.MEDIANCUT).save(sys.argv[1])",
				file,
			]);
		} catch {
			log("  Pillow absent : image laissée telle quelle");
		}
	}
	if (commandExists("oxipng")) run("oxipng", ["-q", "-o", "3", file]);
	return statSync(file).size;
}

async function capture(browser, server, cookie, pages) {
	const context = await browser.newContext({
		viewport: VIEWPORT,
		locale: "fr-FR",
		timezoneId: "Africa/Abidjan",
		colorScheme: "light",
		// Abidjan, as the demo brand: the mobile money page suggests the visitor’s country.
		extraHTTPHeaders: { "cf-ipcountry": "CI" },
	});
	const host = (url) => new URL(url).hostname;
	await context.addCookies([
		{ name: "mentazia_locale", value: "fr", domain: host(server.site), path: "/" },
		{ name: "mentazia_locale", value: "fr", domain: host(server.app), path: "/" },
		{
			name: "better-auth.session_token",
			value: cookie,
			domain: host(server.app),
			path: "/",
			httpOnly: true,
			sameSite: "Lax",
		},
	]);
	// The cookie banner opens for every new visitor of a hosted deployment: these show a visitor who has answered.
	await context.addInitScript(() => {
		window.localStorage.setItem(
			"elmo.cookie-consent",
			JSON.stringify({ version: 1, analytics: false, marketing: false, at: "2026-01-01T00:00:00.000Z" }),
		);
	});
	const page = await context.newPage();
	const results = [];
	for (const entry of pages) {
		const url = `${entry.site ? server.site : server.app}${entry.path}`;
		const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS });
		await settle(page);
		const file = join(OUT, `${entry.name}.png`);
		await page.screenshot({ path: file });
		const bytes = optimize(file);
		const landed = new URL(page.url()).pathname;
		log(
			`${entry.name}.png  ${response?.status()}  ${landed}  ${Math.round(bytes / 1024)} Ko${bytes > MAX_BYTES ? "  (plus de 300 Ko)" : ""}`,
		);
		results.push({
			file: `${entry.name}.png`,
			page: entry.title,
			path: entry.path,
			status: response?.status() ?? null,
			landed,
		});
	}
	await context.close();
	return results;
}

async function main() {
	const only = arg("only")?.split(",");
	const pages = only ? PAGES.filter((page) => only.includes(page.name)) : PAGES;
	if (pages.length === 0)
		throw new Error(`Aucune page ne s’appelle ${only}. Pages : ${PAGES.map((p) => p.name).join(", ")}`);
	await ensureBuild();
	const databaseUrl = await createDatabase();
	prepareDatabase(databaseUrl);
	const secret = randomBytes(32).toString("base64url");
	const server = await startServer(databaseUrl, secret);
	const cookie = await demoSession(databaseUrl, secret);
	const browser = await launchBrowser();
	cleanups.push(() => browser.close());
	mkdirSync(OUT, { recursive: true });
	const results = await capture(browser, server, cookie, pages);
	const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT }).toString().trim();
	const date = new Date().toISOString();
	const manifestPath = join(OUT, "manifest.json");
	const previous = existsSync(manifestPath) && only ? JSON.parse(readFileSync(manifestPath, "utf8")).captures : [];
	const captures = PAGES.map((entry) => {
		const fresh = results.find((result) => result.file === `${entry.name}.png`);
		return fresh ? { ...fresh, date, commit } : previous.find((old) => old.file === `${entry.name}.png`);
	}).filter(Boolean);
	writeFileSync(manifestPath, `${JSON.stringify({ generatedBy: "pnpm readme:captures", captures }, null, "\t")}\n`);
	const redirected = results.filter((result) => result.landed !== result.path.split("?")[0]);
	if (redirected.length) log(`pages redirigées : ${redirected.map((r) => `${r.file} → ${r.landed}`).join(", ")}`);
}

async function cleanup() {
	for (const step of cleanups.reverse()) {
		try {
			await step();
		} catch (error) {
			console.error(`[captures] nettoyage : ${error.message}`);
		}
	}
	cleanups.length = 0;
}

for (const signal of ["SIGINT", "SIGTERM"]) {
	process.on(signal, async () => {
		await cleanup();
		process.exit(130);
	});
}

main()
	.then(cleanup)
	.catch(async (error) => {
		console.error(`[captures] ${error.stack ?? error}`);
		await cleanup();
		process.exit(1);
	});
