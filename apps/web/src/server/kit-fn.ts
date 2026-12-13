/**
 * The Kit GEO page: the plan built from the brand's data, its checklist, the
 * ready-to-use assets and their before/after effect.
 */

import { createServerFn } from "@tanstack/react-start";
import { getLocale, tl } from "@workspace/i18n";
import { ContentError, generationAllowance, QuotaError } from "@workspace/lib/content";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import {
	categoryName,
	cleanProfile,
	delayName,
	gapShare,
	HORIZONS,
	KIT_SOURCES,
	KitError,
	type KitProfile,
	kitProfileSchema,
	kitState,
	levelName,
	saveKitProfile,
} from "@workspace/lib/kit";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { canManageBrand } from "@/lib/auth/brand-admin";
import { requireBrandAdmin, requireBrandSession } from "@/lib/auth/helpers";
import { takeManualSlot } from "@/lib/manual-slot";
import {
	applyAsset,
	brandPlan,
	delegateItem,
	dismissAsset,
	draftPageAsset,
	editAsset,
	itemEffects,
	kitAssetsView,
	refreshKit,
	regenerateRecommendation,
	setItemStatus,
} from "@/server/kit";

const brandInput = z.object({ brandId: z.string() });
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const REFRESH_MINUTES = 10;
const REGENERATE_SECONDS = 10;
const DRAFT_SECONDS = 15;
const APPLY_SECONDS = 3;
/** How often each costly action may be run by hand. */
const GAPS = {
	refresh: REFRESH_MINUTES * MINUTE,
	regenerate: REGENERATE_SECONDS * SECOND,
	draft: DRAFT_SECONDS * SECOND,
	apply: APPLY_SECONDS * SECOND,
} as const;
const KEY_CHARS = 80;
const ITEM_STATUSES = ["todo", "in_progress", "done", "dismissed"] as const;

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

export const getKitFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		const session = await requireBrandSession(data.brandId);
		const lang = locale();
		const [found, state, assets, effects, allowance, canManage] = await Promise.all([
			brandPlan(data.brandId),
			kitState(data.brandId),
			kitAssetsView(data.brandId),
			itemEffects(data.brandId),
			organizationOf(data.brandId).then(generationAllowance),
			canManageBrand(session.user.id, data.brandId),
		]);
		const profile = (state?.profile ?? {}) as KitProfile;
		const meta = {
			evaluatedAt: state?.evaluatedAt?.toISOString() ?? null,
			pagesScanned: state?.pagesScanned ?? 0,
			error: state?.error ?? null,
			profile,
			allowance,
			canManage,
		};
		if (!found) return { ready: false as const, ...meta };
		const { plan, signals } = found;
		const effectByKey = new Map(effects.map((effect) => [effect.key, effect]));
		return {
			ready: true as const,
			...meta,
			marketLanguage: signals.brand.language,
			businessType: signals.profile.businessType ?? null,
			horizons: [...HORIZONS],
			progress: plan.progress,
			counts: plan.counts,
			headline: gapShare(signals),
			thisWeek: plan.thisWeek.map((item) => item.id),
			items: plan.items.map((item) => {
				const recommendation = item.recommendation;
				return {
					id: item.id,
					category: recommendation.category,
					categoryLabel: categoryName(recommendation.category, lang),
					title: recommendation.title[lang],
					why: recommendation.why[lang],
					condition: recommendation.condition[lang],
					action: recommendation.action[lang],
					evidence: item.evaluation.evidence?.[lang] ?? null,
					state: item.evaluation.state,
					status: item.status,
					horizon: item.horizon,
					impact: recommendation.impact,
					impactLabel: levelName(recommendation.impact, lang),
					effort: recommendation.effort,
					effortLabel: levelName(recommendation.effort, lang),
					delayLabel: delayName(recommendation.delay, lang),
					blockedBy: item.blockedBy,
					sources: recommendation.sources.map((id) => KIT_SOURCES[id]),
					effect: effectByKey.get(item.id) ?? null,
				};
			}),
			assets,
		};
	});

export const refreshKitFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		takeManualSlot(`kit-refresh:${data.brandId}`, GAPS.refresh);
		try {
			const created = await refreshKit(data.brandId);
			return { ok: true as const, created };
		} catch (error) {
			console.error("[kit] refresh failed:", error);
			return {
				ok: false as const,
				message: tl(
					"L’analyse a échoué. Vérifiez que le site répond, puis réessayez.",
					"The analysis failed. Check the site responds, then try again.",
				),
			};
		}
	});

const keyInput = brandInput.extend({ key: z.string().min(1).max(KEY_CHARS) });

export const setKitItemStatusFn = createServerFn({ method: "POST" })
	.validator(keyInput.extend({ status: z.enum(ITEM_STATUSES) }))
	.handler(async ({ data }) => {
		const session = await requireBrandSession(data.brandId);
		await setItemStatus(data.brandId, data.key, data.status, session.user.id);
		return { ok: true as const };
	});

export const regenerateKitItemFn = createServerFn({ method: "POST" })
	.validator(keyInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		takeManualSlot(`kit-regenerate:${data.brandId}`, GAPS.regenerate);
		const created = await regenerateRecommendation(data.brandId, data.key).catch((error: unknown) => {
			if (error instanceof KitError) return null;
			throw error;
		});
		return created === null
			? { ok: false as const, message: tl("Lancez d’abord l’analyse.", "Run the analysis first.") }
			: { ok: true as const, created };
	});

export const saveKitProfileFn = createServerFn({ method: "POST" })
	.validator(brandInput.extend({ profile: kitProfileSchema }))
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		await saveKitProfile(data.brandId, cleanProfile(data.profile));
		return { ok: true as const };
	});

const assetInput = brandInput.extend({ id: z.string().uuid() });

export const editKitAssetFn = createServerFn({ method: "POST" })
	.validator(assetInput.extend({ payload: z.record(z.string(), z.unknown()) }))
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		const problems = await editAsset(data.brandId, data.id, data.payload);
		return problems.length ? { ok: false as const, problems } : { ok: true as const };
	});

export const dismissKitAssetFn = createServerFn({ method: "POST" })
	.validator(assetInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		await dismissAsset(data.brandId, data.id);
		return { ok: true as const };
	});

const APPLY_MESSAGES: Record<string, () => string> = {
	"no-channel": () =>
		tl(
			"L’application automatique n’est pas encore disponible : copiez ou téléchargez l’actif.",
			"Automatic apply isn’t available yet: copy or download the asset.",
		),
	"not-supported": () =>
		tl(
			"Ce type d’actif ne peut pas être appliqué automatiquement.",
			"This kind of asset can’t be applied automatically.",
		),
	"not-ready": () => tl("Complétez d’abord les passages « à compléter ».", "First fill in the “to complete” passages."),
};

/** Putting something on the customer's site is for brand admins only. */
export const applyKitAssetFn = createServerFn({ method: "POST" })
	.validator(assetInput)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		takeManualSlot(`kit-apply:${data.brandId}`, GAPS.apply);
		const outcome = await applyAsset(data.brandId, data.id);
		if (outcome.ok) return { ok: true as const };
		const known = outcome.code ? APPLY_MESSAGES[outcome.code] : undefined;
		return {
			ok: false as const,
			message: known
				? known()
				: tl(`L’application a échoué (${outcome.code ?? "erreur"}).`, `Applying failed (${outcome.code ?? "error"}).`),
		};
	});

function draftMessage(error: unknown): string {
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

export const draftKitPageFn = createServerFn({ method: "POST" })
	.validator(assetInput)
	.handler(async ({ data }) => {
		const session = await requireBrandSession(data.brandId);
		takeManualSlot(`kit-draft:${data.brandId}`, GAPS.draft);
		try {
			await draftPageAsset(data.brandId, data.id, session.user.id);
			return { ok: true as const };
		} catch (error) {
			if (!(error instanceof QuotaError)) console.error("[kit] page draft failed:", error);
			return { ok: false as const, message: draftMessage(error) };
		}
	});

export const delegateKitItemFn = createServerFn({ method: "POST" })
	.validator(keyInput)
	.handler(async ({ data }) => {
		const session = await requireBrandSession(data.brandId);
		const actor = { id: session.user.id, name: session.user.name || session.user.email, email: session.user.email };
		const outcome = await delegateItem(actor, data.brandId, data.key);
		return outcome.ok
			? { ok: true as const }
			: {
					ok: false as const,
					code: outcome.code ?? "error",
					message: tl(
						"Aucune mission d’Accompagnement GEO en cours : demandez-en une depuis la page Accompagnement GEO.",
						"No GEO services mission in progress: request one from the GEO Services page.",
					),
				};
	});
