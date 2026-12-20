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

/**
 * Every organization the request names, or the active one when it names none.
 * The plugin picks one of them in its own order (slug before id today), so the
 * guard checks them all rather than guessing which one it will use.
 */
async function targetOrganizations(query: Fields, body: Fields, activeOrganizationId: string | null | undefined) {
	const ids = [field(query, "organizationId"), field(body, "organizationId")].filter((id): id is string => id !== null);
	const slugs = [field(query, "organizationSlug"), field(body, "organizationSlug")].filter(
		(slug): slug is string => slug !== null,
	);
	if (ids.length === 0 && slugs.length === 0) return activeOrganizationId ? [activeOrganizationId] : [];
	const bySlug = await Promise.all(slugs.map(organizationIdBySlug));
	return [...new Set([...ids, ...bySlug.filter((id): id is string => id !== null)])];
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
						const targets = await targetOrganizations(ctx.query as Fields, ctx.body as Fields, active);
						for (const target of targets) {
							if (await isClientOf(session.user.id, target)) {
								throw new APIError("FORBIDDEN", { message: "Client access is limited to its brands" });
							}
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
