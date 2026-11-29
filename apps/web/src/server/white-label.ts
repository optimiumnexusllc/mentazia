/**
 * An agency's identity for client reports. Reading is open to members, since
 * every member downloads reports; writing needs an org admin, and printing the
 * agency's identity in place of Mentazia's needs a plan that includes it.
 */

import { isOrgAdminRole } from "@workspace/config/roles";
import { tl } from "@workspace/i18n";
import type { ClientReportBranding } from "@workspace/lib/client-report";
import { db } from "@workspace/lib/db/db";
import { type OrganizationBranding, organizationBranding } from "@workspace/lib/db/schema";
import { getOrgEntitlements } from "@workspace/lib/entitlements";
import { eq } from "drizzle-orm";
import { z } from "zod";

/** Plans that include the white-label report. Outside cloud every deployment has it. */
const WHITE_LABEL_PLANS = new Set(["pro", "business", "custom"]);

export async function whiteLabelAllowed(organizationId: string): Promise<boolean> {
	const entitlements = await getOrgEntitlements(organizationId);
	return entitlements.unlimited || WHITE_LABEL_PLANS.has(entitlements.planKey ?? "");
}

export const MAX_LOGO_BYTES = 300 * 1024;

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
	color: "#4338ca",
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

/** The logo's bytes and format, checked by magic number rather than trusting the data URL's label. */
export function decodeLogo(dataUrl: string | null): { bytes: Uint8Array; type: "png" | "jpg" } | null {
	if (!dataUrl) return null;
	const match = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
	if (!match) return null;
	const bytes = new Uint8Array(Buffer.from(match[2], "base64"));
	if (bytes.length === 0 || bytes.length > MAX_LOGO_BYTES) return null;
	const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
	const isJpg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
	if (isPng) return { bytes, type: "png" };
	if (isJpg) return { bytes, type: "jpg" };
	return null;
}

async function readRow(organizationId: string): Promise<OrganizationBranding | undefined> {
	const [row] = await db
		.select()
		.from(organizationBranding)
		.where(eq(organizationBranding.organizationId, organizationId))
		.limit(1);
	return row;
}

export async function readBranding(organizationId: string, role: string): Promise<BrandingSettings> {
	const [row, allowed] = await Promise.all([readRow(organizationId), whiteLabelAllowed(organizationId)]);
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
				"La marque blanche est incluse dans les offres Pro et Business.",
				"White-label is included in the Pro and Business plans.",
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

/** What the report prints: the agency's identity when the plan includes it, Mentazia's otherwise. */
export async function reportBranding(organizationId: string): Promise<ClientReportBranding> {
	const [row, allowed] = await Promise.all([readRow(organizationId), whiteLabelAllowed(organizationId)]);
	if (!row || !allowed || !row.agencyName) {
		return { agencyName: "", color: row && allowed ? row.color : DEFAULTS.color, poweredBy: true };
	}
	return {
		agencyName: row.agencyName,
		logo: decodeLogo(row.logoDataUrl),
		color: row.color,
		website: row.website,
		contactEmail: row.contactEmail,
		footerNote: row.footerNote,
		poweredBy: !row.hidePoweredBy,
	};
}
