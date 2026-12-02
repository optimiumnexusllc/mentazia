/**
 * Reads and writes the maintenance settings. The web server checks them on
 * every request, so reads are cached for a few seconds in each process.
 */

import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { siteMaintenance } from "../db/schema";
import { MAINTENANCE_MESSAGE_MAX, MAINTENANCE_OFF, type MaintenanceScope, type MaintenanceSettings } from "./state";

const ROW_ID = "global";
const CACHE_MS = 5_000;

let cache: { at: number; value: MaintenanceSettings } | null = null;

export interface StoredMaintenance extends MaintenanceSettings {
	updatedBy: string;
	updatedAt: Date | null;
}

function toSettings(row: typeof siteMaintenance.$inferSelect | undefined): StoredMaintenance {
	if (!row) return { ...MAINTENANCE_OFF, updatedBy: "", updatedAt: null };
	return {
		enabled: row.enabled,
		scope: row.scope === "all" ? "all" : "app",
		messageFr: row.messageFr,
		messageEn: row.messageEn,
		startsAt: row.startsAt,
		endsAt: row.endsAt,
		updatedBy: row.updatedBy,
		updatedAt: row.updatedAt,
	};
}

export async function readMaintenance(): Promise<StoredMaintenance> {
	const [row] = await db.select().from(siteMaintenance).where(eq(siteMaintenance.id, ROW_ID)).limit(1);
	return toSettings(row);
}

/**
 * The settings for request handling. When the database cannot be read, the
 * last known value is kept (or "off"), so an outage never locks everyone out.
 */
export async function cachedMaintenance(now = Date.now()): Promise<MaintenanceSettings> {
	if (cache && now - cache.at < CACHE_MS) return cache.value;
	try {
		cache = { at: now, value: await readMaintenance() };
	} catch {
		cache = { at: now, value: cache?.value ?? MAINTENANCE_OFF };
	}
	return cache.value;
}

export function clearMaintenanceCache(): void {
	cache = null;
}

export interface MaintenanceUpdate {
	enabled: boolean;
	scope: MaintenanceScope;
	messageFr: string;
	messageEn: string;
	startsAt: Date | null;
	endsAt: Date | null;
}

export async function writeMaintenance(update: MaintenanceUpdate, updatedBy: string): Promise<StoredMaintenance> {
	const values = {
		enabled: update.enabled,
		scope: update.scope,
		messageFr: update.messageFr.trim().slice(0, MAINTENANCE_MESSAGE_MAX),
		messageEn: update.messageEn.trim().slice(0, MAINTENANCE_MESSAGE_MAX),
		startsAt: update.startsAt,
		endsAt: update.endsAt,
		updatedBy,
	};
	const [row] = await db
		.insert(siteMaintenance)
		.values({ id: ROW_ID, ...values })
		.onConflictDoUpdate({ target: siteMaintenance.id, set: { ...values, updatedAt: new Date() } })
		.returning();
	clearMaintenanceCache();
	return toSettings(row);
}
