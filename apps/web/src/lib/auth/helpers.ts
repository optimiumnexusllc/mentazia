import { getRequest, getRequestHeaders } from "@tanstack/react-start/server";
import { isClientRole } from "@workspace/config/roles";
import { getDeployment } from "@workspace/deployment";
import { db } from "@workspace/lib/db/db";
import { brands, member, organization } from "@workspace/lib/db/schema";
import { brandAccess } from "@workspace/lib/portfolio/access";
import { and, eq } from "drizzle-orm";
import { assertBrandAdmin } from "./brand-admin";
import { auth } from "./server";
import { AuthenticationRequiredError } from "./session-errors";

type SessionLike = { user: { id: string; [key: string]: unknown }; session?: unknown };

export async function getAuthSession() {
	const headers = getRequestHeaders();
	return auth.api.getSession({ headers });
}

export async function requireAuthSession() {
	const session = await getAuthSession();
	if (!session) throw new AuthenticationRequiredError();
	return session;
}

export function isAdmin(session: SessionLike): boolean {
	return session.user.role === "admin";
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

/** Organization-wide pages and actions are for the agency's own team; a client reaches only its brands. */
export async function requireOrgAccess(userId: string, orgId: string): Promise<void> {
	const role = await orgRole(userId, orgId);
	if (role === null) throw new Error("Forbidden: No access to this organization");
	if (isClientRole(role)) throw new ClientAccessError("Forbidden: Client access is limited to its brands");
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
	if (!access) throw new Error("Forbidden: No access to this brand");
	if (access.readOnly && (options.write === true || !isReadRequest())) {
		throw new ClientAccessError("Forbidden: Client access is read-only");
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
	if (!row) throw new Error("Forbidden: No access to this brand");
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
	if (!row) throw new Error("Forbidden: No access to this organization");
	if (isClientRole(row.role)) throw new ClientAccessError("Forbidden: Client access is limited to its brands");
	return row;
}

/** A brand member who is also an admin of its organization; a client never is. */
export async function requireBrandAdmin(brandId: string) {
	const session = await requireBrandWrite(brandId);
	await assertBrandAdmin(session.user.id, brandId);
	return session;
}
