/**
 * Erasing an organization from the app: its owner from the settings (an admin
 * of it, the role its creator gets), or an instance administrator for a request
 * made by e-mail. Either one types the organization's name; the owner also
 * proves who they are again, with their password or, without one, a sign-in of
 * the last ten minutes.
 */

import { isOrgAdminRole } from "@workspace/config/roles";
import { FRESH_SESSION_MS, type PasswordCheck } from "@workspace/deployment/billing/admin";
import { db } from "@workspace/lib/db/db";
import {
	type EraseOrganizationDeps,
	ErasureBlockedError,
	type ErasureSummary,
	eraseOrganization,
	OrganizationNotFoundError,
} from "@workspace/lib/db/erasure";
import { brands, member, organization } from "@workspace/lib/db/schema";
import { recordSecurityEvent } from "@workspace/lib/security/audit";
import { and, count, eq, or } from "drizzle-orm";
import { type Limit, takeSlot } from "./public-limits";

export interface ErasureRequester {
	userId: string;
	email: string;
	isPlatformAdmin: boolean;
	impersonated: boolean;
	sessionCreatedAt: Date;
	checkPassword: (password: string | undefined) => Promise<PasswordCheck>;
	ipAddress: string | null;
	userAgent: string | null;
}

export interface ErasureInput {
	organizationId: string;
	confirmation: string;
	password?: string;
	/** Instance administrators erase from /admin; the owner from the organization's settings. */
	as: "owner" | "platform-admin";
}

export type ErasureRefusal =
	| "not-found"
	| "forbidden"
	| "impersonated"
	| "self-service-off"
	| "confirmation"
	| "stale-session"
	| "password-required"
	| "password-wrong"
	| "too-many-attempts"
	| "payment-pending"
	| "stripe-unavailable";

export type ErasureOutcome = { ok: true; summary: ErasureSummary } | { ok: false; refusal: ErasureRefusal };

export interface ErasureDeps extends Omit<EraseOrganizationDeps, "conn"> {
	/** Whether an owner may erase their own organization in this deployment. */
	selfService: boolean;
	now?: () => Date;
}

export interface ErasureTarget {
	id: string;
	name: string;
	slug: string;
	brands: number;
	members: number;
}

/** By id or slug, for the administrator's search. */
export async function findErasureTarget(idOrSlug: string): Promise<ErasureTarget | null> {
	const key = idOrSlug.trim();
	const [org] = await db
		.select({ id: organization.id, name: organization.name, slug: organization.slug })
		.from(organization)
		.where(or(eq(organization.id, key), eq(organization.slug, key)))
		.limit(1);
	if (!org) return null;
	const [[brandCount], [memberCount]] = await Promise.all([
		db.select({ n: count() }).from(brands).where(eq(brands.organizationId, org.id)),
		db.select({ n: count() }).from(member).where(eq(member.organizationId, org.id)),
	]);
	return { ...org, brands: brandCount?.n ?? 0, members: memberCount?.n ?? 0 };
}

async function memberRole(userId: string, organizationId: string): Promise<string | null> {
	const [row] = await db
		.select({ role: member.role })
		.from(member)
		.where(and(eq(member.userId, userId), eq(member.organizationId, organizationId)))
		.limit(1);
	return row?.role ?? null;
}

const PASSWORD_REFUSALS: Record<PasswordCheck, ErasureRefusal | null> = {
	ok: null,
	"no-credential": null,
	absent: "password-required",
	wrong: "password-wrong",
};

const MINUTE_MS = 60_000;
const PASSWORD_TRIES = 5;
const PASSWORD_WINDOW_MINUTES = 15;

/**
 * Password checks per user and window, counted in the database before scrypt runs, so a stolen session cannot
 * guess the password at will, even with parallel requests or across instances.
 */
export function erasePasswordLimit(userId: string): Limit {
	return { key: `org-erase-reauth:${userId}`, max: PASSWORD_TRIES, windowMs: PASSWORD_WINDOW_MINUTES * MINUTE_MS };
}

async function recordReauthFailure(requester: ErasureRequester, input: ErasureInput, refusal: ErasureRefusal) {
	await recordSecurityEvent({
		action: "org.erase_reauth_failed",
		outcome: "failure",
		actorUserId: requester.userId,
		actorEmail: requester.email,
		organizationId: input.organizationId,
		targetType: "organization",
		targetId: input.organizationId,
		ipAddress: requester.ipAddress,
		userAgent: requester.userAgent,
		details: { refusal },
	});
}

async function ownerProof(requester: ErasureRequester, input: ErasureInput, now: Date): Promise<ErasureRefusal | null> {
	if (input.password && !(await takeSlot(erasePasswordLimit(requester.userId), now))) {
		await recordReauthFailure(requester, input, "too-many-attempts");
		return "too-many-attempts";
	}
	const check = await requester.checkPassword(input.password);
	if (check === "wrong") await recordReauthFailure(requester, input, "password-wrong");
	if (check === "no-credential" && now.getTime() - requester.sessionCreatedAt.getTime() >= FRESH_SESSION_MS) {
		return "stale-session";
	}
	return PASSWORD_REFUSALS[check];
}

async function refusalFor(
	requester: ErasureRequester,
	input: ErasureInput,
	name: string,
	deps: ErasureDeps,
): Promise<ErasureRefusal | null> {
	if (requester.impersonated) return "impersonated";
	if (input.as === "platform-admin") {
		if (!requester.isPlatformAdmin) return "forbidden";
	} else {
		if (!isOrgAdminRole(await memberRole(requester.userId, input.organizationId))) return "forbidden";
		if (!deps.selfService) return "self-service-off";
	}
	if (input.confirmation.trim() !== name.trim()) return "confirmation";
	return input.as === "owner" ? ownerProof(requester, input, deps.now?.() ?? new Date()) : null;
}

export async function eraseOrganizationAs(
	requester: ErasureRequester,
	input: ErasureInput,
	deps: ErasureDeps,
): Promise<ErasureOutcome> {
	const [org] = await db
		.select({ name: organization.name })
		.from(organization)
		.where(eq(organization.id, input.organizationId));
	if (!org) return { ok: false, refusal: input.as === "owner" ? "forbidden" : "not-found" };
	const refusal = await refusalFor(requester, input, org.name, deps);
	if (refusal) return { ok: false, refusal };
	try {
		const summary = await eraseOrganization(
			input.organizationId,
			{
				userId: requester.userId,
				email: requester.email,
				as: input.as,
				ipAddress: requester.ipAddress,
				userAgent: requester.userAgent,
			},
			deps,
		);
		return { ok: true, summary };
	} catch (error) {
		if (error instanceof ErasureBlockedError) return { ok: false, refusal: error.reason };
		if (error instanceof OrganizationNotFoundError) return { ok: false, refusal: "not-found" };
		throw error;
	}
}
