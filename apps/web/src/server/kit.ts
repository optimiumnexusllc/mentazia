/**
 * The GEO kit for one brand: reads its signals (with the site audit and the
 * cited-domain ranking that live in the web app), stores the plan's assets, and
 * builds what the page and the download show.
 */

import { payloadHash } from "@workspace/lib/apply";
import { contentSettings, generateContentDraft } from "@workspace/lib/content";
import { db } from "@workspace/lib/db/db";
import { brands, geoServiceRequests } from "@workspace/lib/db/schema";
import type { KitAssetKind, KitItemStatus } from "@workspace/lib/db/schema-kit";
import {
	adviceOnly,
	assetReadiness,
	buildPlan,
	buildZip,
	collectSignals,
	draftAssets,
	type ExportAsset,
	editKitAsset,
	effectOf,
	type KitAssetRow,
	KitError,
	type KitProfile,
	type KitSignals,
	kitArchive,
	kitAsset,
	kitPayloads,
	kitState,
	listKitAssets,
	listKitItems,
	markKitItemDelegated,
	type Plan,
	pageFromDraft,
	recommendation,
	saveKitError,
	saveKitSignals,
	setKitAssetStatus,
	setKitItemStatus,
	slugify,
	storeAssets,
	suggestionFor,
	visibilityWindow,
} from "@workspace/lib/kit";
import { and, desc, eq, inArray } from "drizzle-orm";
import { topCitedDomains } from "@/server/citation-scope";
import { type Actor, clientComment } from "@/server/geo-services";
import { auditBrandSite } from "@/server/site-audit";

async function description(brandId: string): Promise<string> {
	return (await contentSettings(brandId))?.description ?? "";
}

async function storedSignals(brandId: string): Promise<KitSignals | null> {
	const state = await kitState(brandId);
	return (state?.signals as KitSignals | null | undefined) ?? null;
}

/** Reads everything again (site included) and replaces the proposed assets. */
export async function refreshKit(brandId: string, now = new Date()): Promise<number> {
	const state = await kitState(brandId);
	const profile = (state?.profile ?? {}) as KitProfile;
	try {
		const signals = await collectSignals(brandId, profile, {
			audit: async () => {
				const result = await auditBrandSite(brandId, false);
				return result.checks.map((check) => ({ id: check.id, status: check.status, details: check.details }));
			},
			citedDomains: async () => (await topCitedDomains(brandId)).domains,
			now,
		});
		await saveKitSignals(brandId, signals, now);
		return storeAssets(brandId, draftAssets(signals, { description: await description(brandId) }));
	} catch (error) {
		await saveKitError(brandId, error instanceof Error ? error.message.slice(0, ERROR_CHARS) : "error");
		throw error;
	}
}

const ERROR_CHARS = 300;

/** New drafts for one recommendation from the stored signals, without reading the site again. */
export async function regenerateRecommendation(brandId: string, key: string): Promise<number> {
	const signals = await storedSignals(brandId);
	if (!signals || !recommendation(key)) throw new KitError("not-ready");
	const state = await kitState(brandId);
	const withProfile = { ...signals, profile: { ...signals.profile, ...(state?.profile as KitProfile) } };
	return storeAssets(brandId, draftAssets(withProfile, { description: await description(brandId) }), [key]);
}

// ── Plan view ──────────────────────────────────────────────────────────────

export async function brandPlan(brandId: string): Promise<{ plan: Plan; signals: KitSignals } | null> {
	const [signals, items, state] = await Promise.all([storedSignals(brandId), listKitItems(brandId), kitState(brandId)]);
	if (!signals) return null;
	const merged = { ...signals, profile: { ...signals.profile, ...(state?.profile as KitProfile) } };
	const statuses = new Map(items.map((item) => [item.recommendationKey, item.status as KitItemStatus]));
	return { plan: buildPlan(merged, statuses), signals: merged };
}

export interface ItemEffect {
	key: string;
	state: "too-early" | "no-data" | "measured";
	before: number | null;
	after: number | null;
	delta: number | null;
	daysSince: number;
}

/** Before/after visibility for every item marked done. */
export async function itemEffects(brandId: string, now = new Date()): Promise<ItemEffect[]> {
	const done = (await listKitItems(brandId)).filter((item) => item.status === "done" && item.doneAt);
	return Promise.all(
		done.map(async (item) => {
			const doneAt = item.doneAt ?? now;
			const current = await visibilityWindow(brandId, item.promptIds, doneAt, now);
			return { key: item.recommendationKey, ...effectOf(item.baseline ?? null, current, doneAt, now) };
		}),
	);
}

export interface AssetView {
	id: string;
	recommendationKey: string;
	kind: KitAssetKind;
	title: string;
	target: string | null;
	status: string;
	notes: string | null;
	/** The payload as JSON text: its shape depends on the kind (see the shared contract). */
	payload: string;
	/** Placeholders or invalid markup left: it can be copied, not applied. */
	problems: string[];
	/** It can go on the site (not just advice): editing or dismissing it is for admins. */
	applicable: boolean;
	canApply: boolean;
	/** Applied, then edited: the site still has the applied version. */
	modifiedSinceApplied: boolean;
	canDraft: boolean;
	appliedAt: string | null;
	error: string | null;
}

function appliedHash(row: KitAssetRow): string | null {
	const hash = row.revertData?.payloadHash;
	return typeof hash === "string" ? hash : null;
}

export function isApplicable(row: { kind: string; payload: unknown }): boolean {
	return !adviceOnly(row.kind, row.payload);
}

export function assetView(row: KitAssetRow): AssetView {
	const kind = row.kind as KitAssetKind;
	const problems = assetReadiness(row);
	const applicable = isApplicable(row);
	const hash = appliedHash(row);
	return {
		id: row.id,
		recommendationKey: row.recommendationKey,
		kind,
		title: row.title,
		target: row.target,
		status: row.status,
		notes: row.notes,
		payload: JSON.stringify(row.payload),
		problems,
		applicable,
		canApply: applicable && !problems.length,
		modifiedSinceApplied: row.status === "applied" && hash !== null && hash !== payloadHash(row.kind, row.payload),
		canDraft: kind === "page",
		appliedAt: row.appliedAt?.toISOString() ?? null,
		error: row.error,
	};
}

export async function kitAssetsView(brandId: string): Promise<AssetView[]> {
	return (await listKitAssets(brandId)).map(assetView);
}

// ── Actions ────────────────────────────────────────────────────────────────

export async function setItemStatus(
	brandId: string,
	key: string,
	status: KitItemStatus,
	userId: string,
): Promise<void> {
	const found = await brandPlan(brandId);
	const item = found?.plan.items.find((entry) => entry.id === key);
	await setKitItemStatus(brandId, key, status, { userId, promptIds: item?.evaluation.promptIds ?? [] });
}

/** Changing what can go on the customer's site is for brand admins; plain advice stays open to every member. */
export async function assetChangeNeedsAdmin(brandId: string, id: string, payload?: unknown): Promise<boolean> {
	const asset = await kitAsset(brandId, id);
	const next = payload === undefined ? asset : { kind: asset.kind, payload };
	return asset.status === "applied" || isApplicable(asset) || isApplicable(next);
}

export async function editAsset(brandId: string, id: string, payload: unknown): Promise<string[]> {
	return editKitAsset(brandId, id, payload);
}

/** An applied asset is undone first: dismissing it would leave the change on the site with no way to undo it here. */
export async function dismissAsset(brandId: string, id: string): Promise<void> {
	const asset = await kitAsset(brandId, id);
	if (asset.status === "applied") throw new KitError("applied");
	await setKitAssetStatus(brandId, id, "dismissed");
}

/** A full page written by the content agent within the monthly allowance, in place of the skeleton. */
export async function draftPageAsset(brandId: string, id: string, userId: string): Promise<void> {
	const asset = await kitAsset(brandId, id);
	const previous = kitPayloads.page.safeParse(asset.payload);
	if (asset.kind !== "page" || !previous.success) throw new KitError("not-a-page");
	const signals = await storedSignals(brandId);
	const proposed = signals
		? draftAssets(signals, { description: await description(brandId) }).find((draft) => draft.title === asset.title)
		: undefined;
	const item = recommendation(asset.recommendationKey);
	const reason = item ? item.why.fr : asset.title;
	const draft = await generateContentDraft(brandId, suggestionFor(asset, proposed?.agent, reason), userId);
	await editKitAsset(brandId, id, pageFromDraft(draft, previous.data));
}

const OPEN_MISSIONS = ["new", "proposal", "active", "paused"];

/** Hands an item to the GEO services team as a comment on the brand's open mission. */
export async function delegateItem(
	actor: Actor,
	brandId: string,
	key: string,
): Promise<{ ok: boolean; code?: string }> {
	const item = recommendation(key);
	if (!item) throw new KitError("recommendation");
	const [mission] = await db
		.select({ id: geoServiceRequests.id })
		.from(geoServiceRequests)
		.where(and(eq(geoServiceRequests.brandId, brandId), inArray(geoServiceRequests.status, OPEN_MISSIONS)))
		.orderBy(desc(geoServiceRequests.createdAt))
		.limit(1);
	if (!mission) return { ok: false, code: "no-mission" };
	const assets = (await listKitAssets(brandId)).filter((asset) => asset.recommendationKey === key);
	const body = [
		`Kit GEO — à prendre en charge : ${item.title.fr}`,
		"",
		item.action.fr,
		...(assets.length ? ["", "Actifs prêts dans le Kit GEO :", ...assets.map((asset) => `- ${asset.title}`)] : []),
	].join("\n");
	await clientComment(actor, mission.id, null, body);
	await markKitItemDelegated(brandId, key, mission.id);
	return { ok: true };
}

// ── Export ─────────────────────────────────────────────────────────────────

function exportAsset(row: KitAssetRow): ExportAsset {
	return {
		id: row.id,
		recommendationKey: row.recommendationKey,
		kind: row.kind as KitAssetKind,
		title: row.title,
		target: row.target,
		payload: row.payload,
		notes: row.notes,
		status: row.status,
	};
}

export async function exportKit(
	brandId: string,
	locale: "fr" | "en",
): Promise<{ bytes: Buffer; filename: string } | null> {
	const [found, assets, [brand]] = await Promise.all([
		brandPlan(brandId),
		listKitAssets(brandId),
		db.select({ name: brands.name }).from(brands).where(eq(brands.id, brandId)).limit(1),
	]);
	if (!found || !brand) return null;
	const bytes = buildZip(kitArchive(found.plan, assets.map(exportAsset), locale, brand.name));
	const prefix = locale === "en" ? "geo-kit" : "kit-geo";
	return { bytes, filename: `${prefix}-${slugify(brand.name)}.zip` };
}
