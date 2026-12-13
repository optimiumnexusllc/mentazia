/**
 * Who may open which brand. Membership of the owning organization opens every
 * brand, except for the "client" role, which opens only the brands listed for it.
 */

import { CLIENT_ROLE, isClientRole } from "@workspace/config/roles";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db/db";
import { brands, member } from "../db/schema";
import { invitationBrandScopes, memberBrandScopes } from "../db/schema-portfolio";

export interface BrandAccess {
	organizationId: string;
	role: string;
	/** Clients read; nothing else changes data. */
	readOnly: boolean;
}

/** The caller's access to a brand, or null when they have none (an unknown brand reads the same). */
export async function brandAccess(userId: string, brandId: string): Promise<BrandAccess | null> {
	const [row] = await db
		.select({
			organizationId: brands.organizationId,
			role: member.role,
			scoped: sql<boolean>`exists (
				select 1 from ${memberBrandScopes}
				where ${memberBrandScopes.memberId} = ${member.id} and ${memberBrandScopes.brandId} = ${brands.id}
			)`,
		})
		.from(brands)
		.innerJoin(member, and(eq(member.organizationId, brands.organizationId), eq(member.userId, userId)))
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!row) return null;
	const client = isClientRole(row.role);
	if (client && !row.scoped) return null;
	return { organizationId: row.organizationId, role: row.role, readOnly: client };
}

export interface OrganizationAccess {
	memberId: string;
	role: string;
	/** Null opens every brand of the organization. */
	brandIds: string[] | null;
}

export async function organizationAccess(userId: string, organizationId: string): Promise<OrganizationAccess | null> {
	const [row] = await db
		.select({ id: member.id, role: member.role })
		.from(member)
		.where(and(eq(member.userId, userId), eq(member.organizationId, organizationId)))
		.limit(1);
	if (!row) return null;
	if (!isClientRole(row.role)) return { memberId: row.id, role: row.role, brandIds: null };
	const scopes = await db
		.select({ brandId: memberBrandScopes.brandId })
		.from(memberBrandScopes)
		.where(eq(memberBrandScopes.memberId, row.id));
	return { memberId: row.id, role: row.role, brandIds: scopes.map((scope) => scope.brandId) };
}

/** For each organization the user is a client of, the brands they may open; others are absent. */
export async function clientBrandScopes(userId: string, organizationIds: string[]): Promise<Map<string, Set<string>>> {
	if (organizationIds.length === 0) return new Map();
	const rows = await db
		.select({ organizationId: member.organizationId, brandId: memberBrandScopes.brandId })
		.from(member)
		.leftJoin(memberBrandScopes, eq(memberBrandScopes.memberId, member.id))
		.where(
			and(eq(member.userId, userId), eq(member.role, CLIENT_ROLE), inArray(member.organizationId, organizationIds)),
		);
	return rows.reduce((scopes, row) => {
		const set = scopes.get(row.organizationId) ?? new Set<string>();
		if (row.brandId) set.add(row.brandId);
		return scopes.set(row.organizationId, set);
	}, new Map<string, Set<string>>());
}

export class BrandScopeError extends Error {}

/** Only brands of the organization: an id from elsewhere fails the whole change. */
async function checkedBrandIds(organizationId: string, brandIds: readonly string[]): Promise<string[]> {
	const unique = [...new Set(brandIds)];
	if (unique.length === 0) throw new BrandScopeError("empty");
	const owned = await db
		.select({ id: brands.id })
		.from(brands)
		.where(and(eq(brands.organizationId, organizationId), inArray(brands.id, unique)));
	if (owned.length !== unique.length) throw new BrandScopeError("foreign-brand");
	return unique;
}

export async function setMemberBrandScopes(
	organizationId: string,
	memberId: string,
	brandIds: readonly string[],
): Promise<string[]> {
	const ids = await checkedBrandIds(organizationId, brandIds);
	await db.transaction(async (tx) => {
		await tx.delete(memberBrandScopes).where(eq(memberBrandScopes.memberId, memberId));
		await tx.insert(memberBrandScopes).values(ids.map((brandId) => ({ memberId, brandId, organizationId })));
	});
	return ids;
}

export async function setInvitationBrandScopes(
	organizationId: string,
	invitationId: string,
	brandIds: readonly string[],
): Promise<string[]> {
	const ids = await checkedBrandIds(organizationId, brandIds);
	await db.transaction(async (tx) => {
		await tx.delete(invitationBrandScopes).where(eq(invitationBrandScopes.invitationId, invitationId));
		await tx.insert(invitationBrandScopes).values(ids.map((brandId) => ({ invitationId, brandId })));
	});
	return ids;
}

/** Carries an accepted invitation's brands over to the new membership. */
export async function applyInvitationBrandScopes(invitationId: string, organizationId: string, userId: string) {
	const [row] = await db
		.select({ id: member.id, role: member.role })
		.from(member)
		.where(and(eq(member.userId, userId), eq(member.organizationId, organizationId)))
		.limit(1);
	if (!row || !isClientRole(row.role)) return;
	const scopes = await db
		.select({ brandId: invitationBrandScopes.brandId })
		.from(invitationBrandScopes)
		.innerJoin(brands, eq(brands.id, invitationBrandScopes.brandId))
		.where(and(eq(invitationBrandScopes.invitationId, invitationId), eq(brands.organizationId, organizationId)));
	if (scopes.length === 0) return;
	await db
		.insert(memberBrandScopes)
		.values(scopes.map((scope) => ({ memberId: row.id, brandId: scope.brandId, organizationId })))
		.onConflictDoNothing();
}

export async function listBrandScopes(
	organizationId: string,
): Promise<{ members: Map<string, string[]>; invitations: Map<string, string[]> }> {
	const [memberRows, invitationRows] = await Promise.all([
		db
			.select({ memberId: memberBrandScopes.memberId, brandId: memberBrandScopes.brandId })
			.from(memberBrandScopes)
			.where(eq(memberBrandScopes.organizationId, organizationId)),
		db
			.select({ invitationId: invitationBrandScopes.invitationId, brandId: invitationBrandScopes.brandId })
			.from(invitationBrandScopes)
			.innerJoin(brands, eq(brands.id, invitationBrandScopes.brandId))
			.where(eq(brands.organizationId, organizationId)),
	]);
	const group = <T extends { brandId: string }>(rows: T[], key: (row: T) => string) =>
		rows.reduce(
			(map, row) => map.set(key(row), [...(map.get(key(row)) ?? []), row.brandId]),
			new Map<string, string[]>(),
		);
	return {
		members: group(memberRows, (row) => row.memberId),
		invitations: group(invitationRows, (row) => row.invitationId),
	};
}
