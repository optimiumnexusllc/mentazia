/** "Verify your site": the brand's token, the three ways to publish it, and the check. */

import { createServerFn } from "@tanstack/react-start";
import { dnsRecord, metaTag, tokenFilePath, VERIFICATION_FILE_PATH } from "@workspace/lib/search-engines";
import { siteVerification, verifySite } from "@workspace/lib/search-engines/site-ownership";
import { normalizeAuditUrl } from "@workspace/lib/site-audit";
import { z } from "zod";
import { canManageBrand } from "@/lib/auth/brand-admin";
import { requireBrandAdmin, requireBrandSession } from "@/lib/auth/helpers";
import { takeManualSlot } from "@/lib/manual-slot";

const brandInput = z.object({ brandId: z.string().min(1) });
const VERIFY_GAP_MS = 10_000;

export interface SiteVerificationView {
	canManage: boolean;
	domain: string | null;
	verified: boolean;
	method: "file" | "meta" | "dns" | null;
	verifiedAt: string | null;
	checkedAt: string | null;
	/** What to publish; only admins see the token. */
	proof: { fileUrl: string; tokenFileUrl: string; fileContent: string; metaTag: string; dnsRecord: string } | null;
}

export const getSiteVerificationFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<SiteVerificationView> => {
		const session = await requireBrandSession(data.brandId);
		const [state, canManage] = await Promise.all([
			siteVerification(data.brandId),
			canManageBrand(session.user.id, data.brandId),
		]);
		const origin = state.domain ? normalizeAuditUrl(state.website).origin : null;
		return {
			canManage,
			domain: state.domain,
			verified: state.verified,
			method: state.method,
			verifiedAt: state.verifiedAt?.toISOString() ?? null,
			checkedAt: state.checkedAt?.toISOString() ?? null,
			proof:
				canManage && origin
					? {
							fileUrl: `${origin}${VERIFICATION_FILE_PATH}`,
							tokenFileUrl: `${origin}${tokenFilePath(state.token)}`,
							fileContent: state.token,
							metaTag: metaTag(state.token),
							dnsRecord: dnsRecord(state.token),
						}
					: null,
		};
	});

export const verifySiteFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		takeManualSlot(`site-verification:${data.brandId}`, VERIFY_GAP_MS);
		return verifySite(data.brandId);
	});
