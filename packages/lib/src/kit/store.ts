/**
 * The kit's stored side: the latest signals and the customer's answers, the
 * checklist with its before/after baselines, and the generated assets, kept
 * when applied or edited and replaced when merely proposed.
 */

import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/db";
import {
	geoKitAssets,
	geoKitItems,
	geoKitState,
	type KitAssetKind,
	type KitAssetStatus,
	type KitItemStatus,
} from "../db/schema-kit";
import { type AssetContext, type AssetDraft, assetProblems } from "./assets";
import { KIT_CATALOG, recommendation } from "./catalog";
import { kitPayloads } from "./contract";
import { baselineRange, visibilityWindow } from "./measure";
import type { KitProfile, KitSignals } from "./signals";

export class KitError extends Error {}

const BUSINESS_TYPES = ["local", "ecommerce", "saas", "services"] as const;
const URL_MAX = 500;
const LIST_MAX = 30;
const COUNT_MAX = 1_000_000;
const RATING_MAX = 5;

const optionalUrl = z.union([z.literal(""), z.string().trim().url().max(URL_MAX)]).optional();

export const kitProfileSchema = z.object({
	businessType: z.enum(BUSINESS_TYPES).optional(),
	gbpUrl: optionalUrl,
	reviewCount: z.number().int().min(0).max(COUNT_MAX).optional(),
	ratingValue: z.number().min(0).max(RATING_MAX).optional(),
	wikidataId: z
		.string()
		.trim()
		.refine(
			(value) => value === "" || (value.startsWith("Q") && Number.isInteger(Number(value.slice(1)))),
			"wikidata id",
		)
		.optional(),
	wikipediaUrl: optionalUrl,
	socialProfiles: z.array(z.string().trim().url().max(URL_MAX)).max(LIST_MAX).optional(),
	productFeedUrl: optionalUrl,
	listedOn: z.array(z.string().trim().min(1).max(URL_MAX)).max(LIST_MAX).optional(),
	city: z.string().trim().max(URL_MAX).optional(),
});

/** Empty strings are "not answered". */
export function cleanProfile(input: z.input<typeof kitProfileSchema>): KitProfile {
	const parsed = kitProfileSchema.parse(input);
	return Object.fromEntries(
		Object.entries(parsed).filter(([, value]) => value !== "" && value !== undefined),
	) as KitProfile;
}

export async function kitState(brandId: string) {
	const [row] = await db.select().from(geoKitState).where(eq(geoKitState.brandId, brandId)).limit(1);
	return row ?? null;
}

export async function saveKitProfile(brandId: string, profile: KitProfile): Promise<void> {
	await db
		.insert(geoKitState)
		.values({ brandId, profile: { ...profile } })
		.onConflictDoUpdate({ target: geoKitState.brandId, set: { profile: { ...profile } } });
}

export async function saveKitSignals(brandId: string, signals: KitSignals, now: Date): Promise<void> {
	const values = {
		signals: signals as unknown as Record<string, unknown>,
		evaluatedAt: now,
		pagesScanned: signals.site?.pages.length ?? 0,
		error: null,
	};
	await db
		.insert(geoKitState)
		.values({ brandId, ...values, profile: { ...signals.profile } })
		.onConflictDoUpdate({ target: geoKitState.brandId, set: values });
}

export async function saveKitError(brandId: string, error: string): Promise<void> {
	await db
		.insert(geoKitState)
		.values({ brandId, error })
		.onConflictDoUpdate({ target: geoKitState.brandId, set: { error } });
}

// ── Assets ─────────────────────────────────────────────────────────────────

/** Every asset the catalog proposes for the signals, in the contract's shapes (invalid ones dropped). */
export function draftAssets(
	signals: KitSignals,
	context: AssetContext,
): (AssetDraft & { recommendationKey: string })[] {
	return KIT_CATALOG.filter((item) => item.assets && item.evaluate(signals).state === "triggered").flatMap((item) =>
		(item.assets?.(signals, context) ?? [])
			.filter((asset) => kitPayloads[asset.kind].safeParse(asset.payload).success)
			.map((asset) => ({ ...asset, recommendationKey: item.id })),
	);
}

const KEPT: KitAssetStatus[] = ["approved", "applied", "failed", "reverted", "dismissed"];
const REPLACED: KitAssetStatus[] = ["proposed"];

function assetKey(asset: { recommendationKey: string; kind: string; title: string; target: string | null }): string {
	return [asset.recommendationKey, asset.kind, asset.title, asset.target ?? ""].join("|");
}

/**
 * Replaces the proposed assets of the given recommendations (all, when none given) with fresh drafts.
 * One the customer approved, edited, applied or dismissed is never overwritten nor proposed again.
 */
export async function storeAssets(
	brandId: string,
	drafts: readonly (AssetDraft & { recommendationKey: string })[],
	only?: readonly string[],
): Promise<number> {
	return db.transaction(async (tx) => {
		const scope = only ? inArray(geoKitAssets.recommendationKey, [...only]) : undefined;
		const kept = await tx
			.select({
				recommendationKey: geoKitAssets.recommendationKey,
				kind: geoKitAssets.kind,
				title: geoKitAssets.title,
				target: geoKitAssets.target,
			})
			.from(geoKitAssets)
			.where(and(eq(geoKitAssets.brandId, brandId), inArray(geoKitAssets.status, KEPT), scope));
		const keptKeys = new Set(kept.map(assetKey));
		await tx
			.delete(geoKitAssets)
			.where(and(eq(geoKitAssets.brandId, brandId), inArray(geoKitAssets.status, REPLACED), scope));
		const fresh = drafts.filter(
			(asset) => (!only || only.includes(asset.recommendationKey)) && !keptKeys.has(assetKey(asset)),
		);
		if (!fresh.length) return 0;
		await tx.insert(geoKitAssets).values(
			fresh.map((asset) => ({
				brandId,
				recommendationKey: asset.recommendationKey,
				kind: asset.kind,
				title: asset.title,
				target: asset.target,
				payload: asset.payload as Record<string, unknown>,
				notes: asset.notes.join("\n") || null,
			})),
		);
		return fresh.length;
	});
}

export type KitAssetRow = typeof geoKitAssets.$inferSelect;

export async function listKitAssets(brandId: string): Promise<KitAssetRow[]> {
	return db.select().from(geoKitAssets).where(eq(geoKitAssets.brandId, brandId)).orderBy(asc(geoKitAssets.createdAt));
}

export async function kitAsset(brandId: string, id: string): Promise<KitAssetRow> {
	const [row] = await db
		.select()
		.from(geoKitAssets)
		.where(and(eq(geoKitAssets.brandId, brandId), eq(geoKitAssets.id, id)))
		.limit(1);
	if (!row) throw new KitError("not-found");
	return row;
}

/**
 * The customer's edit, checked against the contract; an edited asset is approved, so regeneration keeps it.
 * An applied one stays applied, with what undoes it: the site keeps the applied version until the new one is applied.
 */
export async function editKitAsset(brandId: string, id: string, payload: unknown): Promise<string[]> {
	const asset = await kitAsset(brandId, id);
	const parsed = kitPayloads[asset.kind as KitAssetKind].safeParse(payload);
	if (!parsed.success) return parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
	const status = asset.status === "applied" ? {} : { status: "approved" as const };
	await db
		.update(geoKitAssets)
		.set({ payload: parsed.data as Record<string, unknown>, ...status, updatedAt: new Date() })
		.where(and(eq(geoKitAssets.brandId, brandId), eq(geoKitAssets.id, id)));
	return [];
}

export async function setKitAssetStatus(
	brandId: string,
	id: string,
	status: KitAssetStatus,
	extra: { appliedVia?: string | null; error?: string | null } = {},
): Promise<void> {
	await db
		.update(geoKitAssets)
		.set({
			status,
			updatedAt: new Date(),
			...(status === "applied" ? { appliedAt: new Date(), error: null } : {}),
			...(extra.appliedVia !== undefined ? { appliedVia: extra.appliedVia } : {}),
			...(extra.error !== undefined ? { error: extra.error } : {}),
		})
		.where(and(eq(geoKitAssets.brandId, brandId), eq(geoKitAssets.id, id)));
}

export function assetReadiness(asset: Pick<KitAssetRow, "kind" | "payload">): string[] {
	return assetProblems(asset.kind as KitAssetKind, asset.payload);
}

// ── Checklist ──────────────────────────────────────────────────────────────

export type KitItemRow = typeof geoKitItems.$inferSelect;

export async function listKitItems(brandId: string): Promise<KitItemRow[]> {
	return db.select().from(geoKitItems).where(eq(geoKitItems.brandId, brandId));
}

/**
 * Records the customer's tick. Marking an item done stores the visibility on its questions over
 * the 28 days before, so the effect can be shown later.
 */
export async function setKitItemStatus(
	brandId: string,
	key: string,
	status: KitItemStatus,
	options: { userId: string | null; promptIds: readonly string[]; now?: Date },
): Promise<void> {
	if (!recommendation(key)) throw new KitError("recommendation");
	const now = options.now ?? new Date();
	const done = status === "done";
	const range = baselineRange(now);
	const baseline = done ? await visibilityWindow(brandId, options.promptIds, range.from, range.to) : null;
	const values = {
		status,
		promptIds: [...options.promptIds],
		baseline,
		doneAt: done ? now : null,
		doneBy: done ? options.userId : null,
		updatedAt: now,
	};
	await db
		.insert(geoKitItems)
		.values({ brandId, recommendationKey: key, ...values })
		.onConflictDoUpdate({ target: [geoKitItems.brandId, geoKitItems.recommendationKey], set: values });
}

export async function markKitItemDelegated(brandId: string, key: string, requestId: string): Promise<void> {
	if (!recommendation(key)) throw new KitError("recommendation");
	await db
		.insert(geoKitItems)
		.values({ brandId, recommendationKey: key, status: "in_progress", delegatedTo: requestId })
		.onConflictDoUpdate({
			target: [geoKitItems.brandId, geoKitItems.recommendationKey],
			set: { status: "in_progress", delegatedTo: requestId, updatedAt: new Date() },
		});
}
