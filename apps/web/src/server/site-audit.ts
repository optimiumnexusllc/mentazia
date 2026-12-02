import { getEnv } from "@workspace/config/env";
import { getLocale, tl } from "@workspace/i18n";
import { db } from "@workspace/lib/db/db";
import { auditLeads, brands } from "@workspace/lib/db/schema";
import { type AuditOptions, auditSite, type SiteAuditResult, UnsafeUrlError } from "@workspace/lib/site-audit";
import { desc, eq } from "drizzle-orm";

const BRAND_CACHE_MS = 10 * 60_000;
const brandCache = new Map<string, { at: number; result: SiteAuditResult }>();

/** Audits a brand's own website; a fresh result is reused for ten minutes unless asked to rerun. */
export async function auditBrandSite(brandId: string, force: boolean): Promise<SiteAuditResult> {
	const cached = brandCache.get(brandId);
	if (!force && cached && Date.now() - cached.at < BRAND_CACHE_MS) return cached.result;
	const [brand] = await db.select({ website: brands.website }).from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!brand) throw new Error(tl("Marque introuvable", "Brand not found"));
	// Brand audits include speed when a PageSpeed key is configured (Google refuses nearly all keyless calls).
	const result = await runAudit(brand.website, { pageSpeedKey: getEnv("PAGESPEED_API_KEY", "") || undefined });
	brandCache.set(brandId, { at: Date.now(), result });
	return result;
}

async function runAudit(url: string, options: AuditOptions = {}): Promise<SiteAuditResult> {
	try {
		return await auditSite(url, options);
	} catch (error) {
		if (error instanceof UnsafeUrlError) {
			throw new Error(
				tl(
					"Cette adresse ne peut pas être auditée. Saisissez le domaine public d’un site, par exemple exemple.com.",
					"This address can’t be audited. Enter a public website domain, for example example.com.",
				),
			);
		}
		throw error;
	}
}

// Anonymous audits cost outbound requests, so each visitor gets a handful per hour.
const PUBLIC_LIMIT = 5;
const PUBLIC_WINDOW_MS = 60 * 60_000;
const publicHits = new Map<string, number[]>();

export function takePublicAuditSlot(key: string, now = Date.now()): boolean {
	const recent = (publicHits.get(key) ?? []).filter((at) => now - at < PUBLIC_WINDOW_MS);
	if (recent.length >= PUBLIC_LIMIT) {
		publicHits.set(key, recent);
		return false;
	}
	recent.push(now);
	publicHits.set(key, recent);
	if (publicHits.size > 10_000) {
		for (const [entry, hits] of publicHits)
			if (hits.every((at) => now - at >= PUBLIC_WINDOW_MS)) publicHits.delete(entry);
	}
	return true;
}

export async function runPublicAudit(input: {
	url: string;
	email: string;
	clientKey: string;
}): Promise<SiteAuditResult> {
	const email = input.email.trim().toLowerCase();
	if (!takePublicAuditSlot(`ip:${input.clientKey}`) || !takePublicAuditSlot(`email:${email}`)) {
		throw new Error(
			tl(
				"Vous avez atteint la limite d’audits gratuits pour cette heure. Réessayez plus tard ou créez un compte.",
				"You’ve reached the free audit limit for this hour. Try again later or create an account.",
			),
		);
	}
	// The free audit skips speed: PageSpeed takes up to a minute, too long for a visitor waiting.
	const result = await runAudit(input.url);
	await db.insert(auditLeads).values({
		email,
		url: result.finalUrl ?? result.url,
		score: result.score,
		grade: result.grade,
		locale: getLocale(),
		result,
	});
	return result;
}

export interface AuditLeadRow {
	id: string;
	kind: string;
	email: string;
	url: string;
	score: number;
	grade: string;
	locale: string;
	createdAt: string;
}

export async function listAuditLeads(limit = 200): Promise<AuditLeadRow[]> {
	const rows = await db
		.select({
			id: auditLeads.id,
			kind: auditLeads.kind,
			email: auditLeads.email,
			url: auditLeads.url,
			score: auditLeads.score,
			grade: auditLeads.grade,
			locale: auditLeads.locale,
			createdAt: auditLeads.createdAt,
		})
		.from(auditLeads)
		.orderBy(desc(auditLeads.createdAt))
		.limit(limit);
	return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}
