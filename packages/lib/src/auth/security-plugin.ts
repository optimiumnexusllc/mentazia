/**
 * Security policy and audit trail for the auth endpoints. Before: a password
 * change always signs the other sessions out, and instance-admin endpoints
 * (impersonation, roles, bans) need a session that passed a second factor.
 * After: the audit log, the second-factor mark on sessions, and turning off the
 * API keys of someone who lost the right to hold them.
 */

import { isOrgAdminRole } from "@workspace/config/roles";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getIP, getSessionFromCtx, isAPIError } from "better-auth/api";
import {
	adminSecurityState,
	adminTwoFactorRequired,
	endSessionAfterRepeatedFailures,
	markSessionMfa,
} from "../security/admin-mfa";
import { enforceIssuerStanding, revokeKeysIssuedBy } from "../security/api-key-owners";
import { recordSecurityEvent, type SecurityAction, type SecurityEventInput } from "../security/audit";

export const ADMIN_TWO_FACTOR_REQUIRED = "ADMIN_TWO_FACTOR_REQUIRED";

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

interface SessionUser {
	id: string;
	email?: string | null;
	role?: string | null;
	twoFactorEnabled?: boolean | null;
}
interface SessionData {
	user: SessionUser;
	session: { id: string; impersonatedBy?: string | null };
}

function requestMeta(ctx: HookContext): Pick<SecurityEventInput, "ipAddress" | "userAgent"> {
	const source = ctx.request ?? ctx.headers;
	return {
		ipAddress: source ? getIP(source, ctx.context.options) : null,
		userAgent: (ctx.request?.headers ?? ctx.headers)?.get("user-agent") ?? null,
	};
}

function body(ctx: HookContext): Record<string, unknown> {
	return (ctx.body as Record<string, unknown> | undefined) ?? {};
}

function text(value: unknown): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

function failed(ctx: HookContext): boolean {
	return isAPIError(ctx.context.returned) || ctx.context.returned instanceof Error;
}

function returnedObject(ctx: HookContext): Record<string, unknown> {
	const value = ctx.context.returned;
	return value && typeof value === "object" && !(value instanceof Error) ? (value as Record<string, unknown>) : {};
}

async function currentSession(ctx: HookContext): Promise<SessionData | null> {
	const fromContext = ctx.context.session as SessionData | null | undefined;
	if (fromContext) return fromContext;
	return ((await getSessionFromCtx(ctx).catch(() => null)) as SessionData | null) ?? null;
}

async function record(ctx: HookContext, session: SessionData | null, event: SecurityEventInput): Promise<void> {
	await recordSecurityEvent({
		actorUserId: session?.user.id ?? null,
		actorEmail: session?.user.email ?? null,
		impersonatorUserId: session?.session.impersonatedBy ?? null,
		...requestMeta(ctx),
		...event,
	});
}

// ── Before ──────────────────────────────────────────────────────────────────

async function requireAdminSecondFactor(ctx: HookContext): Promise<void> {
	const session = await currentSession(ctx);
	if (!session || session.user.role !== "admin") return;
	const state = await adminSecurityState({
		userId: session.user.id,
		role: session.user.role,
		twoFactorEnabled: session.user.twoFactorEnabled,
		sessionId: session.session.id,
	});
	if (state === "ok" || state === "not-admin") return;
	throw new APIError("FORBIDDEN", {
		code: ADMIN_TWO_FACTOR_REQUIRED,
		message:
			state === "enroll"
				? "Instance admins must turn on two-factor authentication first"
				: "Confirm a two-factor code for this session first",
	});
}

async function keepAdminSecondFactor(ctx: HookContext): Promise<void> {
	if (!adminTwoFactorRequired()) return;
	const session = await currentSession(ctx);
	if (session?.user.role === "admin") {
		throw new APIError("FORBIDDEN", {
			code: ADMIN_TWO_FACTOR_REQUIRED,
			message: "Instance admins keep two-factor authentication; the operator can reset it",
		});
	}
}

const ADMIN_PREFIX = "/admin/";
const UNGUARDED_ADMIN_PATHS = new Set(["/admin/stop-impersonating", "/admin/has-permission"]);

// ── After ───────────────────────────────────────────────────────────────────

type AfterHandler = (ctx: HookContext) => Promise<void>;

async function signedIn(ctx: HookContext): Promise<void> {
	const fresh = ctx.context.newSession as SessionData | null;
	if (failed(ctx)) {
		await record(ctx, null, {
			action: "auth.sign_in_failed",
			outcome: "failure",
			actorEmail: text(body(ctx).email),
			details: { method: ctx.path === "/sign-in/email" ? "email" : ctx.path },
		});
		return;
	}
	const pending = returnedObject(ctx).twoFactorRedirect === true;
	const user = fresh?.user;
	await record(ctx, fresh, {
		action: "auth.sign_in",
		actorUserId: user?.id ?? null,
		actorEmail: user?.email ?? text(body(ctx).email),
		details: { method: ctx.path.startsWith("/callback/") ? "social" : "email", secondFactorPending: pending },
	});
}

async function twoFactorVerified(ctx: HookContext): Promise<void> {
	// Null during a sign-in challenge; the signed-in session when confirming or enabling.
	const previous = await currentSession(ctx);
	const fresh = ctx.context.newSession as SessionData | null;
	const factor = ctx.path.endsWith("backup-code") ? "backup-code" : "totp";
	if (failed(ctx)) {
		await record(ctx, previous, {
			action: "auth.two_factor_challenge_failed",
			outcome: "failure",
			details: { factor },
		});
		if (previous) await endSessionAfterRepeatedFailures(previous.user.id, previous.session.id);
		return;
	}
	const verified = fresh ?? previous;
	if (verified) await markSessionMfa(verified.session.id, verified.user.id);
	const enabledNow = Boolean(previous && fresh && previous.user.twoFactorEnabled !== true);
	await record(ctx, verified, {
		action: enabledNow ? "two_factor.enabled" : "auth.two_factor_challenge",
		details: { factor },
	});
}

function simpleEvent(action: SecurityAction): AfterHandler {
	return async (ctx) => {
		if (failed(ctx)) return;
		await record(ctx, await currentSession(ctx), { action });
	};
}

function targetedAdminEvent(
	action: SecurityAction,
	detail?: (b: Record<string, unknown>) => Record<string, unknown>,
): AfterHandler {
	return async (ctx) => {
		if (failed(ctx)) return;
		const b = body(ctx);
		await record(ctx, await currentSession(ctx), {
			action,
			targetType: "user",
			targetId: text(b.userId),
			details: detail?.(b) ?? null,
		});
	};
}

async function impersonationStopped(ctx: HookContext): Promise<void> {
	if (failed(ctx)) return;
	const restored = returnedObject(ctx) as { user?: SessionUser };
	await record(ctx, null, {
		action: "admin.impersonation_stopped",
		actorUserId: restored.user?.id ?? null,
		actorEmail: restored.user?.email ?? null,
	});
}

async function userBanned(ctx: HookContext): Promise<void> {
	if (failed(ctx)) return;
	const session = await currentSession(ctx);
	const userId = text(body(ctx).userId);
	await record(ctx, session, { action: "admin.user_banned", targetType: "user", targetId: userId });
	if (userId) await revokeKeysIssuedBy({ userId, reason: "banned", actorUserId: session?.user.id ?? null });
}

async function userRemoved(ctx: HookContext): Promise<void> {
	if (failed(ctx)) return;
	const session = await currentSession(ctx);
	const userId = text(body(ctx).userId);
	await record(ctx, session, { action: "admin.user_removed", targetType: "user", targetId: userId });
	if (userId) await revokeKeysIssuedBy({ userId, reason: "user-removed", actorUserId: session?.user.id ?? null });
}

interface MemberRow {
	id?: string;
	userId?: string;
	organizationId?: string;
	role?: string;
}

function memberEvent(action: SecurityAction, pick: (ctx: HookContext) => MemberRow | undefined): AfterHandler {
	return async (ctx) => {
		if (failed(ctx)) return;
		const session = await currentSession(ctx);
		const row = pick(ctx);
		const organizationId = row?.organizationId ?? text(body(ctx).organizationId);
		await record(ctx, session, {
			action,
			organizationId,
			targetType: "member",
			targetId: row?.userId ?? null,
			details: row?.role ? { role: row.role, admin: isOrgAdminRole(row.role) } : null,
		});
		if (row?.userId && organizationId) {
			await enforceIssuerStanding({ userId: row.userId, organizationId, actorUserId: session?.user.id ?? null });
		}
	};
}

async function invitationCreated(ctx: HookContext): Promise<void> {
	if (failed(ctx)) return;
	const b = body(ctx);
	await record(ctx, await currentSession(ctx), {
		action: "org.member_invited",
		organizationId: text(returnedObject(ctx).organizationId) ?? text(b.organizationId),
		targetType: "invitation",
		targetId: text(returnedObject(ctx).id),
		targetLabel: text(b.email),
		details: { role: text(b.role) },
	});
}

async function invitationCancelled(ctx: HookContext): Promise<void> {
	if (failed(ctx)) return;
	await record(ctx, await currentSession(ctx), {
		action: "org.invitation_cancelled",
		organizationId: text(returnedObject(ctx).organizationId),
		targetType: "invitation",
		targetId: text(body(ctx).invitationId),
		targetLabel: text(returnedObject(ctx).email),
	});
}

async function invitationAccepted(ctx: HookContext): Promise<void> {
	if (failed(ctx)) return;
	const result = returnedObject(ctx) as { member?: MemberRow; invitation?: { organizationId?: string } };
	await record(ctx, await currentSession(ctx), {
		action: "org.member_joined",
		organizationId: result.member?.organizationId ?? result.invitation?.organizationId ?? null,
		targetType: "member",
		targetId: result.member?.userId ?? null,
		details: result.member?.role ? { role: result.member.role } : null,
	});
}

const AFTER_HANDLERS: Record<string, AfterHandler> = {
	"/sign-in/email": signedIn,
	"/two-factor/verify-totp": twoFactorVerified,
	"/two-factor/verify-backup-code": twoFactorVerified,
	"/two-factor/disable": simpleEvent("two_factor.disabled"),
	"/two-factor/generate-backup-codes": simpleEvent("two_factor.backup_codes_regenerated"),
	"/change-password": simpleEvent("password.changed"),
	"/change-email": simpleEvent("email.change_requested"),
	"/admin/impersonate-user": targetedAdminEvent("admin.impersonation_started"),
	"/admin/stop-impersonating": impersonationStopped,
	"/admin/set-role": targetedAdminEvent("admin.role_changed", (b) => ({ role: text(b.role) })),
	"/admin/ban-user": userBanned,
	"/admin/unban-user": targetedAdminEvent("admin.user_unbanned"),
	"/admin/remove-user": userRemoved,
	"/admin/set-user-password": targetedAdminEvent("admin.user_password_set"),
	"/admin/revoke-user-sessions": targetedAdminEvent("admin.sessions_revoked"),
	"/organization/create-invitation": invitationCreated,
	"/organization/cancel-invitation": invitationCancelled,
	"/organization/accept-invitation": invitationAccepted,
	"/organization/remove-member": memberEvent(
		"org.member_removed",
		(ctx) => (returnedObject(ctx) as { member?: MemberRow }).member,
	),
	"/organization/leave": memberEvent("org.member_left", (ctx) => returnedObject(ctx) as MemberRow),
	"/organization/update-member-role": memberEvent("org.member_role_changed", (ctx) => returnedObject(ctx) as MemberRow),
};

function afterHandlerFor(path: string | undefined): AfterHandler | undefined {
	if (!path) return undefined;
	if (path.startsWith("/callback/")) return signedIn;
	return AFTER_HANDLERS[path];
}

export function securityPlugin(): BetterAuthPlugin {
	return {
		id: "mentazia-security",
		hooks: {
			before: [
				{
					matcher: (ctx) => ctx.path === "/change-password",
					handler: createAuthMiddleware(async (ctx) => ({
						context: { body: { ...body(ctx), revokeOtherSessions: true } },
					})),
				},
				{
					matcher: (ctx) => Boolean(ctx.path?.startsWith(ADMIN_PREFIX) && !UNGUARDED_ADMIN_PATHS.has(ctx.path)),
					handler: createAuthMiddleware(async (ctx) => {
						await requireAdminSecondFactor(ctx);
					}),
				},
				{
					matcher: (ctx) => ctx.path === "/two-factor/disable",
					handler: createAuthMiddleware(async (ctx) => {
						await keepAdminSecondFactor(ctx);
					}),
				},
			],
			after: [
				{
					matcher: (ctx) => afterHandlerFor(ctx.path) !== undefined,
					handler: createAuthMiddleware(async (ctx) => {
						try {
							await afterHandlerFor(ctx.path)?.(ctx);
						} catch (error) {
							console.error("[security] after hook failed:", ctx.path, error instanceof Error ? error.message : error);
						}
					}),
				},
			],
		},
	};
}
