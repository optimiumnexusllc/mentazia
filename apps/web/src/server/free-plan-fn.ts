/** Taking the free plan from the plan picker, without a card. */
import { createServerFn } from "@tanstack/react-start";
import { isOrgAdminRole } from "@workspace/config/roles";
import { getDeployment } from "@workspace/deployment";
import { tl } from "@workspace/i18n";
import { activateFreePlan } from "@workspace/lib/agency";
import { z } from "zod";
import { requireAuthSession, requireOrganization, requireVerifiedEmail } from "@/lib/auth/helpers";

export const activateFreePlanFn = createServerFn({ method: "POST" })
	.validator(z.object({ organizationId: z.string().min(1) }))
	.handler(async ({ data }): Promise<{ ok: true }> => {
		if (!getDeployment().features.billing) throw new Error("Billing is not enabled on this deployment");
		const session = await requireAuthSession();
		const org = await requireOrganization(session.user.id, data.organizationId);
		if (!isOrgAdminRole(org.role)) {
			throw new Error(tl("Seul un administrateur peut choisir une offre.", "Only an admin can choose a plan."));
		}
		await requireVerifiedEmail(session.user.id);
		const result = await activateFreePlan(org.id, session.user.id);
		if (result.ok) return { ok: true };
		throw new Error(
			result.reason === "already-used"
				? tl(
						"L’offre gratuite est limitée à une organisation par personne. Choisissez une offre payante pour celle-ci.",
						"The free plan is limited to one organization per person. Choose a paid plan for this one.",
					)
				: tl("Cette organisation a déjà une offre.", "This organization already has a plan."),
		);
	});
