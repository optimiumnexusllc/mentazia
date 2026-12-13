/** The monthly one-page PDF "What AI brings in", in the client report's branding. */

import type { Locale } from "@workspace/i18n";
import { reportBranding } from "../client-report/branding";
import { brandComparison, fileSlug, loadReportBrand } from "../client-report/build";
import { createReportContext, footers, formatDate, heading, pageHeader } from "../client-report/render";
import { drawRevenueSection } from "./report-section";
import { type RevenueView, revenueView } from "./view";

type T = (fr: string, en: string) => string;

const MONTH_LENGTH = 7;
const DAY_MS = 86_400_000;

/** The calendar month before `now`, as "YYYY-MM", with its bounds and the start of the month before it. */
export function previousMonth(now: Date): { month: string; from: Date; to: Date; days: number; previousFrom: Date } {
	const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
	const from = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() - 1, 1));
	const previousFrom = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() - 2, 1));
	const days = Math.round((to.getTime() - from.getTime()) / DAY_MS);
	return { month: from.toISOString().slice(0, MONTH_LENGTH), from, to, days, previousFrom };
}

export interface RevenueReportOptions {
	locale: Locale;
	/** The month to report: by default the last full month before `now`. */
	now?: Date;
	generatedAt?: Date;
}

export async function buildRevenueReport(
	brandId: string,
	options: RevenueReportOptions,
): Promise<{ bytes: Uint8Array; filename: string; view: RevenueView; month: string }> {
	const generatedAt = options.generatedAt ?? new Date();
	const period = previousMonth(options.now ?? generatedAt);
	const brand = await loadReportBrand(brandId);
	const [view, branding, { comparison }] = await Promise.all([
		revenueView(brandId, { days: period.days, now: period.to, previousFrom: period.previousFrom }),
		reportBranding(brand.organizationId),
		brandComparison(brand, period.days, period.to),
	]);
	const t: T = (fr, en) => (options.locale === "fr" ? fr : en);
	const ctx = await createReportContext({
		locale: options.locale,
		brand: { name: brand.name, website: brand.website },
		period: { from: period.from, to: period.to, days: period.days },
		comparison,
		audit: null,
		geo: null,
		branding,
		generatedAt,
		title: t("Ce que l’IA rapporte", "What AI brings in"),
	});
	pageHeader(ctx);
	heading(
		ctx,
		t(`Ce que l’IA rapporte · ${brand.name}`, `What AI Brings In · ${brand.name}`),
		t(
			`Du ${formatDate(options.locale, period.from)} au ${formatDate(options.locale, new Date(period.to.getTime() - 1))}, comparé au mois précédent.`,
			`From ${formatDate(options.locale, period.from)} to ${formatDate(options.locale, new Date(period.to.getTime() - 1))}, against the month before.`,
		),
	);
	drawRevenueSection(ctx, view, { title: false });
	footers(ctx);
	const word = options.locale === "fr" ? "revenus-ia" : "ai-revenue";
	return {
		bytes: await ctx.doc.save(),
		filename: `${fileSlug(brand.name)}-${word}-${period.month}.pdf`,
		view,
		month: period.month,
	};
}
