/**
 * Assembles a brand's client report PDF: period figures, the site audit and the
 * agency's branding. Shared by the download button and the worker that e-mails
 * scheduled reports.
 */

import { getEnv } from "@workspace/config/env";
import type { Locale } from "@workspace/i18n";
import { runWithLocale } from "@workspace/i18n/server";
import { eq } from "drizzle-orm";
import {
	comparePeriods,
	geoGrade,
	geoScore,
	loadPeriodStats,
	type PeriodComparison,
	periodWindows,
	summarizePeriod,
} from "../brand-summary";
import { db } from "../db/db";
import { brands } from "../db/schema";
import { revenueSectionFor } from "../revenue/report-section";
import { auditSite, type SiteAuditResult } from "../site-audit";
import { checkCopy } from "../site-audit/check-copy";
import { reportBranding } from "./branding";
import { type ClientReportInput, renderClientReport } from "./render";

export const REPORT_PERIODS = [7, 30, 90] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export function isReportPeriod(value: number): value is ReportPeriod {
	return (REPORT_PERIODS as readonly number[]).includes(value);
}

export interface ReportBrand {
	id: string;
	name: string;
	website: string;
	organizationId: string;
}

export async function loadReportBrand(brandId: string): Promise<ReportBrand> {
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

export type AuditLoader = (brand: ReportBrand) => Promise<SiteAuditResult>;

const auditWebsite: AuditLoader = (brand) =>
	auditSite(brand.website, { pageSpeedKey: getEnv("PAGESPEED_API_KEY", "") || undefined });

/** The audit is a bonus: a site that is down or unreachable still gets the rest of its report. */
export async function auditOrNull(
	brand: ReportBrand,
	load: AuditLoader = auditWebsite,
): Promise<SiteAuditResult | null> {
	try {
		return await load(brand);
	} catch {
		return null;
	}
}

export function geoFor(comparison: PeriodComparison, audit: SiteAuditResult | null) {
	const score = geoScore({ auditScore: audit?.score ?? null, visibility: comparison.current.visibility });
	return score === null ? null : { score, grade: geoGrade(score) };
}

export function fileSlug(name: string): string {
	return (
		name
			.normalize("NFD")
			.replace(/[̀-ͯ]/g, "")
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-|-$/g, "") || "marque"
	);
}

export interface BuildClientReportOptions {
	days: ReportPeriod;
	locale: Locale;
	now?: Date;
	audit?: AuditLoader;
}

export async function buildClientReport(
	brandId: string,
	options: BuildClientReportOptions,
): Promise<{ bytes: Uint8Array; filename: string }> {
	const now = options.now ?? new Date();
	const brand = await loadReportBrand(brandId);
	const [{ comparison, windows }, audit, branding, revenue] = await Promise.all([
		brandComparison(brand, options.days, now),
		auditOrNull(brand, options.audit),
		reportBranding(brand.organizationId),
		// Like the audit, revenue is a bonus: a failure there must not cost the customer the rest of the report.
		revenueSectionFor(brand.id, options.days, now).catch(() => null),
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
		extraSections: revenue ? [revenue] : [],
	};
	const bytes = await renderClientReport(input);
	const date = now.toISOString().slice(0, 10);
	const word = options.locale === "fr" ? "rapport-ia" : "ai-report";
	return { bytes, filename: `${fileSlug(brand.name)}-${word}-${date}.pdf` };
}
