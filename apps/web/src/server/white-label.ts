/**
 * An agency's identity for client reports. Reading is open to members, since
 * every member downloads reports; writing needs an org admin, and printing the
 * agency's identity in place of Mentazia's needs a plan that includes it.
 */

import { isOrgAdminRole } from "@workspace/config/roles";
import { tl } from "@workspace/i18n";
import {
	DEFAULT_BRAND_COLOR,
	decodeLogo,
	MAX_LOGO_BYTES,
	readBrandingRow,
	reportBranding,
	whiteLabelAllowed,
} from "@workspace/lib/client-report/branding";
import { db } from "@workspace/lib/db/db";
import { organizationBranding } from "@workspace/lib/db/schema";
import { z } from "zod";

export { decodeLogo, MAX_LOGO_BYTES, reportBranding, whiteLabelAllowed };

export interface BrandingSettings {
	agencyName: string;
	logoDataUrl: string | null;
	color: string;
	website: string;
	contactEmail: string;
	footerNote: string;
	hidePoweredBy: boolean;
	allowed: boolean;
	canEdit: boolean;
}

const DEFAULTS = {
	agencyName: "",
	logoDataUrl: null,
	color: DEFAULT_BRAND_COLOR,
	website: "",
	contactEmail: "",
	footerNote: "",
	hidePoweredBy: false,
};

export const brandingInput = z.object({
	organizationId: z.string().min(1),
	agencyName: z.string().trim().max(80),
	logoDataUrl: z
		.string()
		.max(Math.ceil(MAX_LOGO_BYTES * 1.4) + 64)
		.nullable(),
	color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
	website: z.string().trim().max(120),
	contactEmail: z.union([z.literal(""), z.string().trim().email().max(254)]),
	footerNote: z.string().trim().max(200),
	hidePoweredBy: z.boolean(),
});

export type BrandingInput = z.infer<typeof brandingInput>;

export async function readBranding(organizationId: string, role: string): Promise<BrandingSettings> {
	const [row, allowed] = await Promise.all([readBrandingRow(organizationId), whiteLabelAllowed(organizationId)]);
	return {
		...DEFAULTS,
		...(row && {
			agencyName: row.agencyName,
			logoDataUrl: row.logoDataUrl,
			color: row.color,
			website: row.website,
			contactEmail: row.contactEmail,
			footerNote: row.footerNote,
			hidePoweredBy: row.hidePoweredBy,
		}),
		allowed,
		canEdit: isOrgAdminRole(role),
	};
}

export async function writeBranding(input: BrandingInput, role: string): Promise<void> {
	if (!isOrgAdminRole(role)) {
		throw new Error(
			tl(
				"Seuls les administrateurs peuvent modifier la marque blanche.",
				"Only admins can change white-label settings.",
			),
		);
	}
	if (!(await whiteLabelAllowed(input.organizationId))) {
		throw new Error(
			tl(
				"La marque blanche est incluse dans les offres Pro, Business et Agency.",
				"White-label is included in the Pro, Business and Agency plans.",
			),
		);
	}
	if (input.logoDataUrl && !decodeLogo(input.logoDataUrl)) {
		throw new Error(
			tl(
				"Le logo doit être une image PNG ou JPEG de 300 Ko maximum.",
				"The logo must be a PNG or JPEG of 300 KB at most.",
			),
		);
	}
	const { organizationId, ...values } = input;
	await db
		.insert(organizationBranding)
		.values({ organizationId, ...values })
		.onConflictDoUpdate({ target: organizationBranding.organizationId, set: values });
}
