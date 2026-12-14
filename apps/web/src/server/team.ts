import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { isClientRole, isOrgAdminRole } from "@workspace/config/roles";
import { getDeployment } from "@workspace/deployment";
import { db } from "@workspace/lib/db/db";
import { brands, invitation, member, organization, user } from "@workspace/lib/db/schema";
import {
	applyInvitationBrandScopes,
	listBrandScopes,
	setInvitationBrandScopes,
	setMemberBrandScopes,
} from "@workspace/lib/portfolio/access";
import { recordSecurityEvent } from "@workspace/lib/security/audit";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireAuthSession, requireOrganization } from "@/lib/auth/helpers";
import { auth } from "@/lib/auth/server";

function requireTeamInvites(): void {
	if (!getDeployment().features.teamInvites) {
		throw new Error("Team invitations are not available in this deployment");
	}
}

export type TeamData = {
	members: {
		id: string;
		role: string;
		userId: string;
		name: string;
		email: string;
		createdAt: Date;
		/** For the client role: the brands it may open. */
		brandIds?: string[];
	}[];
	invitations: { id: string; email: string; role: string | null; expiresAt: Date; brandIds?: string[] }[];
	currentUserId: string;
	organization: { id: string; name: string };
	brands?: { id: string; name: string }[];
	canManage?: boolean;
};

export const listTeamFn = createServerFn({ method: "GET" })
	.validator(z.object({ organizationId: z.string() }))
	.handler(async ({ data }): Promise<TeamData> => {
		requireTeamInvites();
		const session = await requireAuthSession();
		const org = await requireOrganization(session.user.id, data.organizationId);

		const [members, invitations, scopes, orgBrands] = await Promise.all([
			db
				.select({
					id: member.id,
					role: member.role,
					userId: member.userId,
					name: user.name,
					email: user.email,
					createdAt: member.createdAt,
				})
				.from(member)
				.innerJoin(user, eq(member.userId, user.id))
				.where(eq(member.organizationId, org.id)),

			db
				.select({
					id: invitation.id,
					email: invitation.email,
					role: invitation.role,
					expiresAt: invitation.expiresAt,
				})
				.from(invitation)
				.where(and(eq(invitation.organizationId, org.id), eq(invitation.status, "pending"))),
			listBrandScopes(org.id),
			db.select({ id: brands.id, name: brands.name }).from(brands).where(eq(brands.organizationId, org.id)),
		]);

		return {
			members: members.map((row) =>
				isClientRole(row.role) ? { ...row, brandIds: scopes.members.get(row.id) ?? [] } : row,
			),
			invitations: invitations.map((row) =>
				isClientRole(row.role) ? { ...row, brandIds: scopes.invitations.get(row.id) ?? [] } : row,
			),
			currentUserId: session.user.id,
			organization: { id: org.id, name: org.name },
			brands: orgBrands.sort((a, b) => a.name.localeCompare(b.name)),
			canManage: isOrgAdminRole(org.role),
		};
	});

export const inviteTeamMemberFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			organizationId: z.string(),
			email: z.string().email(),
			role: z.enum(["member", "admin", "client"]),
			/** Required for the client role: the brands it will open. */
			brandIds: z.array(z.string().min(1)).max(100).optional(),
		}),
	)
	.handler(async ({ data }) => {
		requireTeamInvites();
		const session = await requireAuthSession();
		const org = await requireOrganization(session.user.id, data.organizationId);
		const client = isClientRole(data.role);
		if (client && (!data.brandIds || data.brandIds.length === 0)) {
			throw new Error("Choose at least one brand for a client");
		}
		if (!isOrgAdminRole(org.role)) throw new Error("Only organization admins can invite");

		const created = await auth.api.createInvitation({
			body: { email: data.email, role: data.role, organizationId: org.id },
			headers: getRequestHeaders(),
		});
		if (client && data.brandIds) {
			try {
				await setInvitationBrandScopes(org.id, created.id, data.brandIds);
			} catch (error) {
				await auth.api.cancelInvitation({ body: { invitationId: created.id }, headers: getRequestHeaders() });
				throw error;
			}
		}

		return { success: true };
	});

export const cancelInvitationFn = createServerFn({ method: "POST" })
	.validator(z.object({ organizationId: z.string(), invitationId: z.string() }))
	.handler(async ({ data }) => {
		requireTeamInvites();
		const session = await requireAuthSession();
		const org = await requireOrganization(session.user.id, data.organizationId);

		const [row] = await db
			.select({ id: invitation.id })
			.from(invitation)
			.where(and(eq(invitation.id, data.invitationId), eq(invitation.organizationId, org.id)))
			.limit(1);
		if (!row) throw new Error("Not found: no such invitation in this organization");

		await auth.api.cancelInvitation({
			body: { invitationId: data.invitationId },
			headers: getRequestHeaders(),
		});

		return { success: true };
	});

export const removeTeamMemberFn = createServerFn({ method: "POST" })
	.validator(z.object({ organizationId: z.string(), memberId: z.string() }))
	.handler(async ({ data }) => {
		requireTeamInvites();
		const session = await requireAuthSession();
		const org = await requireOrganization(session.user.id, data.organizationId);

		const [row] = await db
			.select({ userId: member.userId })
			.from(member)
			.where(and(eq(member.id, data.memberId), eq(member.organizationId, org.id)))
			.limit(1);
		if (row?.userId === session.user.id) {
			throw new Error("You cannot remove yourself from the team");
		}

		await auth.api.removeMember({
			body: { memberIdOrEmail: data.memberId, organizationId: org.id },
			headers: getRequestHeaders(),
		});

		return { success: true };
	});

export const getInvitationFn = createServerFn({ method: "GET" })
	.validator(z.object({ invitationId: z.string() }))
	.handler(async ({ data }) => {
		requireTeamInvites();
		await requireAuthSession();

		return auth.api.getInvitation({
			query: { id: data.invitationId },
			headers: getRequestHeaders(),
		});
	});

export const acceptInvitationFn = createServerFn({ method: "POST" })
	.validator(z.object({ invitationId: z.string() }))
	.handler(async ({ data }): Promise<{ orgSlug: string }> => {
		requireTeamInvites();

		const session = await requireAuthSession();
		const result = await auth.api.acceptInvitation({
			body: { invitationId: data.invitationId },
			headers: getRequestHeaders(),
		});
		await applyInvitationBrandScopes(data.invitationId, result.invitation.organizationId, session.user.id);

		const [org] = await db
			.select({ slug: organization.slug })
			.from(organization)
			.where(eq(organization.id, result.invitation.organizationId))
			.limit(1);
		if (!org) throw new Error("The organization for this invitation no longer exists");
		return { orgSlug: org.slug };
	});

/** Changes which brands a client member opens; admins only. */
export const updateClientBrandsFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			organizationId: z.string(),
			memberId: z.string(),
			brandIds: z.array(z.string().min(1)).min(1).max(100),
		}),
	)
	.handler(async ({ data }): Promise<{ brandIds: string[] }> => {
		requireTeamInvites();
		const session = await requireAuthSession();
		const org = await requireOrganization(session.user.id, data.organizationId);
		if (!isOrgAdminRole(org.role)) throw new Error("Only organization admins can change a client's brands");
		const [row] = await db
			.select({ id: member.id, role: member.role })
			.from(member)
			.where(and(eq(member.id, data.memberId), eq(member.organizationId, org.id)))
			.limit(1);
		if (!row || !isClientRole(row.role)) throw new Error("Not found: no such client in this organization");
		const brandIds = await setMemberBrandScopes(org.id, row.id, data.brandIds);
		await recordSecurityEvent({
			action: "org.client_brands_changed",
			actorUserId: session.user.id,
			actorEmail: session.user.email,
			organizationId: org.id,
			targetType: "member",
			targetId: row.id,
			details: { brands: brandIds },
		});
		return { brandIds };
	});
