/** Assembles a brand's client report: period figures, the site audit and the agency's branding. */

import type { Locale } from "@workspace/i18n";
import { runWithLocale } from "@workspace/i18n/server";
import {
	comparePeriods,
	geoGrade,
	geoScore,
	loadPeriodStats,
	type PeriodComparison,
	periodWindows,
	summarizePeriod,
} from "@workspace/lib/brand-summary";
import { type ClientReportInput, renderClientReport } from "@workspace/lib/client-report";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import type { SiteAuditResult } from "@workspace/lib/site-audit";
import { eq } from "drizzle-orm";
import { checkCopy } from "@/components/site-audit/check-copy";
import { auditBrandSite } from "@/server/site-audit";
import { reportBranding } from "@/server/white-label";

export const REPORT_PERIODS = [7, 30, 90] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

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

async function loadBrand(brandId: string) {
	const [brand] = await db
		.select({ id: brands.id, name: brands.name, website: brands.website, organizationId: brands.organizationId })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!brand) throw new Error("Brand not found");
	return brand;
}

export async function brandComparison(brand: { id: string; name: string }, days: number, now = new Date()) {
	const windows = periodWindows(now, days);
	const [current, previous] = await Promise.all([
		loadPeriodStats(brand.id, windows.current.from, windows.current.to),
		loadPeriodStats(brand.id, windows.previous.from, windows.previous.to),
	]);
	return {
		windows,
		comparison: comparePeriods(summarizePeriod(current, brand.name), summarizePeriod(previous, brand.name)),
	};
}

/** The audit is a bonus: a site that is down or unreachable still gets the rest of its report. */
async function auditOrNull(brandId: string): Promise<SiteAuditResult | null> {
	try {
		return await auditBrandSite(brandId, false);
	} catch {
		return null;
	}
}

function geoFor(comparison: PeriodComparison, audit: SiteAuditResult | null) {
	const score = geoScore({ auditScore: audit?.score ?? null, visibility: comparison.current.visibility });
	return score === null ? null : { score, grade: geoGrade(score) };
}

export async function reportPreview(brandId: string, days: ReportPeriod): Promise<ReportPreview> {
	const brand = await loadBrand(brandId);
	const [{ comparison }, audit] = await Promise.all([brandComparison(brand, days), auditOrNull(brandId)]);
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
	const now = options.now ?? new Date();
	const brand = await loadBrand(brandId);
	const [{ comparison, windows }, audit, branding] = await Promise.all([
		brandComparison(brand, options.days, now),
		auditOrNull(brandId),
		reportBranding(brand.organizationId),
	]);

	// Audit text comes from the app's own copy, in the report's language rather than the viewer's.
	const auditRows = runWithLocale(options.locale, () =>
		(audit?.checks ?? []).map((check) => {
			const copy = checkCopy(check);
			return { title: copy.title, status: check.status, finding: copy.finding, fix: copy.fix, weight: check.weight };
		}),
	);

	const input: ClientReportInput = {
		locale: options.locale,
		brand: { name: brand.name, website: brand.website },
		period: { from: windows.current.from, to: windows.current.to, days: options.days },
		comparison,
		audit: audit ? { score: audit.score, grade: audit.grade, url: audit.finalUrl ?? audit.url, rows: auditRows } : null,
		geo: geoFor(comparison, audit),
		branding,
		generatedAt: now,
	};
	const bytes = await renderClientReport(input);
	const slug =
		brand.name
			.normalize("NFD")
			.replace(/[̀-ͯ]/g, "")
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-|-$/g, "") || "marque";
	const date = now.toISOString().slice(0, 10);
	const word = options.locale === "fr" ? "rapport-ia" : "ai-report";
	return { bytes, filename: `${slug}-${word}-${date}.pdf` };
}
