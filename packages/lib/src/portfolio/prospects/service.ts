/** Pitch audits: created against a monthly quota, listed, shared by a time-limited link and removed. */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { PROSPECT_MAX_COMPETITORS, PROSPECT_PROMPTS, prospectAuditsPerMonth } from "@workspace/config/plans";
import { and, desc, eq, gte, isNull, ne, sql } from "drizzle-orm";
import { db } from "../../db/db";
import { type ProspectAudit, type ProspectCompetitor, prospectAudits, prospectRuns } from "../../db/schema-portfolio";
import { getOrgEntitlements } from "../../entitlements";
import { marketFor } from "../../markets";
import { normalizeAuditUrl } from "../../site-audit/safe-fetch";

export const MAX_SHARE_DAYS = 90;
export const DEFAULT_SHARE_DAYS = 30;
const DAY_MS = 86_400_000;
const MAX_NAME = 100;
const MAX_PROMPT = 300;
const TOKEN_PREFIX = "mzp_";
// "mzp_" and 43 base64url characters: accepts "mzp_" + 43 × "a", rejects "mzd_…" or a shorter token.
const TOKEN_PATTERN = /^mzp_[A-Za-z0-9_-]{43}$/;
// A leading "www.": "www.acme.ci" becomes "acme.ci", "wwwacme.ci" stays.
const LEADING_WWW = /^www\./;
const TOKEN_BYTES = 32;
const HINT_CHARS = 8;
const LISTED = 200;

export type ProspectErrorCode = "quota" | "website" | "name" | "competitors" | "prompts" | "not-found" | "not-ready";

export class ProspectError extends Error {
	constructor(public readonly code: ProspectErrorCode) {
		super(code);
	}
}

export interface ProspectQuota {
	limit: number;
	used: number;
	remaining: number;
	/** The first day of the next month, UTC, when the count starts again. */
	resetsAt: string;
}

function monthStart(now: Date): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function nextMonthStart(now: Date): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

type Conn = Pick<typeof db, "select">;

/** A failed audit gives its slot back (the agency got nothing for it); a deleted one doesn't. */
async function usedThisMonth(organizationId: string, now: Date, conn: Conn = db): Promise<number> {
	const [row] = await conn
		.select({ count: sql<number>`count(*)::int` })
		.from(prospectAudits)
		.where(
			and(
				eq(prospectAudits.organizationId, organizationId),
				gte(prospectAudits.createdAt, monthStart(now)),
				ne(prospectAudits.status, "failed"),
			),
		);
	return row?.count ?? 0;
}

export async function prospectQuota(organizationId: string, now = new Date()): Promise<ProspectQuota> {
	const [entitlements, used] = await Promise.all([
		getOrgEntitlements(organizationId),
		usedThisMonth(organizationId, now),
	]);
	const limit = prospectAuditsPerMonth(entitlements);
	return { limit, used, remaining: Math.max(0, limit - used), resetsAt: nextMonthStart(now).toISOString() };
}

export interface ProspectInput {
	name: string;
	website: string;
	country?: string | null;
	competitors?: readonly { name: string; domain: string }[];
	prompts?: readonly string[];
}

function hostOf(raw: string): string | null {
	try {
		return normalizeAuditUrl(raw).hostname.replace(LEADING_WWW, "");
	} catch {
		return null;
	}
}

interface CleanProspect {
	name: string;
	website: string;
	country: string | null;
	language: string | null;
	competitors: ProspectCompetitor[];
	prompts: string[];
}

export function cleanProspectInput(input: ProspectInput): CleanProspect {
	const name = input.name.trim();
	if (!name || name.length > MAX_NAME) throw new ProspectError("name");
	let website: string;
	try {
		website = normalizeAuditUrl(input.website).origin;
	} catch {
		throw new ProspectError("website");
	}
	const competitors = (input.competitors ?? [])
		.map((competitor) => ({ name: competitor.name.trim(), domain: hostOf(competitor.domain) }))
		.filter((competitor) => competitor.name || competitor.domain);
	if (
		competitors.length > PROSPECT_MAX_COMPETITORS ||
		competitors.some((competitor) => !competitor.name || competitor.name.length > MAX_NAME || !competitor.domain)
	) {
		throw new ProspectError("competitors");
	}
	const prompts = [...new Set((input.prompts ?? []).map((prompt) => prompt.trim()).filter(Boolean))];
	if (prompts.length > PROSPECT_PROMPTS || prompts.some((prompt) => prompt.length > MAX_PROMPT)) {
		throw new ProspectError("prompts");
	}
	const market = marketFor(input.country ?? null);
	return {
		name,
		website,
		country: market?.code ?? null,
		language: market?.language ?? null,
		competitors: competitors.map((competitor) => ({ name: competitor.name, domain: competitor.domain ?? "" })),
		prompts,
	};
}

/** Counted and inserted under one lock, so two clicks can't both spend the last audit of the month. */
export async function createProspect(
	organizationId: string,
	input: ProspectInput,
	userId: string | null,
	now = new Date(),
): Promise<ProspectAudit> {
	const clean = cleanProspectInput(input);
	const limit = prospectAuditsPerMonth(await getOrgEntitlements(organizationId));
	return db.transaction(async (tx) => {
		await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`prospects:${organizationId}`}))`);
		if ((await usedThisMonth(organizationId, now, tx)) >= limit) throw new ProspectError("quota");
		const [row] = await tx
			.insert(prospectAudits)
			.values({ organizationId, ...clean, createdByUserId: userId, createdAt: now })
			.returning();
		return row;
	});
}

export interface ProspectListItem {
	id: string;
	name: string;
	website: string;
	country: string | null;
	status: ProspectAudit["status"];
	error: string | null;
	visibility: number | null;
	answers: number;
	shared: boolean;
	shareExpiresAt: string | null;
	shareViewCount: number;
	convertedBrandId: string | null;
	createdAt: string;
	completedAt: string | null;
}

function shareActive(row: ProspectAudit, now: Date): boolean {
	return row.shareTokenHash !== null && row.shareExpiresAt !== null && row.shareExpiresAt.getTime() > now.getTime();
}

export function listItem(row: ProspectAudit, now = new Date()): ProspectListItem {
	return {
		id: row.id,
		name: row.name,
		website: row.website,
		country: row.country,
		status: row.status,
		error: row.error,
		visibility: row.summary?.visibility ?? null,
		answers: row.summary?.answers ?? 0,
		shared: shareActive(row, now),
		shareExpiresAt: row.shareExpiresAt?.toISOString() ?? null,
		shareViewCount: row.shareViewCount,
		convertedBrandId: row.convertedBrandId,
		createdAt: row.createdAt.toISOString(),
		completedAt: row.completedAt?.toISOString() ?? null,
	};
}

export async function listProspects(organizationId: string, now = new Date()): Promise<ProspectListItem[]> {
	const rows = await db
		.select()
		.from(prospectAudits)
		.where(and(eq(prospectAudits.organizationId, organizationId), isNull(prospectAudits.deletedAt)))
		.orderBy(desc(prospectAudits.createdAt))
		.limit(LISTED);
	return rows.map((row) => listItem(row, now));
}

/** Scoped to the organization: someone else's audit reads as missing. */
export async function getProspect(organizationId: string, prospectId: string): Promise<ProspectAudit> {
	const [row] = await db
		.select()
		.from(prospectAudits)
		.where(
			and(
				eq(prospectAudits.id, prospectId),
				eq(prospectAudits.organizationId, organizationId),
				isNull(prospectAudits.deletedAt),
			),
		)
		.limit(1);
	if (!row) throw new ProspectError("not-found");
	return row;
}

/** The answers and the share link go; the row stays, hidden, so the month's count doesn't drop. */
export async function deleteProspect(organizationId: string, prospectId: string, now = new Date()): Promise<void> {
	const removed = await db
		.update(prospectAudits)
		.set({
			deletedAt: now,
			summary: null,
			shareTokenHash: null,
			shareTokenHint: null,
			shareExpiresAt: null,
		})
		.where(
			and(
				eq(prospectAudits.id, prospectId),
				eq(prospectAudits.organizationId, organizationId),
				isNull(prospectAudits.deletedAt),
			),
		)
		.returning({ id: prospectAudits.id });
	if (removed.length === 0) throw new ProspectError("not-found");
	await db.delete(prospectRuns).where(eq(prospectRuns.prospectId, prospectId));
}

export interface ProspectAnswer {
	prompt: string;
	model: string;
	brandMentioned: boolean;
	competitorsMentioned: string[];
	excerpt: string;
}

const EXCERPT_CHARS = 400;

/** A short passage per answer, for the agency's own view; the public report shows only the figures. */
export async function prospectAnswers(prospectId: string): Promise<ProspectAnswer[]> {
	const rows = await db
		.select({
			prompt: prospectRuns.prompt,
			model: prospectRuns.model,
			brandMentioned: prospectRuns.brandMentioned,
			competitorsMentioned: prospectRuns.competitorsMentioned,
			text: prospectRuns.textContent,
		})
		.from(prospectRuns)
		.where(eq(prospectRuns.prospectId, prospectId))
		.orderBy(prospectRuns.prompt, prospectRuns.model);
	return rows.map(({ text, ...row }) => ({
		...row,
		excerpt: text.length > EXCERPT_CHARS ? `${text.slice(0, EXCERPT_CHARS - 1).trimEnd()}…` : text,
	}));
}

// ── Share links ────────────────────────────────────────────────────────────

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function isProspectToken(token: string): boolean {
	return TOKEN_PATTERN.test(token);
}

/** The token is returned this once; a new link replaces the previous one. */
export async function shareProspect(
	organizationId: string,
	prospectId: string,
	days = DEFAULT_SHARE_DAYS,
	now = new Date(),
): Promise<{ token: string; expiresAt: string }> {
	const row = await getProspect(organizationId, prospectId);
	if (row.status !== "completed" && row.status !== "converted") throw new ProspectError("not-ready");
	const span = Math.min(Math.max(1, Math.floor(days)), MAX_SHARE_DAYS);
	const token = `${TOKEN_PREFIX}${randomBytes(TOKEN_BYTES).toString("base64url")}`;
	const expiresAt = new Date(now.getTime() + span * DAY_MS);
	await db
		.update(prospectAudits)
		.set({
			shareTokenHash: hashToken(token),
			shareTokenHint: `${token.slice(0, HINT_CHARS)}…`,
			shareExpiresAt: expiresAt,
			shareViewCount: 0,
			shareLastViewedAt: null,
		})
		.where(eq(prospectAudits.id, row.id));
	return { token, expiresAt: expiresAt.toISOString() };
}

export async function revokeProspectShare(organizationId: string, prospectId: string): Promise<void> {
	const row = await getProspect(organizationId, prospectId);
	await db
		.update(prospectAudits)
		.set({ shareTokenHash: null, shareTokenHint: null, shareExpiresAt: null })
		.where(eq(prospectAudits.id, row.id));
}

/** The audit a live token opens, or null: malformed, unknown, revoked or expired all read the same. */
export async function resolveProspectShare(token: string, now = new Date()): Promise<ProspectAudit | null> {
	if (!isProspectToken(token)) return null;
	const hash = hashToken(token);
	const [row] = await db.select().from(prospectAudits).where(eq(prospectAudits.shareTokenHash, hash)).limit(1);
	if (!row?.shareTokenHash || !shareActive(row, now)) return null;
	const stored = Buffer.from(row.shareTokenHash, "hex");
	const given = Buffer.from(hash, "hex");
	if (stored.length !== given.length || !timingSafeEqual(stored, given)) return null;
	await db
		.update(prospectAudits)
		.set({ shareViewCount: sql`${prospectAudits.shareViewCount} + 1`, shareLastViewedAt: now })
		.where(eq(prospectAudits.id, row.id));
	return row;
}
