import { getEnv } from "@workspace/config/env";
import { getLocale, tl } from "@workspace/i18n";
import { db } from "@workspace/lib/db/db";
import { auditLeads, brands } from "@workspace/lib/db/schema";
import { type AuditOptions, auditSite, type SiteAuditResult, UnsafeUrlError } from "@workspace/lib/site-audit";
import { desc, eq } from "drizzle-orm";
import { takeManualSlot } from "@/lib/manual-slot";
import { addressGroup } from "./client-address";
import { allHaveRoom, DAY_MS, emailLimitKey, HOUR_MS, type Limit, limitFromEnv, takeSlots } from "./public-limits";
import { VisitorError } from "./visitor-error";

const BRAND_CACHE_MS = 10 * 60_000;
const brandCache = new Map<string, { at: number; result: SiteAuditResult }>();

const BRAND_RERUN_GAP_MS = 60_000;
/** PageSpeed alone can take a minute. */
const BRAND_TIMEOUT_MS = 120_000;

export interface BrandAuditDeps {
	audit?: (url: string, options: AuditOptions) => Promise<SiteAuditResult>;
}

/**
 * Audits a brand's own website; a fresh result is reused for ten minutes unless asked to rerun.
 * A rerun takes a per-brand slot and one of the server's audit places, as the free audit does.
 */
export async function auditBrandSite(
	brandId: string,
	force: boolean,
	deps: BrandAuditDeps = {},
): Promise<SiteAuditResult> {
	const cached = brandCache.get(brandId);
	if (!force && cached && Date.now() - cached.at < BRAND_CACHE_MS) return cached.result;
	const [brand] = await db.select({ website: brands.website }).from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!brand) throw new Error(tl("Marque introuvable", "Brand not found"));
	const audit = deps.audit ?? runAudit;
	const limits = { ...publicAuditLimits(), timeoutMs: BRAND_TIMEOUT_MS };
	const result = await withAuditPlace(limits, async () => {
		takeManualSlot(`site-audit:${brandId}`, BRAND_RERUN_GAP_MS);
		// Brand audits include speed when a PageSpeed key is configured (Google refuses nearly all keyless calls).
		return await audit(brand.website, { pageSpeedKey: getEnv("PAGESPEED_API_KEY", "") || undefined });
	});
	brandCache.set(brandId, { at: Date.now(), result });
	return result;
}

async function runAudit(url: string, options: AuditOptions = {}): Promise<SiteAuditResult> {
	try {
		return await auditSite(url, options);
	} catch (error) {
		if (error instanceof UnsafeUrlError) {
			throw new VisitorError(
				tl(
					"Cette adresse ne peut pas être auditée. Saisissez le domaine public d’un site, par exemple exemple.com.",
					"This address can’t be audited. Enter a public website domain, for example example.com.",
				),
			);
		}
		throw error;
	}
}

/** Anonymous audits cost about twenty outbound requests each, so they are limited per visitor and overall. */
export interface PublicAuditLimits {
	perClientPerHour: number;
	perEmailPerHour: number;
	perHour: number;
	perDay: number;
	/** Audits running at once on this server. */
	concurrent: number;
	timeoutMs: number;
}

const PER_VISITOR_PER_HOUR = 5;
const DEFAULT_PER_HOUR = 60;
const DEFAULT_PER_DAY = 300;
const CONCURRENT = 5;
const TIMEOUT_MS = 45_000;

function publicAuditLimits(): PublicAuditLimits {
	return {
		perClientPerHour: PER_VISITOR_PER_HOUR,
		perEmailPerHour: PER_VISITOR_PER_HOUR,
		perHour: limitFromEnv("PUBLIC_AUDIT_HOURLY_LIMIT", DEFAULT_PER_HOUR),
		perDay: limitFromEnv("PUBLIC_AUDIT_DAILY_LIMIT", DEFAULT_PER_DAY),
		concurrent: CONCURRENT,
		timeoutMs: TIMEOUT_MS,
	};
}

let runningAudits = 0;

const busyNow = () =>
	new VisitorError(
		tl(
			"Beaucoup d’audits sont en cours. Réessayez dans une minute.",
			"Many audits are running right now. Try again in a minute.",
		),
		VisitorError.UNAVAILABLE,
	);

/** Runs `work` while holding one of the server's audit places; the place is freed when the work really ends. */
async function withAuditPlace<T>(limits: PublicAuditLimits, work: () => Promise<T>): Promise<T> {
	if (runningAudits >= limits.concurrent) throw busyNow();
	runningAudits += 1;
	const task = (async () => {
		try {
			return await work();
		} finally {
			runningAudits -= 1;
		}
	})();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(
			() =>
				reject(
					new VisitorError(
						tl(
							"Ce site a mis trop de temps à répondre. Réessayez dans un instant.",
							"This site took too long to answer. Try again in a moment.",
						),
						VisitorError.UNAVAILABLE,
					),
				),
			limits.timeoutMs,
		);
	});
	try {
		return await Promise.race([task, timeout]);
	} finally {
		clearTimeout(timer);
	}
}

async function takePublicAuditSlots(clientKey: string, email: string, limits: PublicAuditLimits): Promise<void> {
	const overall: Limit[] = [
		{ key: "audit:all:hour", max: limits.perHour, windowMs: HOUR_MS },
		{ key: "audit:all:day", max: limits.perDay, windowMs: DAY_MS },
	];
	const busyToday = new VisitorError(
		tl(
			"L’audit gratuit est très demandé en ce moment. Réessayez plus tard ou créez un compte.",
			"The free audit is in high demand right now. Try again later or create an account.",
		),
		VisitorError.UNAVAILABLE,
	);
	// The overall budget is checked first, so a visitor's own allowance is not spent when nobody can be served.
	if (!(await allHaveRoom(overall))) throw busyToday;
	const own = await takeSlots([
		{ key: `audit:ip:${addressGroup(clientKey)}`, max: limits.perClientPerHour, windowMs: HOUR_MS },
		{ key: `audit:email:${emailLimitKey(email)}`, max: limits.perEmailPerHour, windowMs: HOUR_MS },
	]);
	if (!own) {
		throw new VisitorError(
			tl(
				"Vous avez atteint la limite d’audits gratuits pour cette heure. Réessayez plus tard ou créez un compte.",
				"You’ve reached the free audit limit for this hour. Try again later or create an account.",
			),
			VisitorError.TOO_MANY,
		);
	}
	if (!(await takeSlots(overall))) throw busyToday;
}

export interface PublicAuditDeps {
	audit?: (url: string) => Promise<SiteAuditResult>;
	limits?: Partial<PublicAuditLimits>;
}

export async function runPublicAudit(
	input: { url: string; email: string; clientKey: string },
	deps: PublicAuditDeps = {},
): Promise<SiteAuditResult> {
	const limits = { ...publicAuditLimits(), ...deps.limits };
	// The free audit skips speed: PageSpeed takes up to a minute, too long for a visitor waiting.
	const audit = deps.audit ?? ((url: string) => runAudit(url));
	const email = input.email.trim().toLowerCase();
	const result = await withAuditPlace(limits, async () => {
		await takePublicAuditSlots(input.clientKey, email, limits);
		return await audit(input.url);
	});
	// The visitor gets their result even when it cannot be kept as a lead.
	try {
		await db.insert(auditLeads).values({
			email,
			url: result.finalUrl ?? result.url,
			score: result.score,
			grade: result.grade,
			locale: getLocale(),
			result,
		});
	} catch (error) {
		console.error("[audit] lead not saved", error);
	}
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
