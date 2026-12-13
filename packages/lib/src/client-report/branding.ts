/**
 * What a client report, a shared dashboard or a report e-mail shows as its
 * author: the agency's identity when the plan includes white-label, Mentazia's
 * otherwise.
 */

import { AGENCY_TOOLS_PLANS } from "@workspace/config/plans";
import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { type OrganizationBranding, organizationBranding } from "../db/schema";
import { getOrgEntitlements } from "../entitlements";
import type { ClientReportBranding } from "./render";

export const MAX_LOGO_BYTES = 300 * 1024;
export const DEFAULT_BRAND_COLOR = "#4338ca";

/** Outside cloud every deployment has it. */
export async function whiteLabelAllowed(organizationId: string): Promise<boolean> {
	const entitlements = await getOrgEntitlements(organizationId);
	return entitlements.unlimited || AGENCY_TOOLS_PLANS.has(entitlements.planKey ?? "");
}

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

export async function readBrandingRow(organizationId: string): Promise<OrganizationBranding | undefined> {
	const [row] = await db
		.select()
		.from(organizationBranding)
		.where(eq(organizationBranding.organizationId, organizationId))
		.limit(1);
	return row;
}

export async function reportBranding(organizationId: string): Promise<ClientReportBranding> {
	const [row, allowed] = await Promise.all([readBrandingRow(organizationId), whiteLabelAllowed(organizationId)]);
	if (!row || !allowed || !row.agencyName) {
		return { agencyName: "", color: row && allowed ? row.color : DEFAULT_BRAND_COLOR, poweredBy: true };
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
