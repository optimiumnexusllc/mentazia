/**
 * The security audit log: who signed in or failed to, who impersonated whom,
 * role changes, bans, API keys, memberships, passwords and second factors.
 * Nothing secret is ever stored: details pass through `scrubDetails`.
 */

import { and, desc, eq, gte, ilike, lt, or, type SQL } from "drizzle-orm";
import { db } from "../db/db";
import { type SecurityEventDetails, type SecurityEventOutcome, securityEvents } from "../db/schema-security";

export const SECURITY_ACTIONS = [
	"auth.sign_in",
	"auth.sign_in_failed",
	"auth.two_factor_challenge",
	"auth.two_factor_challenge_failed",
	"auth.step_up",
	"auth.step_up_failed",
	"password.changed",
	"password.reset",
	"password.reset_requested",
	"email.change_requested",
	"two_factor.enabled",
	"two_factor.disabled",
	"two_factor.backup_codes_regenerated",
	"two_factor.reset_by_operator",
	"admin.impersonation_started",
	"admin.impersonation_stopped",
	"admin.role_changed",
	"admin.user_banned",
	"admin.user_unbanned",
	"admin.user_removed",
	"admin.user_password_set",
	"admin.sessions_revoked",
	"admin.api_key_used",
	"api_key.created",
	"api_key.revoked",
	"api_key.auto_revoked",
	"api_key.expiry_reminder_sent",
	"org.member_invited",
	"org.invitation_cancelled",
	"org.member_joined",
	"org.member_removed",
	"org.member_left",
	"org.member_role_changed",
	"org.client_brands_changed",
	"org.erased",
	"org.erase_reauth_failed",
	"secrets.resealed",
] as const;

export type SecurityAction = (typeof SECURITY_ACTIONS)[number];

export interface SecurityEventInput {
	action: SecurityAction;
	outcome?: SecurityEventOutcome;
	actorUserId?: string | null;
	actorEmail?: string | null;
	impersonatorUserId?: string | null;
	organizationId?: string | null;
	targetType?: string | null;
	targetId?: string | null;
	targetLabel?: string | null;
	ipAddress?: string | null;
	userAgent?: string | null;
	details?: Record<string, unknown> | null;
}

// Detail names that may carry a secret: matches "password", "apiKey", "otpCode", "secretSealed"; keeps "brandIds", "role".
// https://regex101.com/?regex=pass%28word%29%3F%7Csecret%7Ctoken%7Ckey%24%7C%5Ekey%7Cotp%7Ccode%7Ccredential%7Cauthorization%7Ccookie%7Chash&flags=i
const SECRET_KEY = /pass(word)?|secret|token|key$|^key|otp|code|credential|authorization|cookie|hash/i;
const MAX_TEXT = 300;
const MAX_LIST = 50;
export const DEFAULT_RETENTION_DAYS = 365;
const MIN_RETENTION_DAYS = 30;
const DAY_MS = 86_400_000;

function clip(value: string | null | undefined): string | null {
	if (value === null || value === undefined) return null;
	return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value;
}

function scrubValue(value: unknown): SecurityEventDetails[string] | undefined {
	if (typeof value === "string") return clip(value);
	if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
	if (!Array.isArray(value)) return undefined;
	return value
		.filter((item): item is string => typeof item === "string")
		.slice(0, MAX_LIST)
		.map((item) => clip(item) ?? "");
}

/** Drops anything whose name suggests a secret, and anything that is not a plain scalar or a list of strings. */
export function scrubDetails(details: Record<string, unknown> | null | undefined): SecurityEventDetails | null {
	if (!details) return null;
	const out: SecurityEventDetails = Object.fromEntries(
		Object.entries(details)
			.filter(([name]) => !SECRET_KEY.test(name))
			.map(([name, value]) => [name, scrubValue(value)] as const)
			.filter((entry): entry is readonly [string, SecurityEventDetails[string]] => entry[1] !== undefined),
	);
	return Object.keys(out).length > 0 ? out : null;
}

export function securityEventRow(input: SecurityEventInput): typeof securityEvents.$inferInsert {
	return {
		action: input.action,
		outcome: input.outcome ?? "success",
		actorUserId: input.actorUserId ?? null,
		actorEmail: clip(input.actorEmail?.toLowerCase()),
		impersonatorUserId: input.impersonatorUserId ?? null,
		organizationId: input.organizationId ?? null,
		targetType: clip(input.targetType),
		targetId: clip(input.targetId),
		targetLabel: clip(input.targetLabel),
		ipAddress: clip(input.ipAddress),
		userAgent: clip(input.userAgent),
		details: scrubDetails(input.details),
	};
}

/** Never throws: a failed audit write must not fail the action it describes. */
export async function recordSecurityEvent(input: SecurityEventInput): Promise<void> {
	try {
		await db.insert(securityEvents).values(securityEventRow(input));
	} catch (error) {
		console.error("[security-audit] could not record", input.action, error instanceof Error ? error.message : error);
	}
}

export interface SecurityEventFilter {
	action?: string;
	search?: string;
	outcome?: SecurityEventOutcome;
	organizationId?: string;
	since?: Date;
	page: number;
	pageSize: number;
}

export type SecurityEventRow = typeof securityEvents.$inferSelect;

function filterConditions(filter: SecurityEventFilter): SQL[] {
	const conditions: SQL[] = [];
	if (filter.action) conditions.push(eq(securityEvents.action, filter.action));
	if (filter.outcome) conditions.push(eq(securityEvents.outcome, filter.outcome));
	if (filter.organizationId) conditions.push(eq(securityEvents.organizationId, filter.organizationId));
	if (filter.since) conditions.push(gte(securityEvents.createdAt, filter.since));
	const search = filter.search?.trim();
	if (search) {
		// LIKE wildcards and the escape character itself: "50%_off" becomes "50\\%\\_off"; "plain" is unchanged.
		// https://regex101.com/?regex=%5B%5C%5C%25_%5D
		const pattern = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		const match = or(
			ilike(securityEvents.actorEmail, pattern),
			ilike(securityEvents.targetLabel, pattern),
			eq(securityEvents.actorUserId, search),
			eq(securityEvents.targetId, search),
			eq(securityEvents.ipAddress, search),
		);
		if (match) conditions.push(match);
	}
	return conditions;
}

export async function listSecurityEvents(
	filter: SecurityEventFilter,
): Promise<{ events: SecurityEventRow[]; hasMore: boolean }> {
	const conditions = filterConditions(filter);
	const rows = await db
		.select()
		.from(securityEvents)
		.where(conditions.length > 0 ? and(...conditions) : undefined)
		.orderBy(desc(securityEvents.createdAt), desc(securityEvents.id))
		.limit(filter.pageSize + 1)
		.offset(filter.page * filter.pageSize);
	return { events: rows.slice(0, filter.pageSize), hasMore: rows.length > filter.pageSize };
}

/** SECURITY_EVENTS_RETENTION_DAYS, never below a month so a typo cannot wipe the log. */
export function securityRetentionDays(env: Record<string, string | undefined> = process.env): number {
	const raw = Number(env.SECURITY_EVENTS_RETENTION_DAYS);
	if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_RETENTION_DAYS;
	return Math.max(MIN_RETENTION_DAYS, Math.floor(raw));
}

export async function purgeSecurityEvents(retentionDays = securityRetentionDays(), now = new Date()): Promise<number> {
	const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
	const deleted = await db
		.delete(securityEvents)
		.where(lt(securityEvents.createdAt, cutoff))
		.returning({ id: securityEvents.id });
	return deleted.length;
}
