/**
 * A second factor for instance admins: the role reaches every tenant, so a
 * password alone (or a Google account) is not enough. An admin session counts
 * only once it has passed a TOTP or backup code, whichever way it signed in.
 */

import { and, count, eq, gte, sql } from "drizzle-orm";
import { db } from "../db/db";
import { oauthAccessToken, oauthConsent, oauthRefreshToken, session, twoFactor, user } from "../db/schema-auth";
import { mfaSessions, securityEvents } from "../db/schema-security";
import { recordSecurityEvent } from "./audit";

type Env = Record<string, string | undefined>;

/**
 * ADMIN_TWO_FACTOR=required|off. By default required everywhere except the
 * white-label mode, whose identity provider owns sign-in and its factors.
 */
export function adminTwoFactorRequired(env: Env = process.env): boolean {
	const setting = env.ADMIN_TWO_FACTOR?.trim().toLowerCase();
	if (setting === "off") return false;
	if (setting === "required") return true;
	return env.DEPLOYMENT_MODE !== "whitelabel";
}

export type AdminSecurityState = "not-admin" | "ok" | "enroll" | "verify";

export interface AdminCandidate {
	userId: string;
	role: string | null | undefined;
	twoFactorEnabled: boolean | null | undefined;
	sessionId: string | null | undefined;
}

export async function markSessionMfa(sessionId: string, userId: string): Promise<void> {
	await db.insert(mfaSessions).values({ sessionId, userId }).onConflictDoNothing({ target: mfaSessions.sessionId });
}

export async function isMfaSession(sessionId: string): Promise<boolean> {
	const [row] = await db
		.select({ sessionId: mfaSessions.sessionId })
		.from(mfaSessions)
		.where(eq(mfaSessions.sessionId, sessionId))
		.limit(1);
	return Boolean(row);
}

/** "enroll": no second factor yet; "verify": one exists but this session has not passed it. */
export async function adminSecurityState(
	candidate: AdminCandidate,
	env: Env = process.env,
): Promise<AdminSecurityState> {
	if (candidate.role !== "admin") return "not-admin";
	if (!adminTwoFactorRequired(env)) return "ok";
	if (!candidate.twoFactorEnabled) return "enroll";
	if (!candidate.sessionId || !(await isMfaSession(candidate.sessionId))) return "verify";
	return "ok";
}

/**
 * The operator's way back in for an admin who lost their authenticator and
 * backup codes: removes the second factor and signs the account out
 * everywhere, MCP connections included, so the next sign-in asks for a new
 * enrollment and every client must be authorized again.
 */
export async function resetTwoFactorByEmail(email: string): Promise<{ userId: string } | null> {
	const [row] = await db
		.select({ id: user.id })
		.from(user)
		.where(eq(sql`lower(${user.email})`, email.trim().toLowerCase()))
		.limit(1);
	if (!row) return null;
	await db.transaction(async (tx) => {
		await tx.delete(twoFactor).where(eq(twoFactor.userId, row.id));
		await tx.update(user).set({ twoFactorEnabled: false }).where(eq(user.id, row.id));
		await tx.delete(session).where(eq(session.userId, row.id));
		await deleteOauthGrants(tx, row.id);
		// The account is presumed to have been in someone else's hands: a client they authorized asks again.
		await tx.delete(oauthConsent).where(eq(oauthConsent.userId, row.id));
	});
	await recordSecurityEvent({
		action: "two_factor.reset_by_operator",
		targetType: "user",
		targetId: row.id,
		targetLabel: email,
	});
	return { userId: row.id };
}

async function deleteOauthGrants(executor: Pick<typeof db, "delete">, userId: string): Promise<void> {
	await executor.delete(oauthRefreshToken).where(eq(oauthRefreshToken.userId, userId));
	await executor.delete(oauthAccessToken).where(eq(oauthAccessToken.userId, userId));
}

/**
 * After a reset the account may have been in someone else's hands: their MCP
 * refresh tokens go with the sessions better-auth already revoked.
 */
export async function revokeOauthGrants(userId: string): Promise<void> {
	await db.transaction(async (tx) => {
		await deleteOauthGrants(tx, userId);
	});
}

/**
 * "established": the account has a confirmed second factor, which only a
 * session that passed it may change. "pending": an enrollment started but
 * not confirmed. "none": nothing to protect yet, anyone signed in may enroll.
 */
export type TwoFactorStanding = "none" | "pending" | "established";

export async function twoFactorStanding(userId: string): Promise<TwoFactorStanding> {
	const [account] = await db.select({ enabled: user.twoFactorEnabled }).from(user).where(eq(user.id, userId)).limit(1);
	const [factor] = await db
		.select({ verified: twoFactor.verified })
		.from(twoFactor)
		.where(eq(twoFactor.userId, userId))
		.limit(1);
	if (account?.enabled === true || (factor && factor.verified !== false)) return "established";
	return factor ? "pending" : "none";
}

export const STEP_UP_MAX_FAILURES = 5;
const STEP_UP_WINDOW_MS = 15 * 60_000;

/** Wrong codes sent by any signed-in session of the account in the last 15 minutes. */
export async function recentChallengeFailures(userId: string, now = new Date()): Promise<number> {
	const since = new Date(now.getTime() - STEP_UP_WINDOW_MS);
	const [row] = await db
		.select({ failures: count() })
		.from(securityEvents)
		.where(
			and(
				eq(securityEvents.action, "auth.two_factor_challenge_failed"),
				eq(securityEvents.actorUserId, userId),
				gte(securityEvents.createdAt, since),
			),
		);
	return row?.failures ?? 0;
}

/**
 * A signed-in session confirming a code has no attempt counter of its own in
 * better-auth, so repeated wrong codes from one session end that session.
 */
export async function endSessionAfterRepeatedFailures(
	userId: string,
	sessionId: string,
	now = new Date(),
): Promise<boolean> {
	if ((await recentChallengeFailures(userId, now)) < STEP_UP_MAX_FAILURES) return false;
	await db.delete(session).where(eq(session.id, sessionId));
	return true;
}
