/** The client report as the app shows it: a preview of the figures, and the PDF with the brand's cached audit. */

import type { Locale } from "@workspace/i18n";
import {
	auditOrNull,
	brandComparison,
	buildClientReport as buildReport,
	geoFor,
	loadReportBrand,
	REPORT_PERIODS,
	type ReportPeriod,
} from "@workspace/lib/client-report/build";
import { auditBrandSite } from "@/server/site-audit";

export { brandComparison, REPORT_PERIODS, type ReportPeriod };

export interface ReportPreview {
	brandName: string;
	days: ReportPeriod;
	visibility: number | null;
	visibilityDelta: number | null;
	runs: number;
	geoScore: number | null;
	geoGrade: string | null;
	auditScore: number | null;
	alerts: number;
}

const cachedAudit = (brand: { id: string }) => auditBrandSite(brand.id, false);

export async function reportPreview(brandId: string, days: ReportPeriod): Promise<ReportPreview> {
	const brand = await loadReportBrand(brandId);
	const [{ comparison }, audit] = await Promise.all([brandComparison(brand, days), auditOrNull(brand, cachedAudit)]);
	const geo = geoFor(comparison, audit);
	return {
		brandName: brand.name,
		days,
		visibility: comparison.current.visibility,
		visibilityDelta: comparison.visibilityDelta,
		runs: comparison.current.runs,
		geoScore: geo?.score ?? null,
		geoGrade: geo?.grade ?? null,
		auditScore: audit?.score ?? null,
		alerts: comparison.alerts.length,
	};
}

export async function buildClientReport(
	brandId: string,
	options: { days: ReportPeriod; locale: Locale; now?: Date },
): Promise<{ bytes: Uint8Array; filename: string }> {
	return await buildReport(brandId, { ...options, audit: cachedAudit });
}
