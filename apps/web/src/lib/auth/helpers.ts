import { getRequest, getRequestHeaders } from "@tanstack/react-start/server";
import { isClientRole } from "@workspace/config/roles";
import { getDeployment } from "@workspace/deployment";
import { tl } from "@workspace/i18n";
import { db } from "@workspace/lib/db/db";
import { brands, member, organization, user } from "@workspace/lib/db/schema";
import { brandAccess } from "@workspace/lib/portfolio/access";
import { type AdminSecurityState, adminSecurityState } from "@workspace/lib/security/admin-mfa";
import { and, eq } from "drizzle-orm";
import { assertBrandAdmin } from "./brand-admin";
import { auth } from "./server";
import { AuthenticationRequiredError } from "./session-errors";

type SessionLike = { user: { id: string; [key: string]: unknown }; session?: unknown };

/**
 * Reads may use the session cookie's cache (a minute); a write reads the
 * session itself, so a banned user or a revoked session can change nothing
 * from the moment it happens.
 */
export async function getAuthSession() {
	const headers = getRequestHeaders();
	return auth.api.getSession({ headers, ...(isReadRequest() ? {} : { query: { disableCookieCache: true } }) });
}

export async function requireAuthSession() {
	const session = await getAuthSession();
	if (!session) throw new AuthenticationRequiredError();
	return session;
}

/** The role alone; anything that acts as an admin goes through requirePlatformAdmin, which also wants a second factor. */
export function isAdmin(session: SessionLike): boolean {
	return session.user.role === "admin";
}

export const ADMIN_REQUIRED = "Unauthorized: Admin access required";
export const ADMIN_SECOND_FACTOR_REQUIRED = "Forbidden: Admin second factor required";

/** Read past the session cookie cache, so a demotion or a ban counts at once. */
export async function getFreshSession() {
	return auth.api.getSession({ headers: getRequestHeaders(), query: { disableCookieCache: true } });
}

export async function adminStateOf(session: SessionLike): Promise<AdminSecurityState> {
	const sessionRow = session.session as { id?: string } | undefined;
	return adminSecurityState({
		userId: session.user.id,
		role: session.user.role as string | undefined,
		twoFactorEnabled: session.user.twoFactorEnabled as boolean | undefined,
		sessionId: sessionRow?.id,
	});
}

/**
 * An admin role and a session that passed the second factor: what lets a
 * session act as an instance admin. Give it a session read past the cookie cache.
 */
export async function isConfirmedPlatformAdmin(session: SessionLike | null | undefined): Promise<boolean> {
	return Boolean(session && isAdmin(session) && (await adminStateOf(session)) === "ok");
}

/**
 * Every instance-admin server function starts here: a current admin role, not
 * one cached in the cookie, and a session that passed a second factor.
 */
export async function requirePlatformAdmin() {
	const session = await getFreshSession();
	if (!session) throw new AuthenticationRequiredError();
	if (!isAdmin(session)) throw new Error(ADMIN_REQUIRED);
	if ((await adminStateOf(session)) !== "ok") throw new Error(ADMIN_SECOND_FACTOR_REQUIRED);
	return session;
}

/** Free resources are paid for by the platform, so they go only to an address its owner has proven. */
export async function requireVerifiedEmail(userId: string): Promise<void> {
	const [row] = await db.select({ verified: user.emailVerified }).from(user).where(eq(user.id, userId)).limit(1);
	if (row?.verified !== true) {
		throw new Error(tl("Vérifiez d’abord votre adresse e-mail.", "Verify your email address first."));
	}
}

export function hasReportAccess(session: SessionLike): boolean {
	if (!getDeployment().features.reportGeneration) return false;
	return session.user.hasReportGeneratorAccess === true;
}

export function canEditPlatformPicks(): boolean {
	return getDeployment().features.platformPicksEditable;
}

export function requirePlatformPicksEditable(): void {
	if (!canEditPlatformPicks()) {
		throw new Error("Platform picks are set by whoever runs this deployment.");
	}
}

async function orgRole(userId: string, orgId: string): Promise<string | null> {
	const [row] = await db
		.select({ role: member.role })
		.from(member)
		.where(and(eq(member.userId, userId), eq(member.organizationId, orgId)))
		.limit(1);
	return row?.role ?? null;
}

export class ClientAccessError extends Error {}

const noOrganizationAccess = () =>
	tl("Vous n’avez pas accès à cette organisation.", "You don’t have access to this organization.");
const noBrandAccess = () => tl("Vous n’avez pas accès à cette marque.", "You don’t have access to this brand.");
const clientBrandsOnly = () =>
	tl(
		"Votre accès client se limite aux marques que votre agence vous a ouvertes.",
		"Your client access covers only the brands your agency shared with you.",
	);
const clientReadOnly = () =>
	tl(
		"Votre accès est en lecture seule : demandez à votre agence de faire cette modification.",
		"Your access is read-only: ask your agency to make this change.",
	);

/** Organization-wide pages and actions are for the agency's own team; a client reaches only its brands. */
export async function requireOrgAccess(userId: string, orgId: string): Promise<void> {
	const role = await orgRole(userId, orgId);
	if (role === null) throw new Error(noOrganizationAccess());
	if (isClientRole(role)) throw new ClientAccessError(clientBrandsOnly());
}

/**
 * A request that is not a GET can't be a read, whatever the function says: a
 * second line behind the explicit `write` flag, never the only one.
 */
function isReadRequest(): boolean {
	try {
		return getRequest().method === "GET";
	} catch {
		return false;
	}
}

export interface BrandAccessOptions {
	/** The caller changes the brand's data or settings, or spends its quota: refused to read-only roles. */
	write?: boolean;
}

/** Access to a brand is membership of the organization that owns it; a client also needs the brand in its scope. */
export async function requireBrandAccess(
	userId: string,
	brandId: string,
	options: BrandAccessOptions = {},
): Promise<void> {
	const access = await brandAccess(userId, brandId);
	if (!access) throw new Error(noBrandAccess());
	if (access.readOnly && (options.write === true || !isReadRequest())) {
		throw new ClientAccessError(clientReadOnly());
	}
}

export async function requireBrandSession(brandId: string, options: BrandAccessOptions = {}) {
	const session = await requireAuthSession();
	await requireBrandAccess(session.user.id, brandId, options);
	return session;
}

/** Every server function that changes a brand calls this (or requireBrandAdmin) rather than requireBrandSession. */
export async function requireBrandWrite(brandId: string) {
	return requireBrandSession(brandId, { write: true });
}

/** A missing brand and one in someone else's org are deliberately the same error. */
export async function requireBrandOrganization(
	userId: string,
	brandId: string,
	options: BrandAccessOptions = {},
): Promise<UserOrganization> {
	await requireBrandAccess(userId, brandId, options);
	const [row] = await db
		.select({ id: organization.id, slug: organization.slug, name: organization.name, role: member.role })
		.from(brands)
		.innerJoin(member, and(eq(member.organizationId, brands.organizationId), eq(member.userId, userId)))
		.innerJoin(organization, eq(organization.id, brands.organizationId))
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!row) throw new Error(noBrandAccess());
	return row;
}

export interface UserOrganization {
	id: string;
	slug: string;
	name: string;
	role: string;
}

export async function listUserOrganizations(userId: string): Promise<UserOrganization[]> {
	return db
		.select({ id: organization.id, slug: organization.slug, name: organization.name, role: member.role })
		.from(member)
		.innerJoin(organization, eq(member.organizationId, organization.id))
		.where(eq(member.userId, userId))
		.orderBy(member.createdAt, organization.id);
}

/**
 * By id, not by URL segment: resolving a segment is the layout's job, and doing
 * it here too would put the slug-or-id precedence rule in a second place.
 */
export async function requireOrganization(userId: string, organizationId: string): Promise<UserOrganization> {
	const [row] = await db
		.select({ id: organization.id, slug: organization.slug, name: organization.name, role: member.role })
		.from(organization)
		.innerJoin(member, and(eq(member.organizationId, organization.id), eq(member.userId, userId)))
		.where(eq(organization.id, organizationId))
		.limit(1);
	if (!row) throw new Error(noOrganizationAccess());
	if (isClientRole(row.role)) throw new ClientAccessError(clientBrandsOnly());
	return row;
}

/** A brand member who is also an admin of its organization; a client never is. */
export async function requireBrandAdmin(brandId: string) {
	const session = await requireBrandWrite(brandId);
	await assertBrandAdmin(session.user.id, brandId);
	return session;
}
