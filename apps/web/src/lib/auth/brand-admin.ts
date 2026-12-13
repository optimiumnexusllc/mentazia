/** Settings that reach outside Mentazia (sites, Google, public links, e-mails to clients) are for org admins. */

import { isOrgAdminRole } from "@workspace/config/roles";
import { tl } from "@workspace/i18n";
import { db } from "@workspace/lib/db/db";
import { brands, member } from "@workspace/lib/db/schema";
import { and, eq } from "drizzle-orm";

export class BrandAdminRequiredError extends Error {}

/** The member's role in the organization that owns the brand, or null for an outsider. */
export async function brandRole(userId: string, brandId: string): Promise<string | null> {
	const [row] = await db
		.select({ role: member.role })
		.from(brands)
		.innerJoin(member, and(eq(member.organizationId, brands.organizationId), eq(member.userId, userId)))
		.where(eq(brands.id, brandId))
		.limit(1);
	return row?.role ?? null;
}

export async function canManageBrand(userId: string, brandId: string): Promise<boolean> {
	return isOrgAdminRole(await brandRole(userId, brandId));
}

export async function assertBrandAdmin(userId: string, brandId: string): Promise<void> {
	if (!(await canManageBrand(userId, brandId))) {
		throw new BrandAdminRequiredError(
			tl(
				"Seuls les administrateurs de l’organisation peuvent modifier ce réglage.",
				"Only organization admins can change this setting.",
			),
		);
	}
}
