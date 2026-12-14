/**
 * Who issued each organization API key, and the rule that a key lives no
 * longer than its issuer's right to issue it: leaving the organization, losing
 * the admin role or being banned turns the issuer's keys off.
 */

import { isOrgAdminRole } from "@workspace/config/roles";
import { and, eq, gt, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { db } from "../db/db";
import { apikey, member, user } from "../db/schema-auth";
import { apiKeyOwners } from "../db/schema-security";
import { recordSecurityEvent } from "./audit";

const ONE_MONTH = 30;
const THREE_MONTHS = 90;
const SIX_MONTHS = 180;
const ONE_YEAR = 365;
export const API_KEY_EXPIRY_DAYS = [ONE_MONTH, THREE_MONTHS, SIX_MONTHS, ONE_YEAR] as const;
export const DEFAULT_API_KEY_EXPIRY_DAYS = ONE_YEAR;
export const API_KEY_REMINDER_DAYS = 14;
const DAY_MS = 86_400_000;

export type RevocationReason =
	| "left-organization"
	| "lost-admin-role"
	| "banned"
	| "user-removed"
	| "unknown-issuer"
	| "revoked";

export interface KeyOwner {
	keyId: string;
	organizationId: string;
	createdByUserId: string | null;
	createdByEmail: string | null;
	needsReview: boolean;
	revokedAt: Date | null;
	revokedReason: string | null;
}

export async function recordApiKeyOwner(input: {
	keyId: string;
	organizationId: string;
	userId: string;
	email: string | null;
}): Promise<void> {
	await db
		.insert(apiKeyOwners)
		.values({
			keyId: input.keyId,
			organizationId: input.organizationId,
			createdByUserId: input.userId,
			createdByEmail: input.email,
		})
		.onConflictDoNothing({ target: apiKeyOwners.keyId });
}

export async function listKeyOwners(organizationId: string): Promise<Map<string, KeyOwner>> {
	const rows = await db
		.select({
			keyId: apiKeyOwners.keyId,
			organizationId: apiKeyOwners.organizationId,
			createdByUserId: apiKeyOwners.createdByUserId,
			createdByEmail: apiKeyOwners.createdByEmail,
			needsReview: apiKeyOwners.needsReview,
			revokedAt: apiKeyOwners.revokedAt,
			revokedReason: apiKeyOwners.revokedReason,
			currentEmail: user.email,
		})
		.from(apiKeyOwners)
		.leftJoin(user, eq(user.id, apiKeyOwners.createdByUserId))
		.where(eq(apiKeyOwners.organizationId, organizationId));
	return new Map(
		rows.map(({ currentEmail, ...row }) => [row.keyId, { ...row, createdByEmail: currentEmail ?? row.createdByEmail }]),
	);
}

export type IssuerStanding = { ok: true; owner: KeyOwner } | { ok: false; reason: RevocationReason };

/**
 * Whether a key may still authenticate. A key issued before issuers were
 * recorded has a row flagged for review and stays valid; any other key needs
 * its issuer to still be an unbanned admin of the key's organization. A key
 * with no row at all was not issued from the key page (the migration gave
 * every older key one), so nobody answers for it: refused.
 */
export async function issuerStanding(keyId: string, organizationId: string, now = new Date()): Promise<IssuerStanding> {
	const [owner] = await db.select().from(apiKeyOwners).where(eq(apiKeyOwners.keyId, keyId)).limit(1);
	if (!owner) return { ok: false, reason: "unknown-issuer" };
	if (owner.revokedAt) return { ok: false, reason: (owner.revokedReason as RevocationReason | null) ?? "revoked" };
	if (!owner.createdByUserId) return { ok: true, owner };

	const [row] = await db
		.select({ banned: user.banned, banExpires: user.banExpires, role: member.role })
		.from(user)
		.leftJoin(member, and(eq(member.userId, user.id), eq(member.organizationId, organizationId)))
		.where(eq(user.id, owner.createdByUserId))
		.limit(1);
	if (!row) return { ok: false, reason: "user-removed" };
	if (row.banned && (!row.banExpires || row.banExpires > now)) return { ok: false, reason: "banned" };
	if (!row.role) return { ok: false, reason: "left-organization" };
	if (!isOrgAdminRole(row.role)) return { ok: false, reason: "lost-admin-role" };
	return { ok: true, owner };
}

/**
 * Turns the listed keys off and records why. Disabling rather than deleting
 * keeps the row, so the key page can still show that the key existed.
 */
async function revokeKeys(keyIds: string[], reason: RevocationReason, actorUserId: string | null): Promise<string[]> {
	if (keyIds.length === 0) return [];
	const now = new Date();
	const revoked = await db.transaction(async (tx) => {
		const updated = await tx
			.update(apiKeyOwners)
			.set({ revokedAt: now, revokedReason: reason })
			.where(and(inArray(apiKeyOwners.keyId, keyIds), isNull(apiKeyOwners.revokedAt)))
			.returning({ keyId: apiKeyOwners.keyId, organizationId: apiKeyOwners.organizationId });
		if (updated.length > 0) {
			await tx
				.update(apikey)
				.set({ enabled: false, updatedAt: now })
				.where(
					inArray(
						apikey.id,
						updated.map((row) => row.keyId),
					),
				);
		}
		return updated;
	});
	await Promise.all(
		revoked.map((row) =>
			recordSecurityEvent({
				action: "api_key.auto_revoked",
				actorUserId,
				organizationId: row.organizationId,
				targetType: "api_key",
				targetId: row.keyId,
				details: { reason },
			}),
		),
	);
	return revoked.map((row) => row.keyId);
}

/** Every live key the user issued, in one organization or in all of them. */
async function keysIssuedBy(userId: string, organizationId?: string): Promise<string[]> {
	const rows = await db
		.select({ keyId: apiKeyOwners.keyId })
		.from(apiKeyOwners)
		.where(
			and(
				eq(apiKeyOwners.createdByUserId, userId),
				isNull(apiKeyOwners.revokedAt),
				organizationId ? eq(apiKeyOwners.organizationId, organizationId) : undefined,
			),
		);
	return rows.map((row) => row.keyId);
}

export async function revokeKeysIssuedBy(input: {
	userId: string;
	organizationId?: string;
	reason: RevocationReason;
	actorUserId?: string | null;
}): Promise<string[]> {
	const keyIds = await keysIssuedBy(input.userId, input.organizationId);
	return revokeKeys(keyIds, input.reason, input.actorUserId ?? null);
}

/** After a membership change: the keys go if their issuer no longer holds an admin role there. */
export async function enforceIssuerStanding(input: {
	userId: string;
	organizationId: string;
	actorUserId?: string | null;
}): Promise<string[]> {
	const keyIds = await keysIssuedBy(input.userId, input.organizationId);
	if (keyIds.length === 0) return [];
	const [first] = keyIds;
	const standing = await issuerStanding(first ?? "", input.organizationId);
	if (standing.ok) return [];
	return revokeKeys(keyIds, standing.reason, input.actorUserId ?? null);
}

export async function markKeyRevoked(keyId: string): Promise<void> {
	await db
		.update(apiKeyOwners)
		.set({ revokedAt: new Date(), revokedReason: "revoked" })
		.where(and(eq(apiKeyOwners.keyId, keyId), isNull(apiKeyOwners.revokedAt)));
}

/** Refused at use time: the key is switched off then too, so the page shows it. */
export async function revokeForStanding(keyId: string, reason: RevocationReason): Promise<void> {
	if (reason === "unknown-issuer") await recordUnknownIssuer(keyId);
	await revokeKeys([keyId], reason, null);
}

/** A row for a key that has none, so it can be switched off and listed like the others. */
async function recordUnknownIssuer(keyId: string): Promise<void> {
	const [key] = await db
		.select({ organizationId: apikey.referenceId })
		.from(apikey)
		.where(eq(apikey.id, keyId))
		.limit(1);
	if (!key?.organizationId) return;
	await db
		.insert(apiKeyOwners)
		.values({ keyId, organizationId: key.organizationId, needsReview: true })
		.onConflictDoNothing({ target: apiKeyOwners.keyId });
}

export interface ExpiringKey {
	keyId: string;
	name: string | null;
	organizationId: string;
	expiresAt: Date;
	createdByUserId: string | null;
}

/** Live keys that expire within the reminder window and have not been reminded about. */
export async function keysDueForReminder(now = new Date()): Promise<ExpiringKey[]> {
	const horizon = new Date(now.getTime() + API_KEY_REMINDER_DAYS * DAY_MS);
	const rows = await db
		.select({
			keyId: apikey.id,
			name: apikey.name,
			organizationId: apikey.referenceId,
			expiresAt: apikey.expiresAt,
			createdByUserId: apiKeyOwners.createdByUserId,
		})
		.from(apikey)
		.innerJoin(apiKeyOwners, eq(apiKeyOwners.keyId, apikey.id))
		.where(
			and(
				eq(apikey.enabled, true),
				isNotNull(apikey.expiresAt),
				gt(apikey.expiresAt, now),
				lte(apikey.expiresAt, horizon),
				isNull(apiKeyOwners.revokedAt),
				isNull(apiKeyOwners.expiryReminderSentAt),
			),
		);
	return rows.flatMap((row) => (row.expiresAt ? [{ ...row, expiresAt: row.expiresAt }] : []));
}

export async function markReminderSent(keyId: string, now = new Date()): Promise<void> {
	await db.update(apiKeyOwners).set({ expiryReminderSentAt: now }).where(eq(apiKeyOwners.keyId, keyId));
}

/** The addresses a reminder goes to: the issuer when still an admin there, otherwise every admin of the organization. */
export async function reminderRecipients(key: ExpiringKey): Promise<string[]> {
	const admins = await db
		.select({ userId: member.userId, email: user.email, role: member.role })
		.from(member)
		.innerJoin(user, eq(user.id, member.userId))
		.where(eq(member.organizationId, key.organizationId));
	const eligible = admins.filter((row) => isOrgAdminRole(row.role));
	const issuer = eligible.find((row) => row.userId === key.createdByUserId);
	return issuer ? [issuer.email] : eligible.map((row) => row.email);
}
