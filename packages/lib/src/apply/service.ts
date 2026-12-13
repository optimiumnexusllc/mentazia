/**
 * Putting a kit asset on the brand's site, and taking it off again: through
 * the WordPress extension when it is connected, as a file Mentazia hosts, or
 * by hand. Every attempt is logged with who, when, what, before and after.
 */

import "../connectors/register";
import { isOrgAdminRole } from "@workspace/config/roles";
import { tl } from "@workspace/i18n";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db/db";
import { brands, member } from "../db/schema";
import { type ApplyEvent, applyEvents, type WordPressCapabilities } from "../db/schema-apply";
import { geoKitAssets } from "../db/schema-kit";
import { edgeSupports } from "../edge/manifest";
import { EDGE_FEATURE_OF, edgeChangeLines } from "../edge/preview";
import { type EdgeChannel, edgeChannel, touchEdge } from "../edge/state";
import { verifiedDomain } from "../search-engines/site-ownership";
import { siteDomain } from "../search-engines/site-verification";
import { normalizeAuditUrl } from "../site-audit/safe-fetch";
import { ApplyError, type ApplyErrorCode } from "./errors";
import {
	hostedFile,
	hostedSupports,
	hostedToken,
	hostedUrl,
	hostedWrite,
	LLMS_PATH,
	putHostedFile,
	removeHostedFile,
	schemaSnippet,
} from "./hosted";
import { type ManualGuide, manualGuide } from "./manual";
import {
	BUILTIN_CHANNELS,
	type ChangeLine,
	type ChannelDriver,
	channelDriver,
	channelDrivers,
	type DriverContext,
	type DriverState,
	type DriverUndone,
	type Transport,
} from "./registry";
import {
	AssetValidationError,
	assetUrl,
	isContentChange,
	payloadHash,
	type ValidAsset,
	validateAsset,
} from "./validate";
import { type Verification, type VerifyDeps, verifyAsset } from "./verify";
import {
	type ApplyMode,
	callWordPress,
	checkWordPress,
	type WordPressDeps,
	type WordPressStatus,
	wordPressLink,
	wordPressPayload,
	wordPressSupports,
} from "./wordpress";

/** A built-in channel, or the id of a registered driver (shopify, github, edge…). */
export type ApplyChannel = (typeof BUILTIN_CHANNELS)[number] | (string & {});
export type { ChangeLine } from "./registry";
export type WordPressState = "unverified" | "not-paired" | "pending" | "error" | "disabled" | "connected";

export interface ChannelInfo {
	readonly verified: boolean;
	readonly domain: string | null;
	readonly wordpress: {
		readonly state: WordPressState;
		readonly capabilities: WordPressCapabilities | null;
		readonly checkedAt: string | null;
		readonly codeHint: string | null;
		readonly lastError: string | null;
	};
	readonly edge: EdgeChannel;
	readonly hosted: { readonly snippet: string; readonly llmsUrl: string };
	readonly manual: true;
	/** Registered channels the brand has set up (Shopify, Webflow, Ghost, GitHub, webhook…). */
	readonly drivers: readonly DriverState[];
}

export interface ApplyOptions {
	readonly mode: ApplyMode;
	readonly actorUserId: string;
	/** Defaults to the best channel available for the asset's kind. */
	readonly channel?: ApplyChannel;
	/** The person ticked "publish now" for a content change; required with mode "publish". */
	readonly confirmPublish?: boolean;
}

export interface ApplyPreview {
	readonly channel: ApplyChannel;
	readonly channels: readonly ApplyChannel[];
	readonly contentChange: boolean;
	readonly publishAllowed: boolean;
	readonly changes: readonly ChangeLine[];
	readonly guide: ManualGuide;
	readonly alreadyApplied: boolean;
}

export interface ApplyResult {
	readonly outcome: "applied" | "unchanged";
	readonly channel: ApplyChannel;
	readonly mode: ApplyMode | null;
	readonly eventId: string;
	readonly liveStatus: "draft" | "live" | null;
	readonly link: string | null;
	/** What the channel wants the person to know next (a pull request to merge, a site to publish). */
	readonly note: string | null;
}

export interface ServiceDeps {
	readonly wordpress?: WordPressDeps;
	readonly verify?: VerifyDeps;
	/** For registered drivers: their HTTP exchanges, waits and clock. */
	readonly transport?: Transport;
	readonly sleep?: (ms: number) => Promise<void>;
	readonly now?: () => number;
}

interface RevertData {
	readonly channel: ApplyChannel;
	readonly mode: ApplyMode | null;
	readonly payloadHash: string;
	readonly answer: Record<string, unknown> | null;
	readonly hostedPath: string | null;
	readonly previousBody: string | null;
	readonly previousType: string | null;
	/** The asset whose version was there before, so it owns the file again once this one is undone. */
	readonly previousAssetId?: string | null;
	/** What a registered driver needs to undo its change. */
	readonly driverUndo?: Record<string, unknown> | null;
	/** An undo that waits for someone else (a revert pull request to merge): the change is still there. */
	readonly undoPending?: { readonly link: string | null; readonly note: string } | null;
	readonly [key: string]: unknown;
}

type AssetRow = typeof geoKitAssets.$inferSelect;

const RATE_WINDOW_MS = 600_000;
const RATE_LIMIT = 30;
const MAX_HISTORY = 200;
const DEFAULT_HISTORY = 50;
const PREVIEW_CHARS = 4_000;
const recentActions = new Map<string, number[]>();
const inFlight = new Set<string>();

/** Defense in depth: the server functions check the session, this checks the role again. */
export async function assertApplyAdmin(actorUserId: string, brandId: string): Promise<void> {
	const [row] = await db
		.select({ role: member.role })
		.from(brands)
		.innerJoin(member, and(eq(member.organizationId, brands.organizationId), eq(member.userId, actorUserId)))
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!isOrgAdminRole(row?.role)) throw new ApplyError("forbidden");
}

/** In memory: a restart resets the counters, which only loosens the limit for a moment. */
export function takeApplySlot(brandId: string, now = Date.now()): void {
	const recent = (recentActions.get(brandId) ?? []).filter((at) => now - at < RATE_WINDOW_MS);
	if (recent.length >= RATE_LIMIT) throw new ApplyError("rate-limited");
	recentActions.set(brandId, [...recent, now]);
}

async function withLock<TResult>(assetId: string, work: () => Promise<TResult>): Promise<TResult> {
	if (inFlight.has(assetId)) throw new ApplyError("busy");
	inFlight.add(assetId);
	try {
		return await work();
	} finally {
		inFlight.delete(assetId);
	}
}

async function loadAsset(brandId: string, assetId: string): Promise<AssetRow> {
	const [row] = await db
		.select()
		.from(geoKitAssets)
		.where(and(eq(geoKitAssets.id, assetId), eq(geoKitAssets.brandId, brandId)))
		.limit(1);
	if (!row) throw new ApplyError("not-found");
	return row;
}

async function brandSite(brandId: string): Promise<{ origin: string; domain: string | null; verified: boolean }> {
	const [brand] = await db.select({ website: brands.website }).from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!brand) throw new ApplyError("not-found");
	const verified = await verifiedDomain(brandId);
	let origin = "";
	try {
		origin = normalizeAuditUrl(brand.website).origin;
	} catch {
		origin = "";
	}
	return { origin, domain: verified ?? siteDomain(brand.website), verified: Boolean(verified) };
}

const VALIDATION_TO_APPLY: Partial<Record<AssetValidationError["code"], ApplyError["code"]>> = {
	"off-domain": "domain-mismatch",
	"too-large": "too-large",
	"unsafe-text": "unsafe-text",
};

function validated(row: AssetRow, domain: string | null): ValidAsset {
	if (!domain) throw new ApplyError("unverified");
	try {
		return validateAsset(row.kind, row.payload, domain);
	} catch (error) {
		if (error instanceof AssetValidationError) {
			const code = VALIDATION_TO_APPLY[error.code] ?? "invalid";
			throw new ApplyError(code, { cause: error, detail: error.message });
		}
		throw error;
	}
}

function wordPressState(verified: boolean, link: Awaited<ReturnType<typeof wordPressLink>>): WordPressState {
	if (!verified) return "unverified";
	if (!link) return "not-paired";
	if (link.status === "connected" && link.capabilities && !link.capabilities.applyEnabled) return "disabled";
	const known: readonly WordPressState[] = ["pending", "error", "connected"];
	return known.find((state) => state === link.status) ?? "pending";
}

async function driverStates(brandId: string): Promise<DriverState[]> {
	const states = await Promise.all(channelDrivers().map((driver) => driver.state(brandId)));
	return states.filter((state): state is DriverState => state !== null);
}

export async function channelFor(brandId: string): Promise<ChannelInfo> {
	const [site, link, token, drivers, edge] = await Promise.all([
		brandSite(brandId),
		wordPressLink(brandId),
		hostedToken(brandId),
		driverStates(brandId),
		edgeChannel(brandId),
	]);
	return {
		verified: site.verified,
		domain: site.domain,
		wordpress: {
			state: wordPressState(site.verified, link),
			capabilities: link?.capabilities ?? null,
			checkedAt: link?.checkedAt?.toISOString() ?? null,
			codeHint: link?.secretHint ?? null,
			lastError: link?.lastError ?? null,
		},
		edge,
		hosted: { snippet: schemaSnippet(token), llmsUrl: hostedUrl(token, LLMS_PATH) },
		manual: true,
		drivers: site.verified ? drivers : drivers.map((state) => ({ ...state, ready: false })),
	};
}

function readyDriver(info: ChannelInfo, id: string, asset: ValidAsset): DriverState | null {
	const state = info.drivers.find((item) => item.id === id && item.ready);
	const driver = channelDriver(id);
	return state && driver?.supports(asset, state) ? state : null;
}

/** The installed interceptor can place this element: its kind, and the feature on the brand's platform. */
function edgeReady(asset: ValidAsset, info: ChannelInfo): boolean {
	const feature = EDGE_FEATURE_OF[asset.kind];
	if (info.edge.state !== "installed" || !info.verified || !feature || !edgeSupports(asset)) return false;
	return Boolean(info.edge.features?.[feature]);
}

function wooReady(kind: ValidAsset["kind"], capabilities: WordPressCapabilities | null): boolean {
	return kind !== "product-feed" || Boolean(capabilities?.woocommerce);
}

/** The channels that can apply this asset, best first. */
export function channelsFor(asset: ValidAsset, info: ChannelInfo): ApplyChannel[] {
	const kind = asset.kind;
	const wordpress =
		info.wordpress.state === "connected" && wordPressSupports(kind) && wooReady(kind, info.wordpress.capabilities);
	const drivers = info.drivers.filter((state) => readyDriver(info, state.id, asset)).map((state) => state.id);
	return [
		...(wordpress ? (["wordpress"] as const) : []),
		...drivers,
		...(edgeReady(asset, info) ? (["edge"] as const) : []),
		...(hostedSupports(asset) ? (["hosted"] as const) : []),
		"manual" as const,
	];
}

const WORDPRESS_REFUSAL: Partial<Record<WordPressState, ApplyError["code"]>> = {
	unverified: "unverified",
	disabled: "wp-disabled",
};

function pickChannel(asset: ValidAsset, info: ChannelInfo, requested?: ApplyChannel): ApplyChannel {
	const available = channelsFor(asset, info);
	if (requested && !available.includes(requested)) throw new ApplyError(refusalFor(requested, info));
	return requested ?? (available[0] as ApplyChannel);
}

function refusalFor(requested: ApplyChannel, info: ChannelInfo): ApplyErrorCode {
	if (requested === "edge") return info.verified ? "edge-unavailable" : "unverified";
	if (requested === "wordpress") return WORDPRESS_REFUSAL[info.wordpress.state] ?? "not-paired";
	if (!info.verified) return "unverified";
	const connected = info.drivers.some((state) => state.id === requested && state.ready);
	return channelDriver(requested) && !connected ? "not-connected" : "unsupported";
}

function revertDataOf(row: AssetRow): RevertData | null {
	const data = row.revertData;
	return data && typeof data.channel === "string" && typeof data.payloadHash === "string" ? (data as RevertData) : null;
}

function clip(text: string | null): string | null {
	return text === null || text.length <= PREVIEW_CHARS ? text : `${text.slice(0, PREVIEW_CHARS)}…`;
}

function clipLine(line: ChangeLine): ChangeLine {
	return { label: line.label, before: clip(line.before), after: clip(line.after) };
}

function changeLines(value: unknown): ChangeLine[] {
	if (!Array.isArray(value)) return [];
	return value
		.filter((line): line is Record<string, unknown> => Boolean(line) && typeof line === "object")
		.map((line) => ({
			label: String(line.label ?? ""),
			before: typeof line.before === "string" ? clip(line.before) : null,
			after: typeof line.after === "string" ? clip(line.after) : null,
		}));
}

function requireConsent(
	asset: ValidAsset,
	options: ApplyOptions,
	info: ChannelInfo,
	channel: ApplyChannel,
): ApplyMode | null {
	if (!isContentChange(asset)) return null;
	if (channel === "edge" && options.mode !== "publish") throw new ApplyError("edge-publish-only");
	if (options.mode !== "publish") return "draft";
	if (!options.confirmPublish) throw new ApplyError("consent-required");
	if (!publishAllowedOn(info, channel)) throw new ApplyError("publish-not-allowed");
	return "publish";
}

function publishAllowedOn(info: ChannelInfo, channel: ApplyChannel): boolean {
	if (channel === "wordpress") return Boolean(info.wordpress.capabilities?.publishAllowed);
	const state = info.drivers.find((item) => item.id === channel);
	return state ? state.publishAllowed : true;
}

function driverOf(channel: ApplyChannel): ChannelDriver | null {
	return (BUILTIN_CHANNELS as readonly string[]).includes(channel) ? null : channelDriver(channel);
}

function driverContext(
	brandId: string,
	assetId: string,
	mode: ApplyMode | null,
	actorUserId: string | null,
	deps: ServiceDeps,
): DriverContext {
	return { brandId, assetId, mode, actorUserId, transport: deps.transport, sleep: deps.sleep, now: deps.now };
}

async function hostedBefore(brandId: string, asset: ValidAsset, assetId: string): Promise<ChangeLine[]> {
	const write = hostedWrite(asset, assetId);
	const current = await hostedFile(brandId, write.path);
	return [
		{
			label: hostedUrl(await hostedToken(brandId), write.path),
			before: clip(current?.body ?? null),
			after: clip(write.body),
		},
	];
}

export async function previewAsset(
	brandId: string,
	assetId: string,
	options: Omit<ApplyOptions, "confirmPublish">,
	deps: ServiceDeps = {},
): Promise<ApplyPreview> {
	await assertApplyAdmin(options.actorUserId, brandId);
	const row = await loadAsset(brandId, assetId);
	const site = await brandSite(brandId);
	const asset = validated(row, site.domain);
	const info = await channelFor(brandId);
	const channel = pickChannel(asset, info, options.channel);
	const guide = manualGuide(asset, await hostedToken(brandId));
	const previous = revertDataOf(row);
	const alreadyApplied =
		row.status === "applied" && previous?.payloadHash === payloadHash(row.kind, row.payload) && !previous.undoPending;
	const base = {
		channel,
		channels: channelsFor(asset, info),
		contentChange: isContentChange(asset),
		guide,
		alreadyApplied,
	};
	const publishAllowed = publishAllowedOn(info, channel);
	const preview = { ...base, publishAllowed };
	const driver = driverOf(channel);
	if (driver) {
		const mode = isContentChange(asset) ? options.mode : null;
		const ctx = driverContext(brandId, assetId, mode, options.actorUserId, deps);
		return { ...preview, changes: (await driver.preview(asset, ctx)).map(clipLine) };
	}
	if (channel === "hosted") return { ...preview, changes: await hostedBefore(brandId, asset, assetId) };
	if (channel === "edge")
		return { ...preview, changes: edgeChangeLines(asset).map((line) => ({ ...line, after: clip(line.after) })) };
	if (channel === "manual") {
		return {
			...preview,
			changes: guide.blocks.map((block) => ({ label: block.label, before: null, after: clip(block.content) })),
		};
	}
	const answer = await callWordPress(
		brandId,
		"apply",
		{ change_id: assetId, kind: asset.kind, mode: options.mode, dry_run: true, data: wordPressPayload(asset) },
		deps.wordpress,
	);
	return { ...preview, changes: changeLines(answer.changes) };
}

async function logEvent(values: typeof applyEvents.$inferInsert): Promise<string> {
	const [row] = await db.insert(applyEvents).values(values).returning({ id: applyEvents.id });
	if (!row) throw new ApplyError("not-found");
	return row.id;
}

interface Executed {
	readonly before: unknown;
	readonly after: unknown;
	readonly answer: Record<string, unknown> | null;
	readonly hostedPath: string | null;
	readonly previousBody: string | null;
	readonly previousType: string | null;
	readonly previousAssetId: string | null;
	readonly driverUndo?: Record<string, unknown> | null;
}

async function executeDriver(driver: ChannelDriver, asset: ValidAsset, ctx: DriverContext): Promise<Executed> {
	const done = await driver.apply(asset, ctx);
	return {
		before: done.changes,
		after: done.changes,
		answer: { status: done.status, link: done.link, note: done.note ?? null },
		hostedPath: null,
		previousBody: null,
		previousType: null,
		previousAssetId: null,
		driverUndo: done.undo,
	};
}

async function executeHosted(brandId: string, asset: ValidAsset, assetId: string): Promise<Executed> {
	const write = hostedWrite(asset, assetId);
	const current = await hostedFile(brandId, write.path);
	await putHostedFile(brandId, assetId, write);
	return {
		before: current?.body ?? null,
		after: write.body,
		answer: { url: hostedUrl(await hostedToken(brandId), write.path) },
		hostedPath: write.path,
		previousBody: current?.body ?? null,
		previousType: current?.contentType ?? null,
		previousAssetId: current?.assetId ?? null,
	};
}

async function execute(
	brandId: string,
	asset: ValidAsset,
	assetId: string,
	channel: ApplyChannel,
	mode: ApplyMode | null,
	deps: ServiceDeps,
): Promise<Executed> {
	if (channel === "hosted") return executeHosted(brandId, asset, assetId);
	if (channel === "edge") {
		return {
			before: null,
			after: edgeChangeLines(asset),
			// The interceptor serves this exact version; an edit to the asset waits for the next apply.
			answer: { channel: "edge", payload: asset.payload },
			hostedPath: null,
			previousBody: null,
			previousType: null,
			previousAssetId: null,
		};
	}
	const driver = driverOf(channel);
	if (driver) return executeDriver(driver, asset, driverContext(brandId, assetId, mode, null, deps));
	if (channel === "manual") {
		return {
			before: null,
			after: manualGuide(asset, await hostedToken(brandId)).blocks,
			answer: null,
			hostedPath: null,
			previousBody: null,
			previousType: null,
			previousAssetId: null,
		};
	}
	const answer = await callWordPress(
		brandId,
		"apply",
		{ change_id: assetId, kind: asset.kind, mode: mode ?? "publish", dry_run: false, data: wordPressPayload(asset) },
		deps.wordpress,
	);
	return {
		before: answer.changes ?? null,
		after: answer.changes ?? null,
		answer: { ...answer },
		hostedPath: null,
		previousBody: null,
		previousType: null,
		previousAssetId: null,
	};
}

function liveStatusOf(answer: Record<string, unknown> | null): "draft" | "live" | null {
	const status = answer?.status;
	return status === "draft" || status === "live" ? status : null;
}

function noteOf(answer: Record<string, unknown> | null): string | null {
	return typeof answer?.note === "string" ? answer.note : null;
}

function linkOf(answer: Record<string, unknown> | null): string | null {
	const link = answer?.link ?? answer?.url ?? answer?.feed_url;
	return typeof link === "string" ? link : null;
}

interface FailedApply {
	readonly channel: ApplyChannel;
	readonly mode: ApplyMode | null;
	readonly payloadHash: string;
	/** The version that was on the site was taken off before this apply failed. */
	readonly previousGone: boolean;
}

/**
 * Logs a failed apply. Steps a channel made and could not take back stay
 * tracked, so they can be undone; a previous version already taken off is no
 * longer claimed as applied.
 */
async function recordFailure(
	row: AssetRow,
	base: Omit<typeof applyEvents.$inferInsert, "outcome">,
	error: unknown,
	failed: FailedApply,
): Promise<void> {
	const code = error instanceof ApplyError ? error.code : "network";
	const detail = error instanceof ApplyError && error.detail ? `${code}: ${error.detail}` : code;
	await logEvent({ ...base, outcome: "failed", detail });
	const now = new Date();
	const leftover = error instanceof ApplyError ? error.leftover : undefined;
	if (leftover) {
		const revertData: RevertData = {
			channel: failed.channel,
			mode: failed.mode,
			payloadHash: failed.payloadHash,
			answer: { status: "partial" },
			hostedPath: null,
			previousBody: null,
			previousType: null,
			driverUndo: leftover,
		};
		await db
			.update(geoKitAssets)
			.set({ status: "applied", appliedVia: failed.channel, appliedAt: now, revertData, error: detail, updatedAt: now })
			.where(eq(geoKitAssets.id, row.id));
		return;
	}
	const keepApplied = row.status === "applied" && !failed.previousGone;
	await db
		.update(geoKitAssets)
		.set({
			...(keepApplied ? {} : { status: "failed" as const }),
			...(failed.previousGone ? { revertData: null } : {}),
			error: detail,
			updatedAt: now,
		})
		.where(eq(geoKitAssets.id, row.id));
}

const PREVIOUS_PENDING_NOTE = (link: string | null): string =>
	tl(
		`La version précédente sera retirée une fois sa demande d’annulation fusionnée${link ? ` : ${link}` : "."}`,
		`The previous version goes away once its undo pull request is merged${link ? `: ${link}` : "."}`,
	);

/**
 * Takes the version on the site off before another one goes up, through the
 * channel that put it there, whichever channel the new one uses. The WordPress
 * extension replaces its own change; GitHub supersedes its pull request.
 */
async function makeWay(
	brandId: string,
	assetId: string,
	previous: RevertData,
	channel: ApplyChannel,
	deps: ServiceDeps,
): Promise<{ gone: boolean; note: string | null }> {
	if (previous.channel === "wordpress" && channel === "wordpress") return { gone: false, note: null };
	const driver = driverOf(previous.channel);
	if (previous.channel === channel && driver?.supersede && previous.driverUndo) {
		await driver.supersede(previous.driverUndo, driverContext(brandId, assetId, previous.mode, null, deps));
		return { gone: true, note: null };
	}
	const done = await undo(brandId, assetId, previous, deps);
	return { gone: true, note: done.pending ? PREVIOUS_PENDING_NOTE(done.pending.link) : null };
}

function joinNotes(...notes: (string | null)[]): string | null {
	const kept = notes.filter((note): note is string => Boolean(note));
	return kept.length ? kept.join(" ") : null;
}

function sameVersion(
	previous: RevertData | null,
	channel: ApplyChannel,
	hash: string,
	mode: ApplyMode | null,
): previous is RevertData {
	return (
		previous?.channel === channel && previous.payloadHash === hash && previous.mode === mode && !previous.undoPending
	);
}

export async function applyAsset(
	brandId: string,
	assetId: string,
	options: ApplyOptions,
	deps: ServiceDeps = {},
): Promise<ApplyResult> {
	await assertApplyAdmin(options.actorUserId, brandId);
	return withLock(assetId, async () => {
		const row = await loadAsset(brandId, assetId);
		if (row.status === "dismissed") throw new ApplyError("invalid");
		const site = await brandSite(brandId);
		const asset = validated(row, site.domain);
		const info = await channelFor(brandId);
		const channel = pickChannel(asset, info, options.channel);
		const mode = requireConsent(asset, options, info, channel);
		const hash = payloadHash(row.kind, row.payload);
		const previous = revertDataOf(row);
		const base = {
			brandId,
			assetId,
			assetKind: row.kind,
			assetTitle: row.title,
			target: assetUrl(asset),
			action: "apply",
			channel,
			mode,
			actorUserId: options.actorUserId,
			payloadHash: hash,
		};
		if (row.status === "applied" && sameVersion(previous, channel, hash, mode)) {
			const eventId = await logEvent({ ...base, outcome: "unchanged" });
			return {
				outcome: "unchanged",
				channel,
				mode,
				eventId,
				liveStatus: liveStatusOf(previous.answer),
				link: linkOf(previous.answer),
				note: noteOf(previous.answer),
			};
		}
		takeApplySlot(brandId);
		let done: Executed;
		let made = { gone: false, note: null as string | null };
		try {
			if (row.status === "applied" && previous) made = await makeWay(brandId, assetId, previous, channel, deps);
			done = await execute(brandId, asset, assetId, channel, mode, deps);
		} catch (error) {
			await recordFailure(row, base, error, { channel, mode, payloadHash: hash, previousGone: made.gone });
			throw error;
		}
		const eventId = await logEvent({ ...base, outcome: "ok", before: done.before, after: done.after });
		const revertData: RevertData = {
			channel,
			mode,
			payloadHash: hash,
			answer: done.answer,
			hostedPath: done.hostedPath,
			previousBody: done.previousBody,
			previousType: done.previousType,
			previousAssetId: done.previousAssetId,
			driverUndo: done.driverUndo ?? null,
		};
		const now = new Date();
		await db
			.update(geoKitAssets)
			.set({ status: "applied", appliedVia: channel, appliedAt: now, revertData, error: null, updatedAt: now })
			.where(eq(geoKitAssets.id, assetId));
		if (channel === "edge" || previous?.channel === "edge") await touchEdge(brandId);
		return {
			outcome: "applied",
			channel,
			mode,
			eventId,
			liveStatus: liveStatusOf(done.answer),
			link: linkOf(done.answer),
			note: joinNotes(noteOf(done.answer), made.note),
		};
	});
}

/**
 * A later asset wrote over the same hosted file: it stays as that asset made it,
 * and that asset inherits what was there before this one, to put it back on undo.
 */
async function handDownHosted(brandId: string, heirId: string, data: RevertData): Promise<void> {
	const [heir] = await db
		.select()
		.from(geoKitAssets)
		.where(and(eq(geoKitAssets.id, heirId), eq(geoKitAssets.brandId, brandId)))
		.limit(1);
	const heirData = heir ? revertDataOf(heir) : null;
	if (heir?.status !== "applied" || heirData?.channel !== "hosted" || heirData.hostedPath !== data.hostedPath) return;
	const inherited: RevertData = {
		...heirData,
		previousBody: data.previousBody,
		previousType: data.previousType,
		previousAssetId: data.previousAssetId ?? null,
	};
	await db.update(geoKitAssets).set({ revertData: inherited }).where(eq(geoKitAssets.id, heirId));
}

/** Puts back the file this asset replaced, only while the file is still this asset's version. */
async function undoHosted(brandId: string, assetId: string, data: RevertData): Promise<string | null> {
	if (!data.hostedPath) return null;
	const current = await hostedFile(brandId, data.hostedPath);
	if (current?.assetId !== assetId) {
		if (current?.assetId) await handDownHosted(brandId, current.assetId, data);
		return current?.body ?? null;
	}
	if (data.previousBody !== null && data.previousType) {
		await putHostedFile(brandId, data.previousAssetId ?? null, {
			path: data.hostedPath,
			contentType: data.previousType,
			body: data.previousBody,
		});
	} else {
		await removeHostedFile(brandId, data.hostedPath);
	}
	return data.previousBody;
}

interface Undone {
	readonly after: unknown;
	readonly pending: DriverUndone["pending"] | null;
}

async function undo(brandId: string, assetId: string, data: RevertData, deps: ServiceDeps): Promise<Undone> {
	if (data.channel === "wordpress") {
		const answer = await callWordPress(brandId, "revert", { change_id: assetId }, deps.wordpress);
		return { after: answer.changes ?? null, pending: null };
	}
	if (data.channel === "hosted") return { after: await undoHosted(brandId, assetId, data), pending: null };
	const driver = driverOf(data.channel);
	if (driver && data.driverUndo) {
		const done = await driver.undo(data.driverUndo, driverContext(brandId, assetId, data.mode, null, deps));
		return { after: done.changes, pending: done.pending ?? null };
	}
	return { after: null, pending: null };
}

export interface RevertResult {
	readonly eventId: string;
	readonly channel: ApplyChannel;
	/** The undo waits for someone else (a revert pull request to merge): the change is still on the site. */
	readonly pending: boolean;
	readonly link: string | null;
	readonly note: string | null;
}

export async function revertAsset(
	brandId: string,
	assetId: string,
	options: { readonly actorUserId: string },
	deps: ServiceDeps = {},
): Promise<RevertResult> {
	await assertApplyAdmin(options.actorUserId, brandId);
	return withLock(assetId, async () => {
		const row = await loadAsset(brandId, assetId);
		const data = revertDataOf(row);
		if (row.status !== "applied" || !data) throw new ApplyError("not-applied");
		takeApplySlot(brandId);
		const base = {
			brandId,
			assetId,
			assetKind: row.kind,
			assetTitle: row.title,
			target: row.target,
			action: "revert",
			channel: data.channel,
			mode: data.mode,
			actorUserId: options.actorUserId,
			payloadHash: data.payloadHash,
		};
		let done: Undone;
		try {
			done = await undo(brandId, assetId, data, deps);
		} catch (error) {
			const code = error instanceof ApplyError ? error.code : "network";
			await logEvent({ ...base, outcome: "failed", detail: code });
			throw error;
		}
		const { pending } = done;
		const eventId = await logEvent({
			...base,
			outcome: "ok",
			before: data.answer,
			after: done.after,
			detail: pending ? "pending" : null,
		});
		if (pending) {
			const waiting: RevertData = {
				...data,
				driverUndo: pending.undo,
				undoPending: { link: pending.link, note: pending.note },
			};
			await db
				.update(geoKitAssets)
				.set({ revertData: waiting, updatedAt: new Date() })
				.where(eq(geoKitAssets.id, assetId));
			return { eventId, channel: data.channel, pending: true, link: pending.link, note: pending.note };
		}
		await db
			.update(geoKitAssets)
			.set({ status: "reverted", revertData: null, error: null, updatedAt: new Date() })
			.where(eq(geoKitAssets.id, assetId));
		if (data.channel === "edge") await touchEdge(brandId);
		return { eventId, channel: data.channel, pending: false, link: null, note: null };
	});
}

/** Reads the public page to confirm the change is there; the result is logged too. */
export async function verifyApplied(
	brandId: string,
	assetId: string,
	options: { readonly actorUserId: string | null },
	deps: ServiceDeps = {},
): Promise<Verification> {
	const row = await loadAsset(brandId, assetId);
	const data = revertDataOf(row);
	if (row.status !== "applied" || !data) throw new ApplyError("not-applied");
	const site = await brandSite(brandId);
	const asset = validated(row, site.domain);
	const token = data.channel === "hosted" ? await hostedToken(brandId) : null;
	const driver = driverOf(data.channel);
	const own =
		driver?.verify && data.driverUndo
			? await driver.verify(
					asset,
					data.driverUndo,
					driverContext(brandId, assetId, data.mode, options.actorUserId, deps),
				)
			: null;
	const verification =
		own ??
		(await verifyAsset(
			asset,
			{ origin: site.origin, channel: data.channel, mode: data.mode, answer: data.answer, hostedToken: token },
			deps.verify,
		));
	await logEvent({
		brandId,
		assetId,
		assetKind: row.kind,
		assetTitle: row.title,
		target: verification.url,
		action: "verify",
		channel: data.channel,
		mode: data.mode,
		outcome: verification.status === "ok" || verification.status === "skipped" ? "ok" : "failed",
		actorUserId: options.actorUserId,
		payloadHash: data.payloadHash,
		after: verification,
	});
	return verification;
}

export async function applyHistory(
	brandId: string,
	options: { readonly assetId?: string; readonly limit?: number } = {},
): Promise<ApplyEvent[]> {
	const limit = Math.min(Math.max(1, options.limit ?? DEFAULT_HISTORY), MAX_HISTORY);
	const where = options.assetId
		? and(eq(applyEvents.brandId, brandId), eq(applyEvents.assetId, options.assetId))
		: eq(applyEvents.brandId, brandId);
	return db.select().from(applyEvents).where(where).orderBy(desc(applyEvents.createdAt)).limit(limit);
}

/** The site-wide kinds whose effect the technical audit measures, so it is worth running again after them. */
export const AUDITED_KINDS: ReadonlySet<string> = new Set(["llms-txt", "robots-rules", "jsonld", "local-business"]);

/**
 * Asks the extension for its state, and marks as undone the changes the site
 * admin undid in WordPress, so Mentazia never claims a change that is gone.
 */
export async function refreshWordPress(brandId: string, deps: WordPressDeps = {}): Promise<WordPressStatus> {
	const status = await checkWordPress(brandId, deps);
	const applied = await db
		.select({ id: geoKitAssets.id, kind: geoKitAssets.kind, title: geoKitAssets.title, target: geoKitAssets.target })
		.from(geoKitAssets)
		.where(
			and(
				eq(geoKitAssets.brandId, brandId),
				eq(geoKitAssets.status, "applied"),
				eq(geoKitAssets.appliedVia, "wordpress"),
			),
		);
	const gone = applied.filter((row) => !status.activeChanges.includes(row.id));
	if (!gone.length) return status;
	await db
		.update(geoKitAssets)
		.set({ status: "reverted", revertData: null, updatedAt: new Date() })
		.where(
			inArray(
				geoKitAssets.id,
				gone.map((row) => row.id),
			),
		);
	await db.insert(applyEvents).values(
		gone.map((row) => ({
			brandId,
			assetId: row.id,
			assetKind: row.kind,
			assetTitle: row.title,
			target: row.target,
			action: "revert",
			channel: "wordpress",
			outcome: "ok",
			actorUserId: null,
			detail: "undone-on-site",
		})),
	);
	return status;
}

/**
 * Asks a registered driver which of its changes are gone from the site (a pull
 * request closed without merging, a page deleted there) and marks them undone.
 */
export async function refreshDriver(brandId: string, channel: string, deps: ServiceDeps = {}): Promise<string[]> {
	const driver = driverOf(channel);
	if (!driver?.gone) return [];
	const applied = await db
		.select()
		.from(geoKitAssets)
		.where(
			and(eq(geoKitAssets.brandId, brandId), eq(geoKitAssets.status, "applied"), eq(geoKitAssets.appliedVia, channel)),
		);
	const tracked = applied.flatMap((row) => {
		const undoState = revertDataOf(row)?.driverUndo;
		return undoState ? [{ assetId: row.id, undo: undoState }] : [];
	});
	if (!tracked.length) return [];
	const gone = new Set(
		await driver.gone(tracked, {
			brandId,
			actorUserId: null,
			transport: deps.transport,
			sleep: deps.sleep,
			now: deps.now,
		}),
	);
	const rows = applied.filter((row) => gone.has(row.id));
	if (!rows.length) return [];
	await db
		.update(geoKitAssets)
		.set({ status: "reverted", revertData: null, updatedAt: new Date() })
		.where(
			inArray(
				geoKitAssets.id,
				rows.map((row) => row.id),
			),
		);
	await db.insert(applyEvents).values(
		rows.map((row) => ({
			brandId,
			assetId: row.id,
			assetKind: row.kind,
			assetTitle: row.title,
			target: row.target,
			action: "revert",
			channel,
			outcome: "ok",
			actorUserId: null,
			detail: "undone-on-site",
		})),
	);
	return rows.map((row) => row.id);
}
