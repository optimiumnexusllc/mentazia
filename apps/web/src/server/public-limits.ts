/**
 * Rate limits of the public site's free tools, counted in the database so every
 * server instance and every restart shares them (fixed windows: a visitor may
 * get up to twice a limit across the turn of a window, never more).
 */

import { db } from "@workspace/lib/db/db";
import { publicToolCounters } from "@workspace/lib/db/schema-public-tools";
import { and, eq, lt, sql } from "drizzle-orm";

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const PURGE_EVERY_MINUTES = 10;
export const HOUR_MS = MINUTES_PER_HOUR * MINUTE_MS;
export const DAY_MS = HOURS_PER_DAY * HOUR_MS;
const PURGE_EVERY_MS = PURGE_EVERY_MINUTES * MINUTE_MS;

export interface Limit {
	key: string;
	max: number;
	windowMs: number;
}

let lastPurge = 0;

export function windowStart(windowMs: number, now: Date): Date {
	return new Date(Math.floor(now.getTime() / windowMs) * windowMs);
}

async function purgeExpired(now: Date): Promise<void> {
	if (now.getTime() - lastPurge < PURGE_EVERY_MS) return;
	lastPurge = now.getTime();
	try {
		await db.delete(publicToolCounters).where(lt(publicToolCounters.expiresAt, now));
	} catch (error) {
		console.error("[public-limits] purge failed", error);
	}
}

/** Takes one use of `limit`; false (and nothing counted) once its window is full. */
export async function takeSlot(limit: Limit, now = new Date()): Promise<boolean> {
	if (limit.max <= 0) return false;
	const start = windowStart(limit.windowMs, now);
	const rows = await db
		.insert(publicToolCounters)
		.values({ key: limit.key, windowStart: start, count: 1, expiresAt: new Date(start.getTime() + limit.windowMs) })
		.onConflictDoUpdate({
			target: [publicToolCounters.key, publicToolCounters.windowStart],
			set: { count: sql`${publicToolCounters.count} + 1` },
			setWhere: sql`${publicToolCounters.count} < ${limit.max}`,
		})
		.returning({ count: publicToolCounters.count });
	void purgeExpired(now);
	return rows.length > 0;
}

/** Whether `limit` still has room, without using it. */
export async function hasRoom(limit: Limit, now = new Date()): Promise<boolean> {
	if (limit.max <= 0) return false;
	const [row] = await db
		.select({ count: publicToolCounters.count })
		.from(publicToolCounters)
		.where(
			and(eq(publicToolCounters.key, limit.key), eq(publicToolCounters.windowStart, windowStart(limit.windowMs, now))),
		);
	return (row?.count ?? 0) < limit.max;
}

/** Takes one use of each limit in turn, stopping at the first that is full. */
export async function takeSlots(limits: readonly Limit[], now = new Date()): Promise<boolean> {
	return await limits.reduce<Promise<boolean>>(
		async (taken, limit) => (await taken) && (await takeSlot(limit, now)),
		Promise.resolve(true),
	);
}

export async function allHaveRoom(limits: readonly Limit[], now = new Date()): Promise<boolean> {
	const room = await Promise.all(limits.map((limit) => hasRoom(limit, now)));
	return room.every(Boolean);
}

/** A whole-number setting from the environment, or `fallback` when unset or invalid. */
export function limitFromEnv(
	name: string,
	fallback: number,
	env: Record<string, string | undefined> = process.env,
): number {
	const raw = env[name]?.trim();
	const value = Number(raw);
	return raw && Number.isInteger(value) && value >= 0 ? value : fallback;
}

/**
 * The address an e-mail limit is counted under: lowercase, without a "+tag", and for
 * Gmail without dots, so one inbox cannot pass for many.
 */
export function emailLimitKey(email: string): string {
	const address = email.trim().toLowerCase();
	const at = address.lastIndexOf("@");
	if (at < 1) return address;
	let local = address.slice(0, at).split("+")[0] ?? "";
	let domain = address.slice(at + 1);
	if (domain === "gmail.com" || domain === "googlemail.com") {
		local = local.replaceAll(".", "");
		domain = "gmail.com";
	}
	return `${local}@${domain}`;
}
