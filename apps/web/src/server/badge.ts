/**
 * The public GEO badge. A brand member turns it on; anyone may then fetch the
 * SVG by its random token. The score is cached on the row and refreshed in the
 * background at most once a day, so a public hit never waits on an audit.
 */

import { randomBytes } from "node:crypto";
import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import { geoGrade, geoScore, loadPeriodStats, periodWindows, summarizePeriod } from "@workspace/lib/brand-summary";
import { db } from "@workspace/lib/db/db";
import { type BrandBadge, brandBadges, brands } from "@workspace/lib/db/schema";
import { eq, sql } from "drizzle-orm";
import { auditBrandSite } from "@/server/site-audit";

export const BADGE_TTL_MS = 24 * 60 * 60_000;
/** Below this many answers in 30 days, visibility is too noisy to publish. */
export const MIN_BADGE_RUNS = 20;

export interface BadgeSettings {
	token: string;
	enabled: boolean;
	score: number | null;
	grade: string | null;
	auditScore: number | null;
	visibilityPct: number | null;
	qrScans: number;
	computedAt: string | null;
	/** Where the QR code leads, on the deployment's own address. */
	verifyUrl: string;
}

/**
 * The address a QR code encodes. Built from APP_URL, never from the request's
 * Host header, so a forged header can't make Mentazia print a code that leads
 * somewhere else.
 */
export function badgeVerifyUrl(token: string, source?: "qr"): string {
	const base = getEnv("APP_URL", DEFAULT_APP_URL).replace(/\/+$/, "");
	return `${base}/badge/${encodeURIComponent(token)}${source ? `?src=${source}` : ""}`;
}

function toSettings(row: BrandBadge): BadgeSettings {
	return {
		token: row.token,
		enabled: row.enabled,
		score: row.score,
		grade: row.grade,
		auditScore: row.auditScore,
		visibilityPct: row.visibilityPct,
		qrScans: row.qrScans,
		computedAt: row.computedAt?.toISOString() ?? null,
		verifyUrl: badgeVerifyUrl(row.token),
	};
}

export function newBadgeToken(): string {
	return randomBytes(12).toString("base64url");
}

async function ensureRow(brandId: string): Promise<BrandBadge> {
	const [existing] = await db.select().from(brandBadges).where(eq(brandBadges.brandId, brandId)).limit(1);
	if (existing) return existing;
	await db.insert(brandBadges).values({ brandId, token: newBadgeToken() }).onConflictDoNothing();
	const [row] = await db.select().from(brandBadges).where(eq(brandBadges.brandId, brandId)).limit(1);
	return row;
}

/** Computes and stores today's score. */
export async function refreshBadge(brandId: string, now = new Date()): Promise<BrandBadge> {
	const [brand] = await db
		.select({ id: brands.id, name: brands.name })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!brand) throw new Error("Brand not found");
	const windows = periodWindows(now, 30);
	const [stats, audit] = await Promise.all([
		loadPeriodStats(brand.id, windows.current.from, windows.current.to),
		auditBrandSite(brand.id, false).catch(() => null),
	]);
	const summary = summarizePeriod(stats, brand.name);
	const visibility = summary.runs >= MIN_BADGE_RUNS ? summary.visibility : null;
	const score = geoScore({ auditScore: audit?.score ?? null, visibility });
	await ensureRow(brandId);
	const [row] = await db
		.update(brandBadges)
		.set({
			score,
			grade: score === null ? null : geoGrade(score),
			auditScore: audit?.score ?? null,
			visibilityPct: visibility === null ? null : Math.round(visibility * 100),
			computedAt: now,
		})
		.where(eq(brandBadges.brandId, brandId))
		.returning();
	return row;
}

export async function readBadgeSettings(brandId: string): Promise<BadgeSettings> {
	return toSettings(await ensureRow(brandId));
}

export async function setBadgeEnabled(brandId: string, enabled: boolean): Promise<BadgeSettings> {
	await ensureRow(brandId);
	await db.update(brandBadges).set({ enabled }).where(eq(brandBadges.brandId, brandId));
	// A badge switched on shows a real score straight away, not a dash until tomorrow.
	const row = enabled ? await refreshBadge(brandId) : await ensureRow(brandId);
	return toSettings(row);
}

/** A new token retires every copy of the old embed code. */
export async function rotateBadgeToken(brandId: string): Promise<BadgeSettings> {
	await ensureRow(brandId);
	const [row] = await db
		.update(brandBadges)
		.set({ token: newBadgeToken() })
		.where(eq(brandBadges.brandId, brandId))
		.returning();
	return toSettings(row);
}

const refreshing = new Set<string>();

export interface PublicBadge {
	brandName: string;
	website: string;
	score: number | null;
	grade: string | null;
	auditScore: number | null;
	visibilityPct: number | null;
	computedAt: string | null;
}

/** By token; null when the token is unknown or the badge is off, which the caller shows as not found. */
/** Counts a visit that came from the printed QR code; only for a live badge. */
export async function recordQrScan(token: string): Promise<void> {
	if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) return;
	await db
		.update(brandBadges)
		.set({ qrScans: sql`${brandBadges.qrScans} + 1` })
		.where(sql`${brandBadges.token} = ${token} AND ${brandBadges.enabled}`);
}

export async function readPublicBadge(token: string, now = Date.now()): Promise<PublicBadge | null> {
	if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) return null;
	const [row] = await db
		.select({ badge: brandBadges, brandName: brands.name, website: brands.website })
		.from(brandBadges)
		.innerJoin(brands, eq(brands.id, brandBadges.brandId))
		.where(eq(brandBadges.token, token))
		.limit(1);
	if (!row?.badge.enabled) return null;
	const stale = !row.badge.computedAt || now - row.badge.computedAt.getTime() > BADGE_TTL_MS;
	if (stale && !refreshing.has(row.badge.brandId)) {
		refreshing.add(row.badge.brandId);
		void refreshBadge(row.badge.brandId)
			.catch((error) => console.error(`[badge] refresh failed for ${row.badge.brandId}:`, error))
			.finally(() => refreshing.delete(row.badge.brandId));
	}
	return {
		brandName: row.brandName,
		website: row.website,
		score: row.badge.score,
		grade: row.badge.grade,
		auditScore: row.badge.auditScore,
		visibilityPct: row.badge.visibilityPct,
		computedAt: row.badge.computedAt?.toISOString() ?? null,
	};
}
