/**
 * Ghost through its Admin API with an integration's key ("id:secret"): each
 * request carries a fresh five-minute JWT (HS256, aud /admin/). New posts and
 * pages are drafts unless publishing is allowed and confirmed; SEO title and
 * description go in meta_title / meta_description; JSON-LD goes in a post's or
 * page's own code injection, between markers so an undo removes only ours.
 * Integrations cannot change site-wide settings, so site JSON-LD stays manual.
 */

import { createHmac } from "node:crypto";
import { tl } from "@workspace/i18n";
import { z } from "zod";
import { ApplyError } from "../apply/errors";
import type { ChangeLine, DriverApplied, DriverContext } from "../apply/registry";
import type { ValidAsset } from "../apply/validate";
import type { ConnectorCapabilities } from "../db/schema-cms";
import { hostInDomain } from "../search-engines/site-verification";
import {
	faqHtml,
	faqSchema,
	faqTitle,
	jsonLdTag,
	pageHtml,
	pageJsonLd,
	pathOf,
	slugify,
	withBlock,
	withoutBlock,
} from "./content";
import type { ConnectorDefinition, ConnectorSession } from "./core";
import { HTTP, isOk, list, record, refusal, request, series, text } from "./http";

export const GHOST_ACCEPT_VERSION = "v5.0";
const TOKEN_LIFETIME_SECONDS = 300;
const MS_PER_SECOND = 1000;
// An Admin API key: a 24-hex id, a colon, a 64-hex secret. Matches "6489…:a1b2…"; rejects "id:secret", a Content API key.
// https://regex101.com/?flavor=javascript&regex=%5E%5Ba-f0-9%5D%7B24%7D%3A%5Ba-f0-9%5D%7B64%7D%24&flags=gm&testString=64899b2d1a2b3c4d5e6f7a8b%3Aa1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90%0Aid%3Asecret
export const GHOST_ADMIN_KEY = /^[a-f0-9]{24}:[a-f0-9]{64}$/;
// The last segment of a post's path, its slug. Matches "launch" in "/blog/launch"; rejects "/".
// https://regex101.com/?flavor=javascript&regex=%5B%5E%2F%5D%2B%24&flags=gm&testString=%2Fblog%2Flaunch%0A%2F
const LAST_SEGMENT = /[^/]+$/;
// The admin part of a Ghost address, to find the API beside it. Matches "/ghost/" and "/ghost/#/site"; leaves "/blog".
// https://regex101.com/?flavor=javascript&regex=%5C%2Fghost%5C%2F%3F.*%24&flags=gm&testString=%2Fblog%2Fghost%2F%23%2Fsite%0A%2Fblog
const ADMIN_SUFFIX = /\/ghost\/?.*$/;
// Slashes ending a path. Matches the "/" of "/blog/"; leaves "/blog".
// https://regex101.com/?flavor=javascript&regex=%5C%2F%2B%24&flags=gm&testString=%2Fblog%2F%0A%2Fblog
const TRAILING_SLASHES = /\/+$/;
const HINT_CHARS = 4;

const settingsSchema = z.object({
	adminUrl: z
		.string()
		.url()
		.refine((value) => value.startsWith("https://"), "https"),
	publishAllowed: z.boolean().default(false),
});
const credentialsSchema = z.object({ key: z.string().regex(GHOST_ADMIN_KEY) });

export type GhostSettings = z.infer<typeof settingsSchema>;
export type GhostCredentials = z.infer<typeof credentialsSchema>;
type Session = ConnectorSession<GhostSettings, GhostCredentials>;
type AssetOf<K extends ValidAsset["kind"]> = Extract<ValidAsset, { kind: K }>;
type Resource = "posts" | "pages";

function base64url(value: string | Buffer): string {
	return Buffer.from(value).toString("base64url");
}

/** Ghost's Admin token: HS256 over the key's hex-decoded secret, kid = key id, valid five minutes. */
export function ghostToken(key: string, now = Date.now()): string {
	const [id = "", secret = ""] = key.split(":");
	const iat = Math.floor(now / MS_PER_SECOND);
	const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT", kid: id }));
	const payload = base64url(JSON.stringify({ iat, exp: iat + TOKEN_LIFETIME_SECONDS, aud: "/admin/" }));
	const signature = createHmac("sha256", Buffer.from(secret, "hex")).update(`${header}.${payload}`).digest("base64url");
	return `${header}.${payload}.${signature}`;
}

/** "https://blog.acme.com/ghost/" or "https://acme.ghost.io" → the origin and subdirectory the API lives under. */
export function ghostApiBase(adminUrl: string): string {
	const url = new URL(adminUrl);
	const path = url.pathname.replace(ADMIN_SUFFIX, "").replace(TRAILING_SLASHES, "");
	return `${url.origin}${path}/ghost/api/admin/`;
}

async function ghostCall(
	session: Session,
	method: "GET" | "POST" | "PUT" | "DELETE",
	path: string,
	body?: unknown,
): Promise<Record<string, unknown>> {
	const reply = await request(
		new URL(path, ghostApiBase(session.settings.adminUrl)),
		{
			method,
			headers: {
				authorization: `Ghost ${ghostToken(session.credentials.key, session.now())}`,
				"accept-version": GHOST_ACCEPT_VERSION,
				accept: "application/json",
				...(body === undefined ? {} : { "content-type": "application/json" }),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		},
		session.http,
	);
	if (reply.status === HTTP.notFound) throw new ApplyError("not-found", { detail: path });
	if (!isOk(reply)) throw refusal(reply);
	return record(reply.json);
}

interface Post {
	readonly resource: Resource;
	readonly id: string;
	readonly url: string;
	readonly updatedAt: string;
	readonly metaTitle: string | null;
	readonly metaDescription: string | null;
	readonly codeinjectionHead: string | null;
}

function postOf(resource: Resource, value: unknown): Post {
	const item = record(list(record(value)[resource])[0]);
	const nullable = (field: unknown) => (typeof field === "string" ? field : null);
	return {
		resource,
		id: text(item.id),
		url: text(item.url),
		updatedAt: text(item.updated_at),
		metaTitle: nullable(item.meta_title),
		metaDescription: nullable(item.meta_description),
		codeinjectionHead: nullable(item.codeinjection_head),
	};
}

/** The post or page at this URL, read by its slug, and only when Ghost says it lives at that very path. */
async function findPost(session: Session, url: string): Promise<Post> {
	const path = pathOf(url);
	const slug = LAST_SEGMENT.exec(path)?.[0] ?? "";
	if (!slug) throw new ApplyError("unsupported");
	const found = await series(["posts", "pages"] as const, async (resource) => {
		try {
			return postOf(resource, await ghostCall(session, "GET", `${resource}/slug/${encodeURIComponent(slug)}/`));
		} catch (error) {
			if (error instanceof ApplyError && error.code === "not-found") return null;
			throw error;
		}
	});
	const post = found.find((item) => item && URL.canParse(item.url) && pathOf(item.url) === path);
	if (!post) throw new ApplyError("not-found", { detail: path });
	return post;
}

async function freshPost(session: Session, resource: Resource, id: string): Promise<Post> {
	return postOf(resource, await ghostCall(session, "GET", `${resource}/${id}/`));
}

/* ---------- Plans ---------- */

type Fields = Partial<Record<"meta_title" | "meta_description" | "codeinjection_head", string | null>>;

type UndoOp =
	| { op: "delete"; resource: Resource; id: string }
	| { op: "fields"; resource: Resource; id: string; before: Fields; after: Fields }
	| { op: "block"; resource: Resource; id: string };

interface Plan {
	readonly changes: ChangeLine[];
	readonly status: DriverApplied["status"];
	run(): Promise<{ undo: UndoOp; link: string | null }>;
}

interface NewPost {
	readonly resource: Resource;
	readonly title: string;
	readonly slug: string;
	readonly html: string;
	readonly description?: string;
	readonly jsonld: readonly Record<string, unknown>[];
}

function createPlan(session: Session, post: NewPost, ctx: DriverContext): Plan {
	const publish = ctx.mode === "publish";
	const head = post.jsonld.map(jsonLdTag).join("\n");
	return {
		changes: [
			{
				label: post.resource === "posts" ? tl("Nouvel article", "New post") : tl("Nouvelle page", "New page"),
				before: null,
				after: `${post.title}\n/${post.slug}/\n\n${post.html}`,
			},
			...(head
				? [{ label: tl("Injection de code (en-tête)", "Code injection (head)"), before: null, after: head }]
				: []),
		],
		status: publish ? "live" : "draft",
		run: async () => {
			const created = postOf(
				post.resource,
				await ghostCall(session, "POST", `${post.resource}/?source=html`, {
					[post.resource]: [
						{
							title: post.title,
							slug: post.slug,
							html: post.html,
							status: publish ? "published" : "draft",
							...(post.description ? { meta_description: post.description } : {}),
							...(head ? { codeinjection_head: head } : {}),
						},
					],
				}),
			);
			return {
				undo: { op: "delete", resource: post.resource, id: created.id },
				link: publish ? created.url || null : null,
			};
		},
	};
}

async function metaPlan(session: Session, url: string, title?: string, description?: string): Promise<Plan> {
	const post = await findPost(session, url);
	const after: Fields = {
		...(title?.trim() ? { meta_title: title.trim() } : {}),
		...(description?.trim() ? { meta_description: description.trim() } : {}),
	};
	const before: Fields = {
		...("meta_title" in after ? { meta_title: post.metaTitle } : {}),
		...("meta_description" in after ? { meta_description: post.metaDescription } : {}),
	};
	return {
		changes: [
			...("meta_title" in after
				? [{ label: tl("Titre SEO", "SEO title"), before: post.metaTitle, after: after.meta_title ?? null }]
				: []),
			...("meta_description" in after
				? [
						{
							label: tl("Description SEO", "SEO description"),
							before: post.metaDescription,
							after: after.meta_description ?? null,
						},
					]
				: []),
		],
		status: "live",
		run: async () => {
			await ghostCall(session, "PUT", `${post.resource}/${post.id}/`, {
				[post.resource]: [{ ...after, updated_at: post.updatedAt }],
			});
			return { undo: { op: "fields", resource: post.resource, id: post.id, before, after }, link: url };
		},
	};
}

async function jsonLdPlan(
	session: Session,
	url: string,
	json: Record<string, unknown>,
	assetId: string,
): Promise<Plan> {
	const post = await findPost(session, url);
	const before = post.codeinjectionHead ?? "";
	const after = withBlock(before, assetId, jsonLdTag(json));
	return {
		changes: [{ label: tl("Injection de code (en-tête)", "Code injection (head)"), before: before || null, after }],
		status: "live",
		run: async () => {
			await ghostCall(session, "PUT", `${post.resource}/${post.id}/`, {
				[post.resource]: [{ codeinjection_head: after, updated_at: post.updatedAt }],
			});
			return { undo: { op: "block", resource: post.resource, id: post.id }, link: url };
		},
	};
}

type Planner<K extends ValidAsset["kind"]> = (session: Session, asset: AssetOf<K>, ctx: DriverContext) => Promise<Plan>;

const PLANNERS: { readonly [K in ValidAsset["kind"]]?: Planner<K> } = {
	page: async (session, asset, ctx) =>
		createPlan(
			session,
			{
				resource: asset.payload.postType === "post" ? "posts" : "pages",
				title: asset.payload.title,
				slug: slugify(asset.payload.slug),
				html: pageHtml(asset),
				description: asset.payload.metaDescription,
				jsonld: pageJsonLd(asset),
			},
			ctx,
		),
	faq: async (session, asset, ctx) =>
		createPlan(
			session,
			{
				resource: "pages",
				title: faqTitle(asset),
				slug: slugify(faqTitle(asset)),
				html: faqHtml(asset.payload.items),
				jsonld: [faqSchema(asset)],
			},
			ctx,
		),
	meta: (session, asset) => metaPlan(session, asset.payload.url, asset.payload.title, asset.payload.description),
	"page-update": (session, asset) =>
		metaPlan(session, asset.payload.url, asset.payload.title, asset.payload.metaDescription),
	jsonld: (session, asset, ctx) => jsonLdPlan(session, asset.payload.url ?? "", asset.payload.json, ctx.assetId),
};

function plan(session: Session, asset: ValidAsset, ctx: DriverContext): Promise<Plan> {
	// Each planner reads only its own kind; the Record keeps them paired.
	const planner = PLANNERS[asset.kind] as Planner<ValidAsset["kind"]> | undefined;
	if (!planner) throw new ApplyError("unsupported");
	return planner(session, asset as never, ctx);
}

/* ---------- Undo ---------- */

function sameFields(post: Post, fields: Fields): boolean {
	const current: Fields = {
		meta_title: post.metaTitle,
		meta_description: post.metaDescription,
		codeinjection_head: post.codeinjectionHead,
	};
	return (Object.keys(fields) as (keyof Fields)[]).every((key) => current[key] === fields[key]);
}

type Undoer<O extends UndoOp["op"]> = (
	session: Session,
	op: Extract<UndoOp, { op: O }>,
	assetId: string,
) => Promise<ChangeLine>;

const UNDOERS: { readonly [O in UndoOp["op"]]: Undoer<O> } = {
	delete: async (session, op) => {
		await ghostCall(session, "DELETE", `${op.resource}/${op.id}/`).catch((error: unknown) => {
			if (!(error instanceof ApplyError && error.code === "not-found")) throw error;
		});
		return { label: tl("Contenu supprimé", "Content deleted"), before: op.id, after: null };
	},
	fields: async (session, op) => {
		const post = await freshPost(session, op.resource, op.id);
		if (!sameFields(post, op.after)) {
			return {
				label: tl(
					"Titre et description SEO (modifiés depuis, laissés tels quels)",
					"SEO title and description (edited since, left as is)",
				),
				before: post.metaTitle,
				after: post.metaTitle,
			};
		}
		await ghostCall(session, "PUT", `${op.resource}/${op.id}/`, {
			[op.resource]: [{ ...op.before, updated_at: post.updatedAt }],
		});
		return {
			label: tl("Titre et description SEO", "SEO title and description"),
			before: post.metaTitle,
			after: op.before.meta_title ?? null,
		};
	},
	block: async (session, op, assetId) => {
		const post = await freshPost(session, op.resource, op.id);
		const without = withoutBlock(post.codeinjectionHead ?? "", assetId);
		if (without.found) {
			await ghostCall(session, "PUT", `${op.resource}/${op.id}/`, {
				[op.resource]: [{ codeinjection_head: without.text || null, updated_at: post.updatedAt }],
			});
		}
		return {
			label: tl("Injection de code (en-tête)", "Code injection (head)"),
			before: post.codeinjectionHead,
			after: without.text || null,
		};
	},
};

function undoOps(value: unknown): UndoOp[] {
	return Array.isArray(value) ? (value.filter((op) => op && typeof op === "object" && "op" in op) as UndoOp[]) : [];
}

/* ---------- Test ---------- */

async function canRead(session: Session, resource: Resource): Promise<boolean> {
	try {
		await ghostCall(session, "GET", `${resource}/?limit=1&fields=id`);
		return true;
	} catch (error) {
		if (error instanceof ApplyError && (error.code === "connector-scope" || error.code === "not-found")) return false;
		throw error;
	}
}

async function testGhost(session: Session): Promise<ConnectorCapabilities> {
	const site = record((await ghostCall(session, "GET", "site/")).site);
	const siteUrl = text(site.url);
	const host = URL.canParse(siteUrl) ? new URL(siteUrl).hostname : "";
	const [posts, pages] = await series(["posts", "pages"] as const, (resource) => canRead(session, resource));
	return {
		name: text(site.title),
		url: siteUrl,
		scopes: [],
		checks: [
			{ key: "domain", ok: hostInDomain(host, session.domain), detail: host },
			{ key: "posts", ok: Boolean(posts) },
			{ key: "pages", ok: Boolean(pages) },
			{ key: "version", ok: true, detail: text(site.version) },
		],
	};
}

const SUPPORTED: { readonly [K in ValidAsset["kind"]]?: (asset: AssetOf<K>) => boolean } = {
	page: () => true,
	faq: (asset) => !asset.payload.url,
	meta: (asset) => pathOf(asset.payload.url) !== "/",
	"page-update": (asset) => !asset.payload.appendMarkdown?.trim() && pathOf(asset.payload.url) !== "/",
	jsonld: (asset) => asset.payload.scope === "page" && Boolean(asset.payload.url),
};

export const ghostConnector: ConnectorDefinition<GhostSettings, GhostCredentials> = {
	platform: "ghost",
	endpointSettings: ["adminUrl"],
	settingsSchema,
	credentialsSchema,
	publishable: true,
	hint: (credentials) => `${credentials.key.slice(0, HINT_CHARS)}…`,
	test: testGhost,
	supports: (asset) => {
		const check = SUPPORTED[asset.kind] as ((asset: ValidAsset) => boolean) | undefined;
		return check ? check(asset) : false;
	},
	preview: async (session, asset, ctx) => (await plan(session, asset, ctx)).changes,
	apply: async (session, asset, ctx) => {
		const planned = await plan(session, asset, ctx);
		const done = await planned.run();
		return { status: planned.status, link: done.link, changes: planned.changes, undo: { ops: [done.undo] } };
	},
	undo: (session, undo, ctx) =>
		series(undoOps(undo.ops), (op) => (UNDOERS[op.op] as Undoer<UndoOp["op"]>)(session, op, ctx.assetId)),
	gone: async (session, applied) => {
		const created = applied.flatMap(({ assetId, undo }) =>
			undoOps(undo.ops)
				.filter((op): op is Extract<UndoOp, { op: "delete" }> => op.op === "delete")
				.map((op) => ({ assetId, op })),
		);
		const missing = await series(created, async ({ assetId, op }) => {
			try {
				await freshPost(session, op.resource, op.id);
				return null;
			} catch (error) {
				if (error instanceof ApplyError && error.code === "not-found") return assetId;
				throw error;
			}
		});
		return missing.filter((id): id is string => id !== null);
	},
};
