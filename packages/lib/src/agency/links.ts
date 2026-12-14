/** Creating, listing, revoking and resolving a brand's read-only links. */

import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../db/db";
import { type BrandAccessLink, brandAccessLinks } from "../db/schema-agency";
import { SEALED } from "../sealed-contexts";
import { openSecret, sealSecret } from "../secret-box";
import {
	type AccessLinkKind,
	hashAccessToken,
	hashesMatch,
	isLinkUsable,
	isWellFormedToken,
	newAccessToken,
	tokenHint,
} from "./tokens";

/** Enough for one per client contact and per dashboard tool, small enough to review at a glance. */
export const MAX_ACTIVE_LINKS_PER_KIND = 25;

export interface AccessLinkSummary {
	id: string;
	kind: AccessLinkKind;
	label: string;
	tokenHint: string;
	expiresAt: string | null;
	revokedAt: string | null;
	viewCount: number;
	lastViewedAt: string | null;
	createdAt: string;
	/** Made for scheduled report e-mails. */
	forReports: boolean;
	active: boolean;
}

export function summarizeLink(row: BrandAccessLink, now = new Date()): AccessLinkSummary {
	return {
		id: row.id,
		kind: row.kind as AccessLinkKind,
		label: row.label,
		tokenHint: row.tokenHint,
		expiresAt: row.expiresAt?.toISOString() ?? null,
		revokedAt: row.revokedAt?.toISOString() ?? null,
		viewCount: row.viewCount,
		lastViewedAt: row.lastViewedAt?.toISOString() ?? null,
		createdAt: row.createdAt.toISOString(),
		forReports: row.tokenSealed !== null,
		active: isLinkUsable(row, now),
	};
}

export class AccessLinkLimitError extends Error {}

export interface CreateLinkInput {
	brandId: string;
	kind: AccessLinkKind;
	label: string;
	expiresAt: Date | null;
	userId?: string | null;
	/** Keep the token recoverable, for the link scheduled e-mails carry. */
	sealed?: boolean;
}

/** The token is returned once, here; afterwards only its hash exists (unless sealed). */
export async function createAccessLink(
	input: CreateLinkInput,
	now = new Date(),
): Promise<{ link: AccessLinkSummary; token: string }> {
	const [{ active }] = await db
		.select({ active: sql<number>`count(*)::int` })
		.from(brandAccessLinks)
		.where(
			and(
				eq(brandAccessLinks.brandId, input.brandId),
				eq(brandAccessLinks.kind, input.kind),
				sql`${brandAccessLinks.revokedAt} IS NULL`,
				sql`(${brandAccessLinks.expiresAt} IS NULL OR ${brandAccessLinks.expiresAt} > ${now.toISOString()}::timestamptz)`,
			),
		);
	if (active >= MAX_ACTIVE_LINKS_PER_KIND) throw new AccessLinkLimitError("Too many active links");
	const token = newAccessToken(input.kind);
	const [row] = await db
		.insert(brandAccessLinks)
		.values({
			brandId: input.brandId,
			kind: input.kind,
			label: input.label.trim().slice(0, 80),
			tokenHash: hashAccessToken(token),
			tokenHint: tokenHint(token),
			tokenSealed: input.sealed ? sealSecret(token, SEALED.accessLinkToken) : null,
			expiresAt: input.expiresAt,
			createdByUserId: input.userId ?? null,
		})
		.returning();
	return { link: summarizeLink(row, now), token };
}

export async function listAccessLinks(brandId: string, now = new Date()): Promise<AccessLinkSummary[]> {
	const rows = await db
		.select()
		.from(brandAccessLinks)
		.where(eq(brandAccessLinks.brandId, brandId))
		.orderBy(desc(brandAccessLinks.createdAt))
		.limit(200);
	return rows.map((row) => summarizeLink(row, now));
}

/** Scoped to the brand, so an id from another brand changes nothing. */
export async function revokeAccessLink(brandId: string, linkId: string, now = new Date()): Promise<boolean> {
	const updated = await db
		.update(brandAccessLinks)
		.set({ revokedAt: now })
		.where(
			and(
				eq(brandAccessLinks.id, linkId),
				eq(brandAccessLinks.brandId, brandId),
				sql`${brandAccessLinks.revokedAt} IS NULL`,
			),
		)
		.returning({ id: brandAccessLinks.id });
	return updated.length > 0;
}

export interface ResolvedLink {
	linkId: string;
	brandId: string;
}

/** The brand a live token opens, or null for anything else: malformed, unknown, revoked or expired. */
export async function resolveAccessLink(
	token: string,
	kind: AccessLinkKind,
	now = new Date(),
): Promise<ResolvedLink | null> {
	if (!isWellFormedToken(token, kind)) return null;
	const hash = hashAccessToken(token);
	const [row] = await db
		.select({
			id: brandAccessLinks.id,
			brandId: brandAccessLinks.brandId,
			kind: brandAccessLinks.kind,
			tokenHash: brandAccessLinks.tokenHash,
			revokedAt: brandAccessLinks.revokedAt,
			expiresAt: brandAccessLinks.expiresAt,
		})
		.from(brandAccessLinks)
		.where(eq(brandAccessLinks.tokenHash, hash))
		.limit(1);
	if (!row || row.kind !== kind || !hashesMatch(row.tokenHash, hash) || !isLinkUsable(row, now)) return null;
	return { linkId: row.id, brandId: row.brandId };
}

export async function recordLinkView(linkId: string, now = new Date()): Promise<void> {
	await db
		.update(brandAccessLinks)
		.set({ viewCount: sql`${brandAccessLinks.viewCount} + 1`, lastViewedAt: now })
		.where(eq(brandAccessLinks.id, linkId));
}

/** The newest sealed dashboard link still in force, for report e-mails sent before a schedule kept one. */
export async function latestSealedLinkId(brandId: string, now = new Date()): Promise<string | null> {
	const rows = await db
		.select()
		.from(brandAccessLinks)
		.where(
			and(
				eq(brandAccessLinks.brandId, brandId),
				eq(brandAccessLinks.kind, "dashboard"),
				sql`${brandAccessLinks.tokenSealed} IS NOT NULL`,
				sql`${brandAccessLinks.revokedAt} IS NULL`,
			),
		)
		.orderBy(desc(brandAccessLinks.createdAt))
		.limit(5);
	return rows.find((row) => isLinkUsable(row, now))?.id ?? null;
}

/** The token of a sealed link still in force, or null. */
export async function openSealedLink(brandId: string, linkId: string, now = new Date()): Promise<string | null> {
	const [row] = await db
		.select()
		.from(brandAccessLinks)
		.where(and(eq(brandAccessLinks.id, linkId), eq(brandAccessLinks.brandId, brandId)))
		.limit(1);
	if (!row?.tokenSealed || !isLinkUsable(row, now)) return null;
	return openSecret(row.tokenSealed, SEALED.accessLinkToken);
}
