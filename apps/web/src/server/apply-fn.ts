/**
 * "Appliqué sur votre site": applying kit assets to the brand's site, undoing
 * them, checking them on the public page, the history, and the WordPress and
 * hosted channels. Every change is for org admins; reading is for members.
 */

import { createServerFn } from "@tanstack/react-start";
import {
	type ApplyChannel,
	type ApplyPreview,
	AUDITED_KINDS,
	applyAsset,
	applyHistory,
	type ChangeLine,
	type ChannelInfo,
	channelFor,
	createPairing,
	forgetPairing,
	previewAsset,
	refreshWordPress,
	revertAsset,
	type Verification,
	verifyAfterApply,
	verifyApplied,
} from "@workspace/lib/apply";
import { z } from "zod";
import { canManageBrand } from "@/lib/auth/brand-admin";
import { requireBrandAdmin, requireBrandSession, requireBrandWrite } from "@/lib/auth/helpers";
import { takeManualSlot } from "@/lib/manual-slot";
import { auditBrandSite } from "@/server/site-audit";

export interface ApplyEventView {
	readonly id: string;
	readonly assetId: string | null;
	readonly assetKind: string;
	readonly assetTitle: string;
	readonly target: string | null;
	readonly action: "apply" | "revert" | "verify";
	readonly channel: ApplyChannel;
	readonly mode: "draft" | "publish" | null;
	readonly outcome: "ok" | "failed" | "unchanged";
	readonly actorUserId: string | null;
	readonly detail: string | null;
	readonly changes: readonly ChangeLine[];
	readonly verification: Verification | null;
	readonly createdAt: string;
}

export interface DriverStateView {
	readonly id: string;
	readonly label: string;
	readonly ready: boolean;
	readonly publishAllowed: boolean;
}

export interface ApplyChannelsView extends Omit<ChannelInfo, "drivers"> {
	readonly canManage: boolean;
	readonly drivers: readonly DriverStateView[];
}

export interface ApplyOutcomeView {
	readonly outcome: "applied" | "unchanged";
	readonly channel: ApplyChannel;
	readonly liveStatus: "draft" | "live" | null;
	readonly link: string | null;
	readonly note: string | null;
	readonly verification: Verification | null;
	readonly auditScore: number | null;
}

const brandInput = z.object({ brandId: z.string().min(1) });
const assetInput = brandInput.extend({ assetId: z.string().uuid() });
// A built-in channel or a registered driver's id. Matches "wordpress", "shopify", "edge"; rejects "Shopify", "a b".
// https://regex101.com/?flavor=javascript&regex=%5E%5Ba-z%5D%5Ba-z0-9-%5D%7B1%2C30%7D%24&flags=gm&testString=wordpress%0Ashopify%0AShopify%0Aa%20b
const channelInput = z
	.string()
	.regex(/^[a-z][a-z0-9-]{1,30}$/)
	.optional();
const CHECK_GAP_MS = 10_000;
const PAIRING_GAP_MS = 5_000;
const HISTORY_MAX = 200;

function asLines(value: unknown): ChangeLine[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((line) => {
		if (!line || typeof line !== "object" || !("label" in line)) return [];
		const record = line as Record<string, unknown>;
		const text = (key: string) => (typeof record[key] === "string" ? (record[key] as string) : null);
		return [{ label: String(record.label), before: text("before"), after: text("after") }];
	});
}

function asVerification(value: unknown): Verification | null {
	return value && typeof value === "object" && "status" in value && "checks" in value ? (value as Verification) : null;
}

const ACTIONS = new Set(["apply", "revert", "verify"]);

export const getApplyChannelsFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<ApplyChannelsView> => {
		const session = await requireBrandSession(data.brandId);
		const [channels, canManage] = await Promise.all([
			channelFor(data.brandId),
			canManageBrand(session.user.id, data.brandId),
		]);
		const drivers = channels.drivers.map(({ id, label, ready, publishAllowed }) => ({
			id,
			label,
			ready,
			publishAllowed,
		}));
		return { ...channels, drivers, canManage };
	});

export const getApplyHistoryFn = createServerFn({ method: "GET" })
	.validator(
		brandInput.extend({
			assetId: z.string().uuid().optional(),
			limit: z.number().int().min(1).max(HISTORY_MAX).optional(),
		}),
	)
	.handler(async ({ data }): Promise<ApplyEventView[]> => {
		await requireBrandSession(data.brandId);
		const events = await applyHistory(data.brandId, { assetId: data.assetId, limit: data.limit });
		return events
			.filter((event) => ACTIONS.has(event.action))
			.map((event) => ({
				id: event.id,
				assetId: event.assetId,
				assetKind: event.assetKind,
				assetTitle: event.assetTitle,
				target: event.target,
				action: event.action as ApplyEventView["action"],
				channel: event.channel as ApplyChannel,
				mode: event.mode as ApplyEventView["mode"],
				outcome: event.outcome as ApplyEventView["outcome"],
				actorUserId: event.actorUserId,
				detail: event.detail,
				changes: event.action === "verify" ? [] : asLines(event.after),
				verification: event.action === "verify" ? asVerification(event.after) : null,
				createdAt: event.createdAt.toISOString(),
			}));
	});

export const previewAssetFn = createServerFn({ method: "POST" })
	.validator(assetInput.extend({ mode: z.enum(["draft", "publish"]).default("draft"), channel: channelInput }))
	.handler(async ({ data }): Promise<ApplyPreview> => {
		const session = await requireBrandAdmin(data.brandId);
		return previewAsset(data.brandId, data.assetId, {
			mode: data.mode,
			channel: data.channel,
			actorUserId: session.user.id,
		});
	});

/** The technical audit is cached for ten minutes; after a site-wide change it runs again so the score moves. */
async function rerunAudit(brandId: string, kind: string, verification: Verification | null): Promise<number | null> {
	if (!AUDITED_KINDS.has(kind) || verification?.status !== "ok") return null;
	try {
		return (await auditBrandSite(brandId, true)).score;
	} catch {
		return null;
	}
}

async function checkAfterApply(brandId: string, assetId: string, actorUserId: string): Promise<Verification | null> {
	try {
		return await verifyAfterApply(brandId, assetId, { actorUserId });
	} catch {
		return null;
	}
}

export const applyAssetFn = createServerFn({ method: "POST" })
	.validator(
		assetInput.extend({
			mode: z.enum(["draft", "publish"]).default("draft"),
			channel: channelInput,
			confirmPublish: z.boolean().default(false),
		}),
	)
	.handler(async ({ data }): Promise<ApplyOutcomeView> => {
		const session = await requireBrandAdmin(data.brandId);
		const result = await applyAsset(data.brandId, data.assetId, {
			mode: data.mode,
			channel: data.channel,
			confirmPublish: data.confirmPublish,
			actorUserId: session.user.id,
		});
		const verification =
			result.channel === "manual" ? null : await checkAfterApply(data.brandId, data.assetId, session.user.id);
		const history = await applyHistory(data.brandId, { assetId: data.assetId, limit: 1 });
		const auditScore = await rerunAudit(data.brandId, history[0]?.assetKind ?? "", verification);
		return {
			outcome: result.outcome,
			channel: result.channel,
			liveStatus: result.liveStatus,
			link: result.link,
			note: result.note,
			verification,
			auditScore,
		};
	});

export const revertAssetFn = createServerFn({ method: "POST" })
	.validator(assetInput)
	.handler(async ({ data }) => {
		const session = await requireBrandAdmin(data.brandId);
		return revertAsset(data.brandId, data.assetId, { actorUserId: session.user.id });
	});

export const verifyAssetFn = createServerFn({ method: "POST" })
	.validator(assetInput)
	.handler(async ({ data }): Promise<{ verification: Verification; auditScore: number | null }> => {
		const session = await requireBrandWrite(data.brandId);
		takeManualSlot(`apply-verify:${data.assetId}`, CHECK_GAP_MS);
		const verification = await verifyApplied(data.brandId, data.assetId, { actorUserId: session.user.id });
		const [event] = await applyHistory(data.brandId, { assetId: data.assetId, limit: 1 });
		return { verification, auditScore: await rerunAudit(data.brandId, event?.assetKind ?? "", verification) };
	});

export const createWordPressPairingFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<{ code: string }> => {
		const session = await requireBrandAdmin(data.brandId);
		takeManualSlot(`wordpress-pairing:${data.brandId}`, PAIRING_GAP_MS);
		return createPairing(data.brandId, session.user.id);
	});

export const checkWordPressFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		takeManualSlot(`wordpress-check:${data.brandId}`, CHECK_GAP_MS);
		const status = await refreshWordPress(data.brandId);
		return { capabilities: status.capabilities };
	});

export const forgetWordPressFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		await forgetPairing(data.brandId);
		return { ok: true };
	});
