import { isClientRole } from "@workspace/config/roles";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import { db } from "../db/db";
import { member, organization } from "../db/schema";
import { memberBrandScopes } from "../db/schema-portfolio";

/**
 * What a client may still do through the organization plugin: its own
 * invitations, its own organizations list, and leaving. Everything else would
 * show the agency's team (names, e-mails, roles, pending invitations).
 */
const OPEN_TO_CLIENTS = new Set([
	"/organization/list",
	"/organization/create",
	"/organization/check-slug",
	"/organization/accept-invitation",
	"/organization/reject-invitation",
	"/organization/get-invitation",
	"/organization/list-user-invitations",
	"/organization/leave",
]);

const ORGANIZATION_PATHS = "/organization/";

type Fields = Record<string, unknown> | undefined;

function field(source: Fields, key: string): string | null {
	const value = source?.[key];
	return typeof value === "string" && value.length > 0 ? value : null;
}

async function organizationIdBySlug(slug: string): Promise<string | null> {
	const [row] = await db.select({ id: organization.id }).from(organization).where(eq(organization.slug, slug)).limit(1);
	return row?.id ?? null;
}

/** The organization the endpoint will act on, as the plugin picks it: given id, then slug, then the active one. */
async function targetOrganization(query: Fields, body: Fields, activeOrganizationId: string | null | undefined) {
	const id = field(query, "organizationId") ?? field(body, "organizationId");
	if (id) return id;
	const slug = field(query, "organizationSlug") ?? field(body, "organizationSlug");
	if (slug) return organizationIdBySlug(slug);
	return activeOrganizationId ?? null;
}

async function isClientOf(userId: string, organizationId: string): Promise<boolean> {
	const [row] = await db
		.select({ role: member.role })
		.from(member)
		.where(and(eq(member.userId, userId), eq(member.organizationId, organizationId)))
		.limit(1);
	return isClientRole(row?.role);
}

/**
 * A member who stops being a client loses its brand list, so becoming a client
 * again starts from no brand rather than from the old ones.
 */
async function dropScopesUnlessClient(memberId: string): Promise<void> {
	const [row] = await db.select({ role: member.role }).from(member).where(eq(member.id, memberId)).limit(1);
	if (!row || isClientRole(row.role)) return;
	await db.delete(memberBrandScopes).where(eq(memberBrandScopes.memberId, memberId));
}

/** The "client" role is a real member for better-auth; this keeps it out of the agency's team endpoints. */
export function clientRoleGuard() {
	return {
		id: "client-role-guard",
		version: "1.0",
		hooks: {
			before: [
				{
					matcher: (ctx: { path?: string }) =>
						Boolean(ctx.path?.startsWith(ORGANIZATION_PATHS)) && !OPEN_TO_CLIENTS.has(ctx.path ?? ""),
					handler: createAuthMiddleware(async (ctx) => {
						const session = await getSessionFromCtx(ctx);
						if (!session) return;
						const active = (session.session as { activeOrganizationId?: string | null }).activeOrganizationId;
						const target = await targetOrganization(ctx.query as Fields, ctx.body as Fields, active);
						if (target && (await isClientOf(session.user.id, target))) {
							throw new APIError("FORBIDDEN", { message: "Client access is limited to its brands" });
						}
					}),
				},
			],
			after: [
				{
					matcher: (ctx: { path?: string }) => ctx.path === "/organization/update-member-role",
					handler: createAuthMiddleware(async (ctx) => {
						const memberId = field(ctx.body as Fields, "memberId");
						if (memberId) await dropScopesUnlessClient(memberId);
					}),
				},
			],
		},
	} satisfies BetterAuthPlugin;
}
