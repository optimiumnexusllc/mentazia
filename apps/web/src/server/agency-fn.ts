/** Server-function wrappers for white-label settings and client reports. */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAuthSession, requireBrandSession, requireOrganization } from "@/lib/auth/helpers";
import { REPORT_PERIODS, type ReportPreview, reportPreview } from "@/server/client-report";
import { type BrandingSettings, brandingInput, readBranding, writeBranding } from "@/server/white-label";

export const getBrandingFn = createServerFn({ method: "GET" })
	.validator(z.object({ organizationId: z.string().min(1) }))
	.handler(async ({ data }): Promise<BrandingSettings> => {
		const session = await requireAuthSession();
		const org = await requireOrganization(session.user.id, data.organizationId);
		return await readBranding(org.id, org.role);
	});

export const saveBrandingFn = createServerFn({ method: "POST" })
	.validator(brandingInput)
	.handler(async ({ data }): Promise<BrandingSettings> => {
		const session = await requireAuthSession();
		const org = await requireOrganization(session.user.id, data.organizationId);
		await writeBranding(data, org.role);
		return await readBranding(org.id, org.role);
	});

export const getReportPreviewFn = createServerFn({ method: "GET" })
	.validator(
		z.object({
			brandId: z.string().min(1),
			days: z.union([z.literal(REPORT_PERIODS[0]), z.literal(REPORT_PERIODS[1]), z.literal(REPORT_PERIODS[2])]),
		}),
	)
	.handler(async ({ data }): Promise<ReportPreview> => {
		await requireBrandSession(data.brandId);
		return await reportPreview(data.brandId, data.days);
	});
