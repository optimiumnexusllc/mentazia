/**
 * The content agent's stored side: drafts generated within the monthly
 * allowance, edited, sent to WordPress, or handed to the GEO services team.
 */

import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "../db/db";
import {
	brands,
	geoServiceDeliverables,
	geoServiceEvents,
	geoServiceRequests,
	promptRuns,
	runExtractions,
} from "../db/schema";
import {
	type ContentKind,
	type ContentSource,
	type ContentStatus,
	contentDrafts,
	contentGenerations,
} from "../db/schema-content";
import { withQuotaLock } from "../entitlements";
import { getOrgEntitlements } from "../entitlements/service";
import { SEALED } from "../sealed-contexts";
import { bareHost, onDomain } from "../search-engines/ranks";
import { openSecret, sealSecret } from "../secret-box";
import { getWebsiteExcerpt } from "../website-excerpt";
import { type Completer, ContentError, type DraftContext, generateDraft } from "./draft";
import { articleHtml } from "./markdown";
import { brandMarket } from "./market";
import { generationsUsed, monthlyLimit } from "./quota";
import { contentSettings, saveContentSettings } from "./settings";
import {
	checkWordPress,
	normalizeSiteUrl,
	pushToWordPress,
	type WordPressCredentials,
	type WordPressDeps,
	WordPressError,
	type WordPressType,
} from "./wordpress";

const AI_EXCERPTS = 3;
const AI_EXCERPT_CHARS = 800;
const SITE_EXCERPT_CHARS = 4000;
/** What a GEO services comment carries of a draft. */
const DELIVERABLE_DRAFT_CHARS = 20_000;

export interface SuggestionInput extends ContentSource {
	kind: ContentKind;
	title: string;
}

export interface GenerationDeps {
	excerpt?: (url: string) => Promise<string>;
	complete?: Completer;
	now?: Date;
}

async function aiExcerpts(brandId: string, promptIds: readonly string[]): Promise<string[]> {
	if (promptIds.length === 0) return [];
	const rows = await db
		.select({ text: runExtractions.textContent })
		.from(promptRuns)
		.innerJoin(runExtractions, eq(runExtractions.runId, promptRuns.id))
		.where(
			and(
				eq(promptRuns.brandId, brandId),
				inArray(promptRuns.promptId, [...promptIds]),
				isNotNull(runExtractions.textContent),
			),
		)
		.orderBy(desc(promptRuns.createdAt))
		.limit(AI_EXCERPTS);
	return rows.map((row) => (row.text ?? "").slice(0, AI_EXCERPT_CHARS));
}

/** Only the brand's own pages are read: a typed URL elsewhere could point the server at an internal address. */
function excerptUrl(brand: { website: string; additionalDomains: string[] }, targetUrl: string | null): string {
	if (!targetUrl) return brand.website;
	const own = [brand.website, ...brand.additionalDomains].map(bareHost).filter(Boolean);
	return onDomain(bareHost(targetUrl), own) ? targetUrl : brand.website;
}

export async function draftContext(
	brandId: string,
	suggestion: SuggestionInput,
	excerpt: (url: string) => Promise<string> = getWebsiteExcerpt,
): Promise<DraftContext> {
	const [brand] = await db.select().from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!brand) throw new ContentError("brand");
	const [settings, place, answers, site] = await Promise.all([
		contentSettings(brandId),
		brandMarket(brandId),
		aiExcerpts(brandId, suggestion.promptIds),
		excerpt(excerptUrl(brand, suggestion.targetUrl)).catch(() => ""),
	]);
	return {
		kind: suggestion.kind,
		brandName: brand.name,
		website: brand.website,
		description: settings?.description ?? "",
		tone: settings?.tone ?? "",
		language: place.language,
		suggestionTitle: suggestion.title,
		questions: suggestion.questions,
		competitors: suggestion.competitors,
		targetUrl: suggestion.targetUrl,
		siteExcerpt: site.slice(0, SITE_EXCERPT_CHARS),
		aiExcerpts: answers,
	};
}

export class QuotaError extends Error {
	constructor(public readonly limit: number) {
		super("quota");
	}
}

async function reserveGeneration(organizationId: string, brandId: string, now: Date): Promise<string> {
	return withQuotaLock(organizationId, async (tx) => {
		const limit = monthlyLimit(await getOrgEntitlements(organizationId, { conn: tx }));
		if (limit !== null && (await generationsUsed(organizationId, now, tx)) >= limit) throw new QuotaError(limit);
		const [row] = await tx
			.insert(contentGenerations)
			.values({ organizationId, brandId, createdAt: now })
			.returning({ id: contentGenerations.id });
		if (!row) throw new ContentError("reserve");
		return row.id;
	});
}

/** One generation from the allowance; given back if the model fails. */
export async function generateContentDraft(
	brandId: string,
	suggestion: SuggestionInput,
	userId: string | null,
	deps: GenerationDeps = {},
) {
	const now = deps.now ?? new Date();
	const [brand] = await db
		.select({ organizationId: brands.organizationId })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!brand) throw new ContentError("brand");
	const reservation = await reserveGeneration(brand.organizationId, brandId, now);
	try {
		const context = await draftContext(brandId, suggestion, deps.excerpt);
		const { draft, model } = await generateDraft(context, deps.complete);
		const [row] = await db
			.insert(contentDrafts)
			.values({
				brandId,
				kind: suggestion.kind,
				title: draft.title,
				metaDescription: draft.metaDescription,
				markdown: draft.markdown,
				factsToCheck: draft.factsToCheck,
				language: context.language,
				source: {
					key: suggestion.key,
					reason: suggestion.reason,
					questions: suggestion.questions,
					promptIds: suggestion.promptIds,
					competitors: suggestion.competitors,
					targetUrl: suggestion.targetUrl,
				},
				model,
				createdBy: userId,
			})
			.returning();
		if (!row) throw new ContentError("insert");
		return row;
	} catch (error) {
		await db.delete(contentGenerations).where(eq(contentGenerations.id, reservation));
		throw error;
	}
}

export async function listDrafts(brandId: string) {
	return db
		.select({
			id: contentDrafts.id,
			kind: contentDrafts.kind,
			status: contentDrafts.status,
			title: contentDrafts.title,
			source: contentDrafts.source,
			wordpressLink: contentDrafts.wordpressLink,
			wordpressPushedAt: contentDrafts.wordpressPushedAt,
			deliverableId: contentDrafts.deliverableId,
			updatedAt: contentDrafts.updatedAt,
			createdAt: contentDrafts.createdAt,
		})
		.from(contentDrafts)
		.where(eq(contentDrafts.brandId, brandId))
		.orderBy(desc(contentDrafts.updatedAt));
}

export async function getDraft(brandId: string, id: string) {
	const [row] = await db
		.select()
		.from(contentDrafts)
		.where(and(eq(contentDrafts.id, id), eq(contentDrafts.brandId, brandId)))
		.limit(1);
	if (!row) throw new ContentError("not-found");
	return row;
}

export async function updateDraft(
	brandId: string,
	id: string,
	patch: { title?: string; metaDescription?: string; markdown?: string; status?: ContentStatus },
): Promise<void> {
	await getDraft(brandId, id);
	await db
		.update(contentDrafts)
		.set({
			...(patch.title?.trim() ? { title: patch.title.trim() } : {}),
			...(patch.metaDescription !== undefined ? { metaDescription: patch.metaDescription.trim() } : {}),
			...(patch.markdown !== undefined ? { markdown: patch.markdown } : {}),
			...(patch.status ? { status: patch.status } : {}),
		})
		.where(and(eq(contentDrafts.id, id), eq(contentDrafts.brandId, brandId)));
}

export async function deleteDraft(brandId: string, id: string): Promise<void> {
	await db.delete(contentDrafts).where(and(eq(contentDrafts.id, id), eq(contentDrafts.brandId, brandId)));
}

// ── WordPress ──────────────────────────────────────────────────────────────

export interface WordPressView {
	siteUrl: string | null;
	username: string | null;
	hasPassword: boolean;
	type: WordPressType;
	status: string | null;
	checkedAt: string | null;
}

export async function wordpressView(brandId: string): Promise<WordPressView> {
	const settings = await contentSettings(brandId);
	return {
		siteUrl: settings?.wordpressUrl ?? null,
		username: settings?.wordpressUser ? openSecret(settings.wordpressUser, SEALED.wordpressUser) : null,
		hasPassword: Boolean(settings?.wordpressPassword),
		type: settings?.wordpressType === "pages" ? "pages" : "posts",
		status: settings?.wordpressStatus ?? null,
		checkedAt: settings?.wordpressCheckedAt?.toISOString() ?? null,
	};
}

async function brandCredentials(brandId: string): Promise<WordPressCredentials> {
	const settings = await contentSettings(brandId);
	if (!settings?.wordpressUrl || !settings.wordpressUser || !settings.wordpressPassword) {
		throw new WordPressError("credentials");
	}
	const username = openSecret(settings.wordpressUser, SEALED.wordpressUser);
	const password = openSecret(settings.wordpressPassword, SEALED.wordpressPassword);
	if (!username || !password) throw new WordPressError("credentials");
	return {
		siteUrl: settings.wordpressUrl,
		username,
		password,
		type: settings.wordpressType === "pages" ? "pages" : "posts",
	};
}

/**
 * Saves the link and checks it at once. An empty password keeps the saved one,
 * but only for the same site and username: the password is never sent anywhere
 * it wasn't entered for.
 */
export async function saveWordPress(
	brandId: string,
	input: { siteUrl: string; username: string; password?: string; type: WordPressType },
	deps: WordPressDeps = {},
): Promise<{ ok: true; name: string } | { ok: false; code: string }> {
	let siteUrl: string;
	try {
		siteUrl = normalizeSiteUrl(input.siteUrl);
	} catch (error) {
		return { ok: false, code: error instanceof WordPressError ? error.code : "unsafe-url" };
	}
	const current = await contentSettings(brandId);
	const username = input.username.trim();
	const password = input.password?.trim() ?? "";
	const siteChanged = current?.wordpressUrl !== siteUrl;
	const sameAccount =
		!siteChanged && current?.wordpressUser && openSecret(current.wordpressUser, SEALED.wordpressUser) === username;
	await saveContentSettings(brandId, {
		wordpressUrl: siteUrl,
		wordpressUser: sealSecret(username, SEALED.wordpressUser),
		...(password
			? { wordpressPassword: sealSecret(password, SEALED.wordpressPassword) }
			: sameAccount
				? {}
				: { wordpressPassword: null }),
		wordpressType: input.type,
		wordpressStatus: null,
	});
	if (siteChanged) await forgetWordPressPosts(brandId);
	if (!password && !sameAccount) {
		await saveContentSettings(brandId, { wordpressStatus: "password-required", wordpressCheckedAt: new Date() });
		return { ok: false, code: "password-required" };
	}
	return testWordPress(brandId, deps);
}

/** Post ids belong to one site: after a move, the next send creates a new draft. */
async function forgetWordPressPosts(brandId: string): Promise<void> {
	await db
		.update(contentDrafts)
		.set({ wordpressPostId: null, wordpressSiteUrl: null })
		.where(eq(contentDrafts.brandId, brandId));
}

export async function testWordPress(
	brandId: string,
	deps: WordPressDeps = {},
): Promise<{ ok: true; name: string } | { ok: false; code: string }> {
	try {
		const name = await checkWordPress(await brandCredentials(brandId), deps);
		await saveContentSettings(brandId, { wordpressStatus: "ok", wordpressCheckedAt: new Date() });
		return { ok: true, name };
	} catch (error) {
		const code = error instanceof WordPressError ? error.code : "network";
		await saveContentSettings(brandId, { wordpressStatus: code, wordpressCheckedAt: new Date() });
		return { ok: false, code };
	}
}

export async function removeWordPress(brandId: string): Promise<void> {
	await saveContentSettings(brandId, {
		wordpressUrl: null,
		wordpressUser: null,
		wordpressPassword: null,
		wordpressStatus: null,
		wordpressCheckedAt: null,
	});
	await forgetWordPressPosts(brandId);
}

export async function pushDraft(
	brandId: string,
	id: string,
	deps: WordPressDeps = {},
): Promise<{ ok: true; link: string; id: number } | { ok: false; code: string }> {
	const draft = await getDraft(brandId, id);
	try {
		const credentials = await brandCredentials(brandId);
		const sameSite = draft.wordpressSiteUrl === credentials.siteUrl;
		const pushed = await pushToWordPress(
			credentials,
			{ title: draft.title, content: articleHtml(draft.markdown), excerpt: draft.metaDescription },
			sameSite ? draft.wordpressPostId : null,
			deps,
		);
		await db
			.update(contentDrafts)
			.set({
				wordpressPostId: pushed.id,
				wordpressSiteUrl: credentials.siteUrl,
				wordpressLink: pushed.link,
				wordpressPushedAt: new Date(),
			})
			.where(eq(contentDrafts.id, id));
		return { ok: true, link: pushed.link, id: pushed.id };
	} catch (error) {
		if (error instanceof WordPressError) return { ok: false, code: error.code };
		throw error;
	}
}

// ── GEO services ───────────────────────────────────────────────────────────

/** The services deliverables a draft can feed: pages still being written for this brand. */
const ATTACHABLE_KINDS = ["page", "page-update"];
const ATTACHABLE_STATUSES = ["planned", "in_progress", "changes_requested"];

export async function attachableDeliverables(brandId: string) {
	return db
		.select({
			id: geoServiceDeliverables.id,
			title: geoServiceDeliverables.title,
			kind: geoServiceDeliverables.kind,
			status: geoServiceDeliverables.status,
		})
		.from(geoServiceDeliverables)
		.innerJoin(geoServiceRequests, eq(geoServiceRequests.id, geoServiceDeliverables.requestId))
		.where(
			and(
				eq(geoServiceRequests.brandId, brandId),
				inArray(geoServiceDeliverables.kind, ATTACHABLE_KINDS),
				inArray(geoServiceDeliverables.status, ATTACHABLE_STATUSES),
			),
		)
		.orderBy(desc(geoServiceDeliverables.createdAt));
}

/**
 * Hands a draft to the team as a comment on the deliverable: the deliverable's own
 * draft stays the team's to write, so nothing the customer approves changes behind them.
 */
export async function attachDraftToDeliverable(
	brandId: string,
	draftId: string,
	deliverableId: string,
	author: { id: string; name: string },
): Promise<void> {
	const draft = await getDraft(brandId, draftId);
	const allowed = await attachableDeliverables(brandId);
	const deliverable = allowed.find((row) => row.id === deliverableId);
	if (!deliverable) throw new ContentError("deliverable");
	const [request] = await db
		.select({ requestId: geoServiceDeliverables.requestId })
		.from(geoServiceDeliverables)
		.where(eq(geoServiceDeliverables.id, deliverableId))
		.limit(1);
	if (!request) throw new ContentError("deliverable");
	const intro =
		draft.language === "en"
			? `Draft proposed from the Content page: ${draft.title}`
			: `Brouillon proposé depuis la page Contenus : ${draft.title}`;
	await db.transaction(async (tx) => {
		await tx.insert(geoServiceEvents).values({
			requestId: request.requestId,
			deliverableId,
			side: "client",
			authorId: author.id,
			authorName: author.name,
			kind: "comment",
			body: `${intro}\n\n${draft.markdown.slice(0, DELIVERABLE_DRAFT_CHARS)}`,
		});
		await tx.update(contentDrafts).set({ deliverableId }).where(eq(contentDrafts.id, draftId));
	});
}
