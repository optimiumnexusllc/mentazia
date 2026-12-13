/**
 * Channels beyond the built-in ones (WordPress, hosted, by hand): each one
 * registers a driver that says whether a brand has it ready, which assets it
 * can carry, and how to preview, apply, undo and check them. The apply service
 * logs, locks, rate-limits and keeps the undo state for every driver alike.
 */

import type { HopRequest, HopResponse } from "../site-audit/safe-fetch";
import type { ValidAsset } from "./validate";
import type { Verification } from "./verify";

export interface ChangeLine {
	readonly label: string;
	readonly before: string | null;
	readonly after: string | null;
}

/** One HTTP exchange; tests replace it, production pins the connection to a checked public address. */
export type Transport = (url: URL, init: HopRequest) => Promise<HopResponse>;

export interface DriverState {
	readonly id: string;
	readonly label: string;
	/** Connected and tested: the driver may write. */
	readonly ready: boolean;
	/** The brand's admin allowed content to go live directly, not only as a draft. */
	readonly publishAllowed: boolean;
	/** What `supports` reads (folders, collection…); never a secret. */
	readonly settings: Readonly<Record<string, unknown>>;
}

export interface DriverContext {
	readonly brandId: string;
	readonly assetId: string;
	/** draft | publish for content, null for technical changes. */
	readonly mode: "draft" | "publish" | null;
	readonly actorUserId: string | null;
	readonly transport?: Transport;
	readonly sleep?: (ms: number) => Promise<void>;
	readonly now?: () => number;
}

export interface DriverApplied {
	/** pending: waits for someone else (a pull request to merge, a site to publish). */
	readonly status: "draft" | "live" | "pending";
	readonly link: string | null;
	readonly changes: readonly ChangeLine[];
	readonly note?: string;
	/** All the driver needs to put things back; kept with the asset until it is undone. */
	readonly undo: Record<string, unknown>;
}

/** What an undo did; `pending` when it waits for someone else (a revert pull request to merge). */
export interface DriverUndone {
	readonly changes: readonly ChangeLine[];
	readonly pending?: {
		/** The undo state from now on: it follows what still has to happen. */
		readonly undo: Record<string, unknown>;
		readonly link: string | null;
		readonly note: string;
	};
}

export interface ChannelDriver {
	readonly id: string;
	/** The brand's setup for this channel, or null when it has none. */
	state(brandId: string): Promise<DriverState | null>;
	supports(asset: ValidAsset, state: DriverState): boolean;
	preview(asset: ValidAsset, ctx: DriverContext): Promise<readonly ChangeLine[]>;
	apply(asset: ValidAsset, ctx: DriverContext): Promise<DriverApplied>;
	undo(undo: Record<string, unknown>, ctx: DriverContext): Promise<DriverUndone>;
	/**
	 * Makes way for a new version applied through the same channel; without it the
	 * previous version is undone. GitHub keeps a merged pull request, which the new one follows.
	 */
	supersede?(undo: Record<string, unknown>, ctx: DriverContext): Promise<void>;
	/** A check of its own (a pull request's state); null to read the public page as usual. */
	verify?(asset: ValidAsset, undo: Record<string, unknown>, ctx: DriverContext): Promise<Verification | null>;
	/** Of the given changes, those no longer on the site (closed pull request, deleted page). */
	gone?(
		applied: readonly { assetId: string; undo: Record<string, unknown> }[],
		ctx: Omit<DriverContext, "assetId" | "mode">,
	): Promise<string[]>;
}

const drivers = new Map<string, ChannelDriver>();

export const BUILTIN_CHANNELS = ["wordpress", "edge", "hosted", "manual"] as const;

export function registerChannel(driver: ChannelDriver): void {
	if ((BUILTIN_CHANNELS as readonly string[]).includes(driver.id)) throw new Error(`reserved channel ${driver.id}`);
	drivers.set(driver.id, driver);
}

export function channelDriver(id: string): ChannelDriver | null {
	return drivers.get(id) ?? null;
}

export function channelDrivers(): ChannelDriver[] {
	return [...drivers.values()];
}
