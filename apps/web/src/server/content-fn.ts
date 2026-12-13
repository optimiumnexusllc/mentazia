/**
 * The Contenus page: real demand behind the tracked prompts, prompt research,
 * and the content agent (suggestions, drafts, exports, WordPress).
 */

import { createServerFn } from "@tanstack/react-start";
import { getLocale, tl } from "@workspace/i18n";
import {
	addIdeaAsPrompt,
	attachableDeliverables,
	attachDraftToDeliverable,
	brandMarket,
	ContentError,
	contentSettings,
	contentSuggestions,
	deleteDraft,
	dismissIdea,
	generateContentDraft,
	generationAllowance,
	getDraft,
	htmlDocument,
	IdeaError,
	listDrafts,
	listPromptIdeas,
	llmMode,
	promptDemandList,
	pushDraft,
	QuotaError,
	refreshPromptDemand,
	removeWordPress,
	researchPromptIdeas,
	saveContentSettings,
	saveWordPress,
	testWordPress,
	updateDraft,
	VOLUME_PRICES,
	wordpressView,
	words,
} from "@workspace/lib/content";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import { WriteDeniedError } from "@workspace/lib/entitlements";
import { dataForSeoConfigured } from "@workspace/lib/search-engines";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { canManageBrand } from "@/lib/auth/brand-admin";
import { requireBrandAdmin, requireBrandSession } from "@/lib/auth/helpers";
import { createMultiplePromptJobSchedulers } from "@/lib/job-scheduler";
import { takeManualSlot } from "@/lib/manual-slot";

const brandInput = z.object({ brandId: z.string() });
const MINUTE = 60_000;
/** How often each costly action may be run by hand. */
const GAPS = { demand: 60 * MINUTE, ideas: 10 * MINUTE, draft: 15_000, wordpress: 6_000 } as const;
const LIMITS = {
	description: 4000,
	tone: 500,
	prompt: 500,
	title: 200,
	question: 300,
	questions: 10,
	url: 2000,
	meta: 320,
	markdown: 100_000,
	key: 64,
	login: 200,
} as const;
const FILE_NAME_CHARS = 60;
/** NFD splits "é" into "e" and a combining accent from U+0300 on. */
const COMBINING_MARKS = 0x0300;
const KINDS = ["faq", "answer", "comparison", "update"] as const;
const STATUSES = ["draft", "review", "published"] as const;

function locale(): "fr" | "en" {
	return getLocale() === "en" ? "en" : "fr";
}

async function organizationOf(brandId: string): Promise<string> {
	const [row] = await db
		.select({ organizationId: brands.organizationId })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!row) throw new Error(tl("Marque introuvable.", "Brand not found."));
	return row.organizationId;
}

async function allowanceOf(brandId: string) {
	return generationAllowance(await organizationOf(brandId));
}

// ── Overview ───────────────────────────────────────────────────────────────

export const getContentOverviewFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		const session = await requireBrandSession(data.brandId);
		const [settings, allowance, wordpress, place, canManage] = await Promise.all([
			contentSettings(data.brandId),
			allowanceOf(data.brandId),
			wordpressView(data.brandId),
			brandMarket(data.brandId, locale()),
			canManageBrand(session.user.id, data.brandId),
		]);
		return {
			/** The WordPress link is for org admins; members send drafts to it. */
			canManage,
			dataForSeo: dataForSeoConfigured(),
			llm: llmMode(),
			prices: VOLUME_PRICES,
			market: { code: place.market.code, name: place.market[locale()], language: place.language },
			allowance,
			description: settings?.description ?? "",
			tone: settings?.tone ?? "",
			demandCheckedAt: settings?.demandCheckedAt?.toISOString() ?? null,
			demandError: settings?.demandError ?? null,
			ideasCheckedAt: settings?.ideasCheckedAt?.toISOString() ?? null,
			wordpress,
		};
	});

export const saveContentContextFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			description: z.string().max(LIMITS.description),
			tone: z.string().max(LIMITS.tone),
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		await saveContentSettings(data.brandId, { description: data.description.trim(), tone: data.tone.trim() });
		return { ok: true };
	});

// ── Demand ─────────────────────────────────────────────────────────────────

export const getPromptDemandFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		return promptDemandList(data.brandId);
	});

export const refreshPromptDemandFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		takeManualSlot(`demand:${data.brandId}`, GAPS.demand);
		return refreshPromptDemand(data.brandId);
	});

// ── Prompt research ────────────────────────────────────────────────────────

export const getPromptIdeasFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		const ideas = await listPromptIdeas(data.brandId);
		return ideas.map((idea) => ({ ...idea, createdAt: idea.createdAt.toISOString() }));
	});

export const researchPromptIdeasFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		takeManualSlot(`ideas:${data.brandId}`, GAPS.ideas);
		return researchPromptIdeas(data.brandId);
	});

const IDEA_ERRORS: Record<string, () => string> = {
	duplicate: () => tl("Ce prompt est déjà suivi (ou presque).", "This prompt is already tracked (or nearly)."),
	idea: () =>
		tl("Cette idée n’est plus disponible. Relancez la recherche.", "This idea is gone. Run the research again."),
};

async function scheduleIdeaPrompt(promptId: string): Promise<void> {
	try {
		await createMultiplePromptJobSchedulers([promptId]);
	} catch (err) {
		console.error("Failed to create the job scheduler for a prompt idea:", err);
	}
}

export const addPromptIdeaFn = createServerFn({ method: "POST" })
	.validator(
		z.object({ brandId: z.string(), ideaId: z.string().uuid(), prompt: z.string().max(LIMITS.prompt).optional() }),
	)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		try {
			const { promptId } = await addIdeaAsPrompt(data.brandId, data.ideaId, data.prompt);
			void scheduleIdeaPrompt(promptId);
			return { ok: true as const, promptId };
		} catch (error) {
			if (error instanceof IdeaError) {
				return { ok: false as const, message: (IDEA_ERRORS[error.message] ?? IDEA_ERRORS.idea)() };
			}
			if (error instanceof WriteDeniedError) return { ok: false as const, message: error.message };
			throw error;
		}
	});

export const dismissPromptIdeaFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), ideaId: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		await dismissIdea(data.brandId, data.ideaId);
		return { ok: true };
	});

// ── Content agent ──────────────────────────────────────────────────────────

export const getContentSuggestionsFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		const [suggestions, drafts] = await Promise.all([
			contentSuggestions(data.brandId, locale()),
			listDrafts(data.brandId),
		]);
		const drafted = new Set(drafts.map((draft) => draft.source.key));
		return suggestions.map((suggestion) => ({ ...suggestion, drafted: drafted.has(suggestion.key) }));
	});

const customTopic = z.object({
	kind: z.enum(KINDS),
	title: z.string().trim().min(1).max(LIMITS.title),
	questions: z.array(z.string().trim().min(1).max(LIMITS.question)).min(1).max(LIMITS.questions),
	targetUrl: z.string().url().max(LIMITS.url).nullable().default(null),
});

function generationMessage(error: unknown): string {
	if (error instanceof QuotaError) {
		return tl(
			`Vous avez utilisé les ${error.limit} générations de contenu de ce mois.`,
			`You have used this month's ${error.limit} content generations.`,
		);
	}
	if (error instanceof ContentError && error.message === "no-llm") {
		return tl(
			"Aucun modèle de langage n’est configuré sur ce serveur.",
			"No language model is configured on this server.",
		);
	}
	return tl(
		"La rédaction a échoué. Réessayez : la génération n’a pas été décomptée.",
		"Writing failed. Try again: the generation was not counted.",
	);
}

export const generateContentDraftFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			/** A suggestion's key, or a topic the customer wrote. */
			key: z.string().max(LIMITS.key).optional(),
			custom: customTopic.optional(),
		}),
	)
	.handler(async ({ data }) => {
		const session = await requireBrandSession(data.brandId);
		takeManualSlot(`content-draft:${data.brandId}`, GAPS.draft);
		const suggestion = data.custom
			? {
					...data.custom,
					key: `custom-${Date.now()}`,
					reason: "",
					promptIds: [],
					competitors: [],
				}
			: (await contentSuggestions(data.brandId, locale())).find((item) => item.key === data.key);
		if (!suggestion) {
			return {
				ok: false as const,
				message: tl("Cette suggestion n’existe plus. Rechargez la page.", "This suggestion is gone. Reload the page."),
			};
		}
		try {
			const draft = await generateContentDraft(data.brandId, suggestion, session.user.id);
			return { ok: true as const, id: draft.id };
		} catch (error) {
			if (!(error instanceof QuotaError)) console.error("[content] generation failed:", error);
			return { ok: false as const, message: generationMessage(error) };
		}
	});

export const listContentDraftsFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		const drafts = await listDrafts(data.brandId);
		return drafts.map((draft) => ({
			id: draft.id,
			kind: draft.kind,
			status: draft.status,
			title: draft.title,
			wordpressLink: draft.wordpressLink,
			wordpressPushedAt: draft.wordpressPushedAt?.toISOString() ?? null,
			deliverableId: draft.deliverableId,
			updatedAt: draft.updatedAt.toISOString(),
		}));
	});

const draftInput = z.object({ brandId: z.string(), id: z.string().uuid() });

export const getContentDraftFn = createServerFn({ method: "GET" })
	.validator(draftInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		const draft = await getDraft(data.brandId, data.id);
		return {
			...draft,
			wordpressPushedAt: draft.wordpressPushedAt?.toISOString() ?? null,
			createdAt: draft.createdAt.toISOString(),
			updatedAt: draft.updatedAt.toISOString(),
		};
	});

export const updateContentDraftFn = createServerFn({ method: "POST" })
	.validator(
		draftInput.extend({
			title: z.string().max(LIMITS.title).optional(),
			metaDescription: z.string().max(LIMITS.meta).optional(),
			markdown: z.string().max(LIMITS.markdown).optional(),
			status: z.enum(STATUSES).optional(),
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		const { brandId, id, ...patch } = data;
		await updateDraft(brandId, id, patch);
		return { ok: true };
	});

export const deleteContentDraftFn = createServerFn({ method: "POST" })
	.validator(draftInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		await deleteDraft(data.brandId, data.id);
		return { ok: true };
	});

function fileName(title: string, extension: string): string {
	const base = words(title.normalize("NFD"))
		.map((word) => [...word].filter((char) => char.charCodeAt(0) < COMBINING_MARKS).join(""))
		.join("-")
		.slice(0, FILE_NAME_CHARS);
	return `${base || "brouillon"}.${extension}`;
}

export const exportContentDraftFn = createServerFn({ method: "GET" })
	.validator(draftInput.extend({ format: z.enum(["markdown", "html"]) }))
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		const draft = await getDraft(data.brandId, data.id);
		if (data.format === "html") {
			return { fileName: fileName(draft.title, "html"), mime: "text/html", content: htmlDocument(draft) };
		}
		return {
			fileName: fileName(draft.title, "md"),
			mime: "text/markdown",
			content: `# ${draft.title}\n\n${draft.markdown}\n`,
		};
	});

// ── WordPress ──────────────────────────────────────────────────────────────

export const saveWordPressFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			siteUrl: z.string().min(1).max(LIMITS.url),
			username: z.string().trim().min(1).max(LIMITS.login),
			password: z.string().max(LIMITS.login).optional(),
			type: z.enum(["posts", "pages"]),
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		takeManualSlot(`wordpress:${data.brandId}`, GAPS.wordpress);
		const { brandId, ...input } = data;
		return saveWordPress(brandId, input);
	});

export const testWordPressFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		takeManualSlot(`wordpress:${data.brandId}`, GAPS.wordpress);
		return testWordPress(data.brandId);
	});

export const removeWordPressFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		await removeWordPress(data.brandId);
		return { ok: true };
	});

export const pushContentDraftFn = createServerFn({ method: "POST" })
	.validator(draftInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		takeManualSlot(`wordpress-push:${data.brandId}`, GAPS.wordpress);
		return pushDraft(data.brandId, data.id);
	});

// ── GEO services ───────────────────────────────────────────────────────────

export const getAttachableDeliverablesFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		return attachableDeliverables(data.brandId);
	});

export const attachContentDraftFn = createServerFn({ method: "POST" })
	.validator(draftInput.extend({ deliverableId: z.string().uuid() }))
	.handler(async ({ data }) => {
		const session = await requireBrandSession(data.brandId);
		try {
			await attachDraftToDeliverable(data.brandId, data.id, data.deliverableId, {
				id: session.user.id,
				name: session.user.name ?? "",
			});
			return { ok: true as const };
		} catch (error) {
			if (error instanceof ContentError) {
				return {
					ok: false as const,
					message: tl("Ce livrable n’accepte plus de brouillon.", "This deliverable no longer takes drafts."),
				};
			}
			throw error;
		}
	});
