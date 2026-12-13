/**
 * Static and headless sites kept in a GitHub repository (Next.js, Astro, Hugo,
 * Jekyll…): Mentazia never pushes to a branch someone uses. Each change is one
 * commit on a branch of its own and a pull request the customer reviews and
 * merges; the change follows the pull request (open, merged, closed). An undo
 * closes an open pull request, or opens one that puts the files back once merged.
 */

import { createHash } from "node:crypto";
import { tl } from "@workspace/i18n";
import { z } from "zod";
import { ApplyError } from "../apply/errors";
import type { ChangeLine, DriverContext, DriverUndone } from "../apply/registry";
import type { ValidAsset } from "../apply/validate";
import type { Verification } from "../apply/verify";
import { faqJsonLd } from "../content/markdown";
import type { ConnectorCapabilities } from "../db/schema-cms";
import { hostInDomain } from "../search-engines/site-verification";
import { maskSecret } from "../secret-box";
import { faqTitle, slugify } from "./content";
import type { ConnectorDefinition, ConnectorSession } from "./core";
import {
	errorDetail,
	HTTP,
	isOk,
	JSON_INDENT,
	type JsonReply,
	list,
	MAX_WAIT_MS,
	realSleep,
	record,
	refusal,
	request,
	retryAfterMs,
	series,
	text,
} from "./http";

const API = "https://api.github.com";
const API_VERSION = "2022-11-28";
const SHORT = 8;
const SECONDARY_WAIT_MS = 60_000;
const MS_PER_SECOND = 1000;
// GitHub's wording for its secondary rate limit. Matches "You have exceeded a secondary rate limit"; rejects "Resource not accessible".
// https://regex101.com/?flavor=javascript&regex=secondary%20rate%20limit&flags=i&testString=You%20have%20exceeded%20a%20secondary%20rate%20limit%0AResource%20not%20accessible
const SECONDARY_LIMIT = /secondary rate limit/i;
const FILE_MODE = "100644";
const SHA_CHARS = 40;
const ZERO_SHA = "0".repeat(SHA_CHARS);
const MIN_TOKEN_CHARS = 20;
const BASE36 = 36;
// An owner or repository name. Matches "acme", "acme-site.github.io"; rejects "../x", "a/b".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9_.-%5D%7B1%2C100%7D%24&flags=gm&testString=acme%0Aacme-site.github.io%0A..%2Fx%0Aa%2Fb
const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
// A folder inside the repository, possibly empty for the root. Matches "public", "src/content/faq", ""; rejects "../etc", "/abs", "a//b".
// https://regex101.com/?flavor=javascript&regex=%5E(%3F%3A%5BA-Za-z0-9_-%5D%5BA-Za-z0-9._-%5D*(%3F%3A%5C%2F%5BA-Za-z0-9_-%5D%5BA-Za-z0-9._-%5D*)*)%3F%24&flags=gm&testString=public%0Asrc%2Fcontent%2Ffaq%0A..%2Fetc%0A%2Fabs%0Aa%2F%2Fb
const FOLDER = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*)?$/;
// A branch name we accept. Matches "main", "release/2027"; rejects "a..b", "-x", "a b".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9_%5D%5BA-Za-z0-9._%2F-%5D%7B0%2C99%7D%24&flags=gm&testString=main%0Arelease%2F2027%0A-x%0Aa%20b
const BRANCH = /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,99}$/;
const DOUBLE_DOT = "..";

const folder = z
	.string()
	.trim()
	.regex(FOLDER)
	.refine((value) => !value.includes(DOUBLE_DOT));

const settingsSchema = z.object({
	owner: z.string().regex(NAME),
	repo: z.string().regex(NAME),
	baseBranch: z.string().regex(BRANCH).optional(),
	contentDir: folder.default("content"),
	publicDir: folder.default("public"),
	dataDir: folder.default("data"),
	format: z.enum(["md", "mdx"]).default("md"),
	publishAllowed: z.literal(false).default(false),
});
const credentialsSchema = z.object({ token: z.string().min(MIN_TOKEN_CHARS) });

export type GitHubSettings = z.infer<typeof settingsSchema>;
export type GitHubCredentials = z.infer<typeof credentialsSchema>;
type Session = ConnectorSession<GitHubSettings, GitHubCredentials>;
type AssetOf<K extends ValidAsset["kind"]> = Extract<ValidAsset, { kind: K }>;

/** Folders per framework, as their docs place static files and content. */
export const GITHUB_PRESETS = {
	next: { contentDir: "content", publicDir: "public", dataDir: "data", format: "mdx" },
	astro: { contentDir: "src/content/pages", publicDir: "public", dataDir: "src/data", format: "md" },
	hugo: { contentDir: "content", publicDir: "static", dataDir: "data", format: "md" },
	jekyll: { contentDir: "_pages", publicDir: "", dataDir: "_data", format: "md" },
	eleventy: { contentDir: "src", publicDir: "src", dataDir: "src/_data", format: "md" },
} as const;

interface Call {
	readonly status: number;
	readonly json: unknown;
	readonly headers: Headers;
}

function replyOf(call: Call) {
	return { status: call.status, headers: call.headers, text: "", json: call.json };
}

/**
 * How long GitHub asks us to wait, or null when the answer is not a rate limit.
 * Primary limit: 403/429 with x-ratelimit-remaining 0, until x-ratelimit-reset.
 * Secondary limit: 403/429 with retry-after, or its message alone, then at least
 * a minute, as GitHub's REST documentation says.
 */
export function rateLimitWait(reply: JsonReply, now: number): number | null {
	const remaining = reply.headers.get("x-ratelimit-remaining");
	const retryAfter = reply.headers.get("retry-after");
	const secondary = SECONDARY_LIMIT.test(errorDetail(reply.json) ?? "");
	const limited =
		reply.status === HTTP.tooMany ||
		(reply.status === HTTP.forbidden && (remaining === "0" || retryAfter !== null || secondary));
	if (!limited) return null;
	if (retryAfter !== null) return retryAfterMs(reply.headers, SECONDARY_WAIT_MS, now);
	const reset = Number(reply.headers.get("x-ratelimit-reset"));
	if (remaining === "0" && Number.isFinite(reset) && reset > 0) return Math.max(0, reset * MS_PER_SECOND - now);
	return SECONDARY_WAIT_MS;
}

/** A call that returns the refusal instead of throwing, for the permission probes and expected 404/422. */
async function githubRaw(
	session: Session,
	method: "GET" | "POST" | "PATCH" | "DELETE",
	path: string,
	body?: unknown,
	retried = false,
): Promise<Call> {
	const reply = await request(
		new URL(`${API}${path}`),
		{
			method,
			headers: {
				authorization: `Bearer ${session.credentials.token}`,
				accept: "application/vnd.github+json",
				"x-github-api-version": API_VERSION,
				...(body === undefined ? {} : { "content-type": "application/json" }),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		},
		session.http,
	);
	const wait = rateLimitWait(reply, session.now());
	if (wait !== null) {
		if (retried || wait > MAX_WAIT_MS) throw new ApplyError("connector-throttled");
		await (session.http.sleep ?? realSleep)(wait);
		return githubRaw(session, method, path, body, true);
	}
	return { status: reply.status, json: reply.json, headers: reply.headers };
}

async function github(
	session: Session,
	method: "GET" | "POST" | "PATCH" | "DELETE",
	path: string,
	body?: unknown,
): Promise<Record<string, unknown>> {
	const call = await githubRaw(session, method, path, body);
	if (call.status === HTTP.notFound) throw new ApplyError("not-found", { detail: path });
	if (!isOk(replyOf(call))) throw refusal(replyOf(call));
	return record(call.json);
}

function repoPath(session: Session): string {
	return `/repos/${session.settings.owner}/${session.settings.repo}`;
}

async function baseBranch(session: Session): Promise<string> {
	if (session.settings.baseBranch) return session.settings.baseBranch;
	return text((await github(session, "GET", repoPath(session))).default_branch) || "main";
}

function joinPath(dir: string, name: string): string {
	return dir ? `${dir}/${name}` : name;
}

function encodePath(path: string): string {
	return path.split("/").map(encodeURIComponent).join("/");
}

async function currentFile(
	session: Session,
	path: string,
	ref: string,
): Promise<{ sha: string; content: string } | null> {
	const call = await githubRaw(
		session,
		"GET",
		`${repoPath(session)}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`,
	);
	if (call.status === HTTP.notFound) return null;
	if (!isOk(replyOf(call))) throw refusal(replyOf(call));
	const file = record(call.json);
	const encoded = text(file.content);
	return { sha: text(file.sha), content: encoded ? Buffer.from(encoded, "base64").toString("utf8") : "" };
}

/* ---------- Files of an asset ---------- */

interface FileChange {
	readonly path: string;
	readonly content: string;
}

function frontmatter(fields: Record<string, string | undefined>): string {
	const lines = Object.entries(fields)
		.filter((entry): entry is [string, string] => Boolean(entry[1]))
		.map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
	return `---\n${lines.join("\n")}\n---\n\n`;
}

function jsonFile(json: unknown): string {
	return `${JSON.stringify(json, null, JSON_INDENT)}\n`;
}

function shortId(assetId: string): string {
	return assetId.replaceAll("-", "").slice(0, SHORT);
}

function robotsWith(current: string, asset: AssetOf<"robots-rules">): string {
	const named = new Set(
		current
			.split("\n")
			.filter((line) => line.toLowerCase().startsWith("user-agent:"))
			.map((line) =>
				line
					.slice(line.indexOf(":") + 1)
					.trim()
					.toLowerCase(),
			),
	);
	const blocks = [
		...asset.payload.allow
			.filter((agent) => !named.has(agent.toLowerCase()))
			.map((agent) => `User-agent: ${agent}\nAllow: /`),
		...asset.payload.disallow
			.filter((agent) => !named.has(agent.toLowerCase()))
			.map((agent) => `User-agent: ${agent}\nDisallow: /`),
	];
	if (!blocks.length) return current;
	return `${current.trimEnd()}${current.trim() ? "\n\n" : ""}${blocks.join("\n\n")}\n`;
}

type FileBuilder<K extends ValidAsset["kind"]> = (
	asset: AssetOf<K>,
	session: Session,
	ctx: DriverContext,
	base: string,
) => Promise<FileChange[]>;

const FILES: { readonly [K in ValidAsset["kind"]]?: FileBuilder<K> } = {
	"llms-txt": async (asset, session) => [
		{ path: joinPath(session.settings.publicDir, "llms.txt"), content: asset.payload.content },
	],
	"robots-rules": async (asset, session, _ctx, base) => {
		const path = joinPath(session.settings.publicDir, "robots.txt");
		const current = (await currentFile(session, path, base))?.content ?? "";
		return [{ path, content: robotsWith(current, asset) }];
	},
	file: async (asset, session) => [
		{ path: joinPath(session.settings.publicDir, asset.payload.filename), content: asset.payload.content },
	],
	jsonld: async (asset, session, ctx) => {
		const name = `${slugify(String(asset.payload.json["@type"] ?? "schema"))}-${shortId(ctx.assetId)}.json`;
		return [{ path: joinPath(session.settings.dataDir, `jsonld/${name}`), content: jsonFile(asset.payload.json) }];
	},
	"local-business": async (asset, session) => [
		{ path: joinPath(session.settings.dataDir, "jsonld/local-business.json"), content: jsonFile(asset.payload.json) },
	],
	page: async (asset, session) => {
		const slug = slugify(asset.payload.slug);
		const page = {
			path: joinPath(session.settings.contentDir, `${slug}.${session.settings.format}`),
			content: `${frontmatter({ title: asset.payload.title, description: asset.payload.metaDescription, slug })}${asset.payload.markdown.trim()}\n`,
		};
		const jsonld = asset.payload.jsonld?.length
			? [{ path: joinPath(session.settings.dataDir, `jsonld/${slug}.json`), content: jsonFile(asset.payload.jsonld) }]
			: [];
		return [page, ...jsonld];
	},
	faq: async (asset, session) => {
		const title = faqTitle(asset);
		const slug = slugify(title);
		const body = asset.payload.items.map((item) => `## ${item.question}\n\n${item.answer.trim()}`).join("\n\n");
		return [
			{
				path: joinPath(session.settings.contentDir, `${slug}.${session.settings.format}`),
				content: `${frontmatter({ title, slug })}${body}\n`,
			},
			{
				path: joinPath(session.settings.dataDir, `jsonld/${slug}.json`),
				content: jsonFile(faqJsonLd(asset.payload.items)),
			},
		];
	},
};

function filesFor(asset: ValidAsset, session: Session, ctx: DriverContext, base: string): Promise<FileChange[]> {
	// Each builder reads only its own kind; the Record keeps them paired.
	const build = FILES[asset.kind] as FileBuilder<ValidAsset["kind"]> | undefined;
	if (!build) throw new ApplyError("unsupported");
	return build(asset as never, session, ctx, base);
}

/* ---------- Pull requests ---------- */

interface FileBefore {
	readonly path: string;
	readonly previousSha: string | null;
	readonly previous: string | null;
}

interface PullRequest {
	readonly number: number;
	readonly url: string;
	readonly branch: string;
}

async function before(session: Session, files: readonly FileChange[], base: string): Promise<FileBefore[]> {
	return series(files, async (file) => {
		const current = await currentFile(session, file.path, base);
		return { path: file.path, previousSha: current?.sha ?? null, previous: current?.content ?? null };
	});
}

async function headCommit(session: Session, branch: string): Promise<{ commit: string; tree: string }> {
	const ref = await github(session, "GET", `${repoPath(session)}/git/ref/heads/${encodePath(branch)}`);
	const commit = text(record(ref.object).sha);
	const data = await github(session, "GET", `${repoPath(session)}/git/commits/${commit}`);
	return { commit, tree: text(record(data.tree).sha) };
}

async function existingPull(session: Session, branch: string): Promise<PullRequest | null> {
	const head = encodeURIComponent(`${session.settings.owner}:${branch}`);
	const call = await githubRaw(session, "GET", `${repoPath(session)}/pulls?state=open&head=${head}`);
	const found = list(call.json)[0];
	return found ? { number: Number(found.number), url: text(found.html_url), branch } : null;
}

async function openPull(
	session: Session,
	input: { base: string; branch: string; message: string; body: string; tree: Record<string, unknown>[] },
): Promise<PullRequest> {
	const head = await headCommit(session, input.base);
	const tree = await github(session, "POST", `${repoPath(session)}/git/trees`, {
		base_tree: head.tree,
		tree: input.tree,
	});
	const commit = await github(session, "POST", `${repoPath(session)}/git/commits`, {
		message: input.message,
		tree: text(tree.sha),
		parents: [head.commit],
	});
	const ref = await githubRaw(session, "POST", `${repoPath(session)}/git/refs`, {
		ref: `refs/heads/${input.branch}`,
		sha: text(commit.sha),
	});
	if (ref.status === HTTP.unprocessable) {
		const open = await existingPull(session, input.branch);
		if (open) return open;
		throw new ApplyError("connector-conflict", { detail: input.branch });
	}
	if (!isOk(replyOf(ref))) throw refusal(replyOf(ref));
	const pull = await github(session, "POST", `${repoPath(session)}/pulls`, {
		title: input.message,
		head: input.branch,
		base: input.base,
		body: input.body,
		maintainer_can_modify: true,
	});
	return { number: Number(pull.number), url: text(pull.html_url), branch: input.branch };
}

function pullBody(asset: ValidAsset, files: readonly FileChange[]): string {
	const list = files.map((file) => `- \`${file.path}\``).join("\n");
	const jsonld = files.some((file) => file.path.includes("/jsonld/"))
		? tl(
				'\n\nLes fichiers JSON-LD sont à inclure dans le <head> des pages concernées par votre gabarit (balise script type="application/ld+json").',
				'\n\nInclude the JSON-LD files in the <head> of the pages they describe from your template (script tag type="application/ld+json").',
			)
		: "";
	return `${tl("Proposé par Mentazia (Kit GEO)", "Proposed by Mentazia (GEO kit)")} — ${asset.kind}\n\n${list}${jsonld}\n\n${tl(
		"Relisez puis fusionnez : rien n’est publié tant que cette demande n’est pas fusionnée.",
		"Review, then merge: nothing goes live until this pull request is merged.",
	)}`;
}

/* ---------- Undo state, verification ---------- */

interface UndoState {
	readonly base: string;
	readonly branch: string;
	readonly number: number;
	readonly url: string;
	readonly files: readonly FileBefore[];
	/** The pull request that puts the files back, once the change was merged and then undone. */
	readonly revert: PullRequest | null;
}

function pullOf(value: unknown): PullRequest | null {
	const pull = record(value);
	const number = Number(pull.number);
	return Number.isInteger(number) && number > 0 ? { number, url: text(pull.url), branch: text(pull.branch) } : null;
}

function undoState(value: Record<string, unknown>): UndoState {
	return {
		base: text(value.base),
		branch: text(value.branch),
		number: Number(value.number),
		url: text(value.url),
		revert: pullOf(value.revert),
		files: list(value.files).map((file) => ({
			path: text(file.path),
			previousSha: typeof file.previousSha === "string" ? file.previousSha : null,
			previous: typeof file.previous === "string" ? file.previous : null,
		})),
	};
}

type PullState = "open" | "merged" | "closed";

async function pullState(session: Session, number: number): Promise<PullState> {
	const pull = await github(session, "GET", `${repoPath(session)}/pulls/${number}`);
	if (pull.merged === true || typeof pull.merged_at === "string") return "merged";
	return pull.state === "open" ? "open" : "closed";
}

async function revertPull(session: Session, state: UndoState, assetId: string): Promise<PullRequest> {
	return openPull(session, {
		base: state.base,
		branch: `mentazia/revert-${shortId(assetId)}-${Date.now().toString(BASE36)}`,
		message: tl(`Mentazia : annuler la demande #${state.number}`, `Mentazia: undo pull request #${state.number}`),
		body: tl(
			`Remet les fichiers tels qu’ils étaient avant la demande #${state.number}.`,
			`Puts the files back as they were before pull request #${state.number}.`,
		),
		tree: state.files.map((file) => ({ path: file.path, mode: FILE_MODE, type: "blob", sha: file.previousSha })),
	});
}

const CONTENT_KINDS: ReadonlySet<string> = new Set(["page", "faq", "jsonld", "local-business", "file"]);

function pullVerification(state: PullState, undo: UndoState, kind: string, now: Date): Verification | null {
	const checkedAt = now.toISOString();
	const label = tl(`Demande de fusion #${undo.number}`, `Pull request #${undo.number}`);
	if (state === "open") {
		return {
			status: "skipped",
			url: undo.url,
			checks: [{ label, ok: false }],
			note: tl(
				"En attente de fusion : rien n’est encore sur le site.",
				"Waiting to be merged: nothing is on the site yet.",
			),
			checkedAt,
		};
	}
	if (state === "closed") {
		return {
			status: "missing",
			url: undo.url,
			checks: [{ label, ok: false }],
			note: tl("Fermée sans fusion.", "Closed without merging."),
			checkedAt,
		};
	}
	if (!CONTENT_KINDS.has(kind)) return null;
	return {
		status: "ok",
		url: undo.url,
		checks: [{ label, ok: true }],
		note: tl(
			"Fusionnée : le site l’affiche après son prochain déploiement.",
			"Merged: the site shows it after its next deploy.",
		),
		checkedAt,
	};
}

function revertVerification(state: PullState, revert: PullRequest, now: Date): Verification {
	const label = tl(`Demande d’annulation #${revert.number}`, `Undo pull request #${revert.number}`);
	const merged = state === "merged";
	return {
		status: merged ? "missing" : "skipped",
		url: revert.url,
		checks: [{ label, ok: merged }],
		note: merged
			? tl("Annulation fusionnée : la modification est retirée.", "Undo merged: the change is taken off.")
			: UNDO_PENDING_NOTE(),
		checkedAt: now.toISOString(),
	};
}

const UNDO_PENDING_NOTE = (): string =>
	tl(
		"Annulation en attente de fusion : la modification reste sur le site tant que la demande d’annulation n’est pas fusionnée.",
		"Undo waiting to be merged: the change stays on the site until the undo pull request is merged.",
	);

async function closePull(session: Session, pull: PullRequest): Promise<ChangeLine> {
	await github(session, "PATCH", `${repoPath(session)}/pulls/${pull.number}`, { state: "closed" });
	await githubRaw(session, "DELETE", `${repoPath(session)}/git/refs/heads/${encodePath(pull.branch)}`);
	return {
		label: tl(`Demande #${pull.number}`, `Pull request #${pull.number}`),
		before: tl("Ouverte", "Open"),
		after: tl("Fermée", "Closed"),
	};
}

/**
 * Undoes a change: an open pull request is closed; a merged one gets a pull
 * request that puts the files back, and the undo waits until it is merged.
 */
async function undoGitHub(session: Session, value: Record<string, unknown>, assetId: string): Promise<DriverUndone> {
	const state = undoState(value);
	if (state.revert) {
		const revertState = await pullState(session, state.revert.number);
		if (revertState === "merged") return { changes: [] };
		if (revertState === "open") {
			return { changes: [], pending: { undo: value, link: state.revert.url, note: UNDO_PENDING_NOTE() } };
		}
	}
	const current = await pullState(session, state.number);
	if (current === "open") return { changes: [await closePull(session, state)] };
	if (current === "closed") return { changes: [] };
	const revert = await revertPull(session, state, assetId);
	return {
		changes: [{ label: tl("Demande d’annulation", "Undo pull request"), before: state.url, after: revert.url }],
		pending: { undo: { ...value, revert }, link: revert.url, note: UNDO_PENDING_NOTE() },
	};
}

/** Whether the change is off the site: closed without merging, or its undo merged. */
async function goneFromSite(session: Session, value: Record<string, unknown>): Promise<boolean> {
	const state = undoState(value);
	if (state.revert && (await pullState(session, state.revert.number)) === "merged") return true;
	return (await pullState(session, state.number)) === "closed";
}

/* ---------- Test ---------- */

/** Write access without writing: a ref to a commit that cannot exist is refused as invalid (422) only when we may write. */
async function probe(session: Session, path: string, body: unknown): Promise<{ ok: boolean; detail?: string }> {
	const call = await githubRaw(session, "POST", `${repoPath(session)}${path}`, body);
	if (call.status === HTTP.unprocessable) return { ok: true };
	return { ok: false, detail: call.headers.get("x-accepted-github-permissions") ?? `HTTP ${call.status}` };
}

async function testGitHub(session: Session): Promise<ConnectorCapabilities> {
	const repo = await github(session, "GET", repoPath(session));
	const base = session.settings.baseBranch ?? text(repo.default_branch);
	const branch = await githubRaw(session, "GET", `${repoPath(session)}/branches/${encodePath(base)}`);
	const contents = await probe(session, "/git/refs", {
		ref: `refs/heads/mentazia-check-${Date.now().toString(BASE36)}`,
		sha: ZERO_SHA,
	});
	const pulls = await probe(session, "/pulls", {
		title: "Mentazia permission check",
		head: `mentazia-missing-${Date.now().toString(BASE36)}`,
		base,
	});
	const homepage = text(repo.homepage);
	const host = URL.canParse(homepage) ? new URL(homepage).hostname : "";
	return {
		name: text(repo.full_name),
		url: text(repo.html_url),
		scopes: [],
		checks: [
			{ key: "domain", ok: !host || hostInDomain(host, session.domain), detail: host || undefined },
			{ key: "branch", ok: isOk(replyOf(branch)), detail: base },
			{ key: "archived", ok: repo.archived !== true },
			{ key: "contents", ...contents },
			{ key: "pulls", ...pulls },
		],
	};
}

export const githubConnector: ConnectorDefinition<GitHubSettings, GitHubCredentials> = {
	platform: "github",
	settingsSchema,
	credentialsSchema,
	publishable: false,
	hint: (credentials) => maskSecret(credentials.token),
	test: testGitHub,
	supports: (asset) => Boolean(FILES[asset.kind]) && !(asset.kind === "faq" && asset.payload.url),
	preview: async (session, asset, ctx) => {
		const base = await baseBranch(session);
		const files = await filesFor(asset, session, ctx, base);
		const was = await before(session, files, base);
		return files.map(
			(file, index): ChangeLine => ({ label: file.path, before: was[index]?.previous ?? null, after: file.content }),
		);
	},
	apply: async (session, asset, ctx) => {
		const base = await baseBranch(session);
		const files = await filesFor(asset, session, ctx, base);
		const was = await before(session, files, base);
		const digest = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, SHORT);
		const pull = await openPull(session, {
			base,
			branch: `mentazia/${asset.kind}-${shortId(ctx.assetId)}-${digest}`,
			message: tl(
				`Mentazia : ${files.map((file) => file.path).join(", ")}`,
				`Mentazia: ${files.map((file) => file.path).join(", ")}`,
			),
			body: pullBody(asset, files),
			tree: files.map((file) => ({ path: file.path, mode: FILE_MODE, type: "blob", content: file.content })),
		});
		return {
			status: "pending",
			link: pull.url,
			note: tl(`Demande de fusion #${pull.number} ouverte.`, `Pull request #${pull.number} opened.`),
			changes: files.map((file, index) => ({
				label: file.path,
				before: was[index]?.previous ?? null,
				after: file.content,
			})),
			undo: { base, branch: pull.branch, number: pull.number, url: pull.url, files: was },
		};
	},
	undo: (session, undo, ctx) => undoGitHub(session, undo, ctx.assetId),
	// A new version opens its own pull request: an open one it replaces is closed, a merged one stays as the base.
	supersede: async (session, undo) => {
		const state = undoState(undo);
		const pending = [state.revert, state].filter((pull): pull is PullRequest => pull !== null);
		await series(pending, async (pull) => {
			if ((await pullState(session, pull.number)) === "open") await closePull(session, pull);
		});
	},
	verify: async (session, asset, undo, ctx) => {
		const state = undoState(undo);
		const now = new Date((ctx.now ?? Date.now)());
		if (state.revert) {
			const revertState = await pullState(session, state.revert.number);
			if (revertState !== "closed") return revertVerification(revertState, state.revert, now);
		}
		return pullVerification(await pullState(session, state.number), state, asset.kind, now);
	},
	gone: async (session, applied) => {
		const states = await series(applied, async ({ assetId, undo }) => ({
			assetId,
			gone: await goneFromSite(session, undo),
		}));
		return states.filter((item) => item.gone).map((item) => item.assetId);
	},
};
