/**
 * Webflow through the Data API v2 with a site token: new pages and FAQs as
 * items of a CMS collection the customer picks (drafts unless publishing is
 * allowed and confirmed), and the SEO title and description of static pages.
 * Page settings stay staged until the site is published, which Mentazia only
 * does when someone asks for it. Site tokens cannot use the Custom Code API,
 * so JSON-LD is not written here (the hosted or by-hand channels remain).
 */

import { createHash } from "node:crypto";
import { tl } from "@workspace/i18n";
import { z } from "zod";
import { ApplyError } from "../apply/errors";
import type { ChangeLine, DriverApplied, DriverContext } from "../apply/registry";
import type { ValidAsset } from "../apply/validate";
import type { ConnectorCapabilities } from "../db/schema-cms";
import { hostInDomain } from "../search-engines/site-verification";
import { maskSecret } from "../secret-box";
import { faqHtml, faqTitle, pageHtml, pathOf, slugify } from "./content";
import { type ConnectorDefinition, type ConnectorSession, rolledBack } from "./core";
import {
	HTTP,
	isOk,
	list,
	MAX_WAIT_MS,
	pace,
	realSleep,
	record,
	refusal,
	request,
	retryAfterMs,
	series,
	text,
} from "./http";

const API = "https://api.webflow.com/v2";
/** The Starter and Basic plans' limit; higher plans allow 120, we stay under the lowest. */
export const WEBFLOW_PER_MINUTE = 60;
const RETRY_AFTER_DEFAULT_MS = 60_000;
const PAGE_LIMIT = 100;
const MAX_PAGES_SCANNED = 1_000;
const KEY_CHARS = 16;
// A Webflow object id: 24 hex characters. Matches "580e63e98c9a982ac9b8b741"; rejects "../sites", "abc".
// https://regex101.com/?flavor=javascript&regex=%5E%5Ba-f0-9%5D%7B24%7D%24&flags=gm&testString=580e63e98c9a982ac9b8b741%0A..%2Fsites%0Aabc
const OBJECT_ID = /^[a-f0-9]{24}$/;
// A collection field slug. Matches "post-body", "summary"; rejects "a/b".
// https://regex101.com/?flavor=javascript&regex=%5E%5Ba-z0-9-%5D%2B%24&flags=gm&testString=post-body%0Asummary%0Aa%2Fb
const FIELD_SLUG = /^[a-z0-9-]+$/;
// Field slugs that hold a short description. Matches "summary", "meta-description", "excerpt".
// https://regex101.com/?flavor=javascript&regex=summary%7Cdescription%7Cexcerpt&flags=i&testString=meta-description%0Asummary
const DESCRIPTION_FIELD = /summary|description|excerpt/i;
// The scheme in front of a domain Webflow lists. Matches "https://" of "https://www.acme.com"; leaves "www.acme.com".
// https://regex101.com/?flavor=javascript&regex=%5Ehttps%3F%3A%5C%2F%5C%2F&flags=gm&testString=https%3A%2F%2Fwww.acme.com%0Awww.acme.com
const SCHEME = /^https?:\/\//;
// Slashes ending a published path. Matches the "/" of "/about/"; leaves "/about".
// https://regex101.com/?flavor=javascript&regex=%5C%2F%2B%24&flags=gm&testString=%2Fabout%2F%0A%2Fabout
const TRAILING_SLASHES = /\/+$/;
// What separates scopes in the token's description. Matches ", " in "cms:read, cms:write"; leaves "cms:write".
// https://regex101.com/?flavor=javascript&regex=%5B%2C%5Cs%5D%2B&flags=g&testString=cms%3Aread%2C%20cms%3Awrite
const SCOPE_SEPARATOR = /[,\s]+/;
const MIN_TOKEN_CHARS = 10;

const settingsSchema = z.object({
	siteId: z.string().regex(OBJECT_ID),
	collectionId: z.string().regex(OBJECT_ID).optional(),
	publishAllowed: z.boolean().default(false),
});
const credentialsSchema = z.object({ token: z.string().min(MIN_TOKEN_CHARS) });

export type WebflowSettings = z.infer<typeof settingsSchema>;
export type WebflowCredentials = z.infer<typeof credentialsSchema>;
type Session = ConnectorSession<WebflowSettings, WebflowCredentials>;
type AssetOf<K extends ValidAsset["kind"]> = Extract<ValidAsset, { kind: K }>;

function paceKey(token: string): string {
	return `webflow:${createHash("sha256").update(token).digest("hex").slice(0, KEY_CHARS)}`;
}

/**
 * One call, paced to 60 a minute per token. A 429 is waited out once when
 * Retry-After is short; Webflow usually asks for 60 s, which we report instead.
 */
export async function webflowCall(
	session: Session,
	method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
	path: string,
	body?: unknown,
	retried = false,
): Promise<Record<string, unknown>> {
	await pace(paceKey(session.credentials.token), WEBFLOW_PER_MINUTE, session.http);
	const reply = await request(
		new URL(`${API}${path}`),
		{
			method,
			headers: {
				authorization: `Bearer ${session.credentials.token}`,
				accept: "application/json",
				...(body === undefined ? {} : { "content-type": "application/json" }),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		},
		session.http,
	);
	if (reply.status === HTTP.tooMany && !retried) {
		const wait = retryAfterMs(reply.headers, RETRY_AFTER_DEFAULT_MS, session.now());
		if (wait > MAX_WAIT_MS) throw new ApplyError("connector-throttled");
		await (session.http.sleep ?? realSleep)(wait);
		return webflowCall(session, method, path, body, true);
	}
	if (reply.status === HTTP.notFound) throw new ApplyError("not-found", { detail: path });
	if (!isOk(reply)) throw refusal(reply);
	return record(reply.json);
}

interface Collection {
	readonly id: string;
	readonly slug: string;
	readonly bodyField: string | null;
	readonly descriptionField: string | null;
	/** Required fields we cannot fill: items would be refused. */
	readonly blockers: string[];
}

const FILLED = new Set(["name", "slug"]);

async function collection(session: Session, id: string): Promise<Collection> {
	const data = await webflowCall(session, "GET", `/collections/${id}`);
	const fields = list(data.fields);
	const slugOf = (field: Record<string, unknown>) => (FIELD_SLUG.test(text(field.slug)) ? text(field.slug) : "");
	const body = fields.find((field) => field.type === "RichText");
	const description = fields.find((field) => field.type === "PlainText" && DESCRIPTION_FIELD.test(slugOf(field)));
	const used = new Set([...FILLED, body ? slugOf(body) : "", description ? slugOf(description) : ""]);
	return {
		id,
		slug: text(data.slug),
		bodyField: body ? slugOf(body) || null : null,
		descriptionField: description ? slugOf(description) || null : null,
		blockers: fields.filter((field) => field.isRequired === true && !used.has(slugOf(field))).map(slugOf),
	};
}

async function siteDomains(session: Session): Promise<{ name: string; hosts: string[]; ids: string[] }> {
	const site = await webflowCall(session, "GET", `/sites/${session.settings.siteId}`);
	const domains = list(site.customDomains);
	const hosts = domains.map((domain) => text(domain.url).replace(SCHEME, "").split("/")[0] ?? "");
	return { name: text(site.displayName), hosts, ids: domains.map((domain) => text(domain.id)) };
}

function ownedHost(hosts: readonly string[], domain: string): string | null {
	return hosts.find((host) => hostInDomain(host, domain)) ?? null;
}

/* ---------- Plans ---------- */

type UndoOp =
	| { op: "item"; collectionId: string; id: string; published: boolean }
	| {
			op: "seo";
			pageId: string;
			before: { title: string; description: string };
			after: { title: string; description: string };
	  };

interface Plan {
	readonly changes: ChangeLine[];
	readonly status: DriverApplied["status"];
	readonly note?: string;
	/** Each write is tracked as soon as Webflow made it, so a failure midway can take back the ones before. */
	run(track: (op: UndoOp) => void): Promise<{ link: string | null }>;
}

interface NewItem {
	readonly title: string;
	readonly slug: string;
	readonly html: string;
	readonly description?: string;
}

async function itemPlan(session: Session, item: NewItem, ctx: DriverContext): Promise<Plan> {
	const collectionId = session.settings.collectionId;
	if (!collectionId) throw new ApplyError("unsupported");
	const target = await collection(session, collectionId);
	if (!target.bodyField || target.blockers.length) {
		throw new ApplyError("connector-refused", { detail: `fields: ${target.blockers.join(", ") || "rich text"}` });
	}
	const publish = ctx.mode === "publish";
	const fieldData: Record<string, string> = { name: item.title, slug: item.slug, [target.bodyField]: item.html };
	if (item.description && target.descriptionField) fieldData[target.descriptionField] = item.description;
	return {
		changes: [
			{
				label: tl("Nouvel élément de collection", "New collection item"),
				before: null,
				after: `${item.title}\n/${target.slug}/${item.slug}\n\n${item.html}`,
			},
		],
		status: publish ? "live" : "draft",
		run: async (track) => {
			const created = await webflowCall(session, "POST", `/collections/${collectionId}/items`, {
				isArchived: false,
				isDraft: !publish,
				fieldData,
			});
			const id = text(created.id);
			track({ op: "item", collectionId, id, published: publish });
			if (publish) await webflowCall(session, "POST", `/collections/${collectionId}/items/publish`, { itemIds: [id] });
			const host = publish ? ownedHost((await siteDomains(session)).hosts, session.domain) : null;
			return { link: host ? `https://${host}/${target.slug}/${item.slug}` : null };
		},
	};
}

async function findPage(session: Session, path: string, offset = 0): Promise<Record<string, unknown>> {
	const data = await webflowCall(
		session,
		"GET",
		`/sites/${session.settings.siteId}/pages?limit=${PAGE_LIMIT}&offset=${offset}`,
	);
	const pages = list(data.pages);
	const wanted = path === "/" ? ["", "/"] : [path];
	const found = pages.find(
		(page) =>
			wanted.includes(text(page.publishedPath).replace(TRAILING_SLASHES, "")) ||
			(path === "/" && page.slug === "index"),
	);
	if (found) return found;
	const total = Number(record(data.pagination).total) || 0;
	const next = offset + PAGE_LIMIT;
	if (next >= total || next >= MAX_PAGES_SCANNED) throw new ApplyError("not-found", { detail: path });
	return findPage(session, path, next);
}

const PUBLISH_NOTE = (): string =>
	tl(
		"Enregistré dans Webflow : visible sur le site à la prochaine publication (bouton « Publier le site »).",
		"Saved in Webflow: visible on the site at the next publish (“Publish the Site” button).",
	);

async function seoPlan(session: Session, url: string, title?: string, description?: string): Promise<Plan> {
	const page = await findPage(session, pathOf(url));
	if (page.collectionId) throw new ApplyError("unsupported", { detail: "collection page" });
	const seo = record(page.seo);
	const before = { title: text(seo.title), description: text(seo.description) };
	const after = { title: title?.trim() || before.title, description: description?.trim() || before.description };
	return {
		changes: [
			...(title ? [{ label: tl("Titre SEO", "SEO title"), before: before.title || null, after: after.title }] : []),
			...(description
				? [
						{
							label: tl("Description SEO", "SEO description"),
							before: before.description || null,
							after: after.description,
						},
					]
				: []),
		],
		status: "pending",
		note: PUBLISH_NOTE(),
		run: async (track) => {
			await webflowCall(session, "PUT", `/pages/${text(page.id)}`, { seo: after });
			track({ op: "seo", pageId: text(page.id), before, after });
			return { link: null };
		},
	};
}

type Planner<K extends ValidAsset["kind"]> = (session: Session, asset: AssetOf<K>, ctx: DriverContext) => Promise<Plan>;

const PLANNERS: { readonly [K in ValidAsset["kind"]]?: Planner<K> } = {
	page: (session, asset, ctx) =>
		itemPlan(
			session,
			{
				title: asset.payload.title,
				slug: slugify(asset.payload.slug),
				html: pageHtml(asset),
				description: asset.payload.metaDescription,
			},
			ctx,
		),
	faq: (session, asset, ctx) =>
		itemPlan(
			session,
			{ title: faqTitle(asset), slug: slugify(faqTitle(asset)), html: faqHtml(asset.payload.items) },
			ctx,
		),
	meta: (session, asset) => seoPlan(session, asset.payload.url, asset.payload.title, asset.payload.description),
	"page-update": (session, asset) =>
		seoPlan(session, asset.payload.url, asset.payload.title, asset.payload.metaDescription),
};

function plan(session: Session, asset: ValidAsset, ctx: DriverContext): Promise<Plan> {
	// Each planner reads only its own kind; the Record keeps them paired.
	const planner = PLANNERS[asset.kind] as Planner<ValidAsset["kind"]> | undefined;
	if (!planner) throw new ApplyError("unsupported");
	return planner(session, asset as never, ctx);
}

/* ---------- Undo ---------- */

async function undoOp(session: Session, op: UndoOp): Promise<ChangeLine> {
	if (op.op === "item") {
		if (op.published) {
			await webflowCall(session, "DELETE", `/collections/${op.collectionId}/items/${op.id}/live`).catch(
				(error: unknown) => {
					if (!(error instanceof ApplyError && error.code === "not-found")) throw error;
				},
			);
		}
		await webflowCall(session, "DELETE", `/collections/${op.collectionId}/items/${op.id}`).catch((error: unknown) => {
			if (!(error instanceof ApplyError && error.code === "not-found")) throw error;
		});
		return { label: tl("Élément de collection supprimé", "Collection item deleted"), before: op.id, after: null };
	}
	const page = await webflowCall(session, "GET", `/pages/${op.pageId}`);
	const seo = record(page.seo);
	const now = { title: text(seo.title), description: text(seo.description) };
	if (now.title !== op.after.title || now.description !== op.after.description) {
		return {
			label: tl(
				"Titre et description SEO (modifiés depuis, laissés tels quels)",
				"SEO title and description (edited since, left as is)",
			),
			before: now.title,
			after: now.title,
		};
	}
	await webflowCall(session, "PUT", `/pages/${op.pageId}`, { seo: op.before });
	return {
		label: tl("Titre et description SEO", "SEO title and description"),
		before: now.title,
		after: op.before.title,
	};
}

function undoOps(value: unknown): UndoOp[] {
	return Array.isArray(value) ? (value.filter((op) => op && typeof op === "object" && "op" in op) as UndoOp[]) : [];
}

/* ---------- Test and publish ---------- */

function scopeSet(value: unknown): string[] {
	return text(value)
		.split(SCOPE_SEPARATOR)
		.map((scope) => scope.trim())
		.filter(Boolean);
}

async function collectionCheck(session: Session): Promise<{ ok: boolean; detail?: string }> {
	if (!session.settings.collectionId) return { ok: false, detail: "none" };
	const target = await collection(session, session.settings.collectionId);
	if (!target.bodyField) return { ok: false, detail: "rich text" };
	return target.blockers.length ? { ok: false, detail: target.blockers.join(", ") } : { ok: true, detail: target.slug };
}

async function testWebflow(session: Session): Promise<ConnectorCapabilities> {
	const introspect = record((await webflowCall(session, "GET", "/token/introspect")).authorization);
	const scopes = scopeSet(introspect.scope);
	const siteIds = Array.isArray(record(introspect.authorizedTo).siteIds)
		? (record(introspect.authorizedTo).siteIds as unknown[])
		: [];
	const site = await siteDomains(session);
	const collections = list(
		(await webflowCall(session, "GET", `/sites/${session.settings.siteId}/collections`)).collections,
	);
	const owned = ownedHost(site.hosts, session.domain);
	return {
		name: site.name,
		url: owned ? `https://${owned}` : "",
		scopes,
		checks: [
			{ key: "domain", ok: Boolean(owned), detail: site.hosts.join(", ") || undefined },
			{ key: "site", ok: !siteIds.length || siteIds.includes(session.settings.siteId) },
			{ key: "cms", ok: scopes.includes("cms:write") },
			{ key: "pages", ok: scopes.includes("pages:write") },
			{ key: "publish", ok: scopes.includes("sites:write") },
			{ key: "collection", ...(await collectionCheck(session)) },
		],
		options: { collections: collections.map((item) => ({ id: text(item.id), name: text(item.displayName) })) },
	};
}

/** Publishes the site to its own domains: only when a person asks, at most once a minute (Webflow's limit). */
export async function publishWebflow(session: Session): Promise<void> {
	const site = await siteDomains(session);
	await webflowCall(session, "POST", `/sites/${session.settings.siteId}/publish`, {
		customDomains: site.ids,
		publishToWebflowSubdomain: site.ids.length === 0,
	});
}

const SUPPORTED: { readonly [K in ValidAsset["kind"]]?: (asset: AssetOf<K>, settings: WebflowSettings) => boolean } = {
	page: (_asset, settings) => Boolean(settings.collectionId),
	faq: (asset, settings) => !asset.payload.url && Boolean(settings.collectionId),
	meta: () => true,
	"page-update": (asset) => !asset.payload.appendMarkdown?.trim(),
};

export const webflowConnector: ConnectorDefinition<WebflowSettings, WebflowCredentials> = {
	platform: "webflow",
	settingsSchema,
	credentialsSchema,
	publishable: true,
	hint: (credentials) => maskSecret(credentials.token),
	test: testWebflow,
	supports: (asset, settings) => {
		const check = SUPPORTED[asset.kind] as ((asset: ValidAsset, settings: WebflowSettings) => boolean) | undefined;
		return check ? check(asset, settings) : false;
	},
	preview: async (session, asset, ctx) => (await plan(session, asset, ctx)).changes,
	apply: async (session, asset, ctx) => {
		const planned = await plan(session, asset, ctx);
		const ops: UndoOp[] = [];
		try {
			const done = await planned.run((op) => {
				ops.push(op);
			});
			return { status: planned.status, link: done.link, changes: planned.changes, note: planned.note, undo: { ops } };
		} catch (error) {
			throw await rolledBack(error, ops, (op) => undoOp(session, op));
		}
	},
	undo: (session, undo) => series(undoOps(undo.ops).reverse(), (op) => undoOp(session, op)),
	gone: async (session, applied) => {
		const items = applied.flatMap(({ assetId, undo }) =>
			undoOps(undo.ops)
				.filter((op): op is Extract<UndoOp, { op: "item" }> => op.op === "item")
				.map((op) => ({ assetId, op })),
		);
		const missing = await series(items, async ({ assetId, op }) => {
			try {
				await webflowCall(session, "GET", `/collections/${op.collectionId}/items/${op.id}`);
				return null;
			} catch (error) {
				if (error instanceof ApplyError && error.code === "not-found") return assetId;
				throw error;
			}
		});
		return missing.filter((id): id is string => id !== null);
	},
};
