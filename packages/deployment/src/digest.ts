/**
 * The Monday digest: one e-mail per person, covering every tracked brand in
 * every organization they belong to. Brands with no answers in either week are
 * left out, and a person with nothing to report gets nothing.
 */

import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import { CLIENT_ROLE } from "@workspace/config/roles";
import { isLocale, type Locale } from "@workspace/i18n";
import { runWithLocale } from "@workspace/i18n/server";
import { alertsSince } from "@workspace/lib/ai-bots";
import { brandSegment } from "@workspace/lib/app-urls";
import {
	comparePeriods,
	loadPeriodStats,
	type PeriodComparison,
	periodWindows,
	summarizePeriod,
} from "@workspace/lib/brand-summary";
import { db } from "@workspace/lib/db/db";
import { brands, member, notificationPreferences, organization, user } from "@workspace/lib/db/schema";
import { signEmailToken } from "@workspace/lib/digest/token";
import { newErrorsSince } from "@workspace/lib/facts";
import { and, eq, inArray, ne } from "drizzle-orm";
import { type DigestBrandSection, weeklyDigestEmail } from "./digest-email";
import { sendEmail } from "./email";
import type { EmailContent } from "./email-templates";

export const WEEKLY_DIGEST_QUEUE = "weekly-digest";
/** Mondays at 06:40 UTC: early morning in Europe and West Africa, before the inbox fills. */
export const WEEKLY_DIGEST_CRON = "40 6 * * 1";
/** A retried or re-run job never sends twice in the same week. */
const RESEND_GUARD_MS = 6 * 24 * 60 * 60_000;
const MAX_BRANDS_PER_EMAIL = 10;

export interface RunDigestOptions {
	now?: Date;
	/** Only this person, ignoring the opt-out and the weekly guard: the "send me a preview" button. */
	onlyUserId?: string;
	send?: (to: string, content: EmailContent) => Promise<void>;
	appUrl?: string;
}

export interface DigestRunResult {
	brands: number;
	recipients: number;
	sent: number;
	skipped: number;
	failed: number;
}

interface BrandRow {
	id: string;
	name: string;
	slug: string | null;
	organizationId: string;
	orgSlug: string;
}

interface RecipientRow {
	userId: string;
	organizationId: string;
	email: string;
	name: string;
	emailVerified: boolean;
	banned: boolean | null;
	weeklyDigest: boolean | null;
	locale: string | null;
	lastDigestAt: Date | null;
}

async function loadBrands(organizationIds?: string[]): Promise<BrandRow[]> {
	const filters = [eq(brands.enabled, true), eq(brands.onboarded, true)];
	if (organizationIds) filters.push(inArray(brands.organizationId, organizationIds));
	return db
		.select({
			id: brands.id,
			name: brands.name,
			slug: brands.slug,
			organizationId: brands.organizationId,
			orgSlug: organization.slug,
		})
		.from(brands)
		.innerJoin(organization, eq(organization.id, brands.organizationId))
		.where(and(...filters));
}

async function loadRecipients(organizationIds: string[], onlyUserId?: string): Promise<RecipientRow[]> {
	if (organizationIds.length === 0) return [];
	// A client role would see every brand of the organization in the digest; its access is narrower.
	const filters = [inArray(member.organizationId, organizationIds), ne(member.role, CLIENT_ROLE)];
	if (onlyUserId) filters.push(eq(member.userId, onlyUserId));
	return db
		.select({
			userId: user.id,
			organizationId: member.organizationId,
			email: user.email,
			name: user.name,
			emailVerified: user.emailVerified,
			banned: user.banned,
			weeklyDigest: notificationPreferences.weeklyDigest,
			locale: notificationPreferences.locale,
			lastDigestAt: notificationPreferences.lastDigestAt,
		})
		.from(member)
		.innerJoin(user, eq(user.id, member.userId))
		.leftJoin(notificationPreferences, eq(notificationPreferences.userId, user.id))
		.where(and(...filters));
}

async function organizationIdsOf(userId: string): Promise<string[]> {
	const rows = await db.select({ organizationId: member.organizationId }).from(member).where(eq(member.userId, userId));
	return rows.map((row) => row.organizationId);
}

export async function compareBrandWeeks(brand: { id: string; name: string }, now: Date): Promise<PeriodComparison> {
	const windows = periodWindows(now, 7);
	const [current, previous] = await Promise.all([
		loadPeriodStats(brand.id, windows.current.from, windows.current.to),
		loadPeriodStats(brand.id, windows.previous.from, windows.previous.to),
	]);
	return comparePeriods(summarizePeriod(current, brand.name), summarizePeriod(previous, brand.name));
}

const newsCount = (section: DigestBrandSection) =>
	section.comparison.alerts.length + (section.accuracy?.newErrors.length ?? 0) + (section.aiBots?.alerts.length ?? 0);

/** Brands with something to say come first, then the most-tracked. */
function byNewsworthiness(a: DigestBrandSection, b: DigestBrandSection): number {
	return newsCount(b) - newsCount(a) || b.comparison.current.runs - a.comparison.current.runs;
}

/** Wrong facts first seen this week and still open; none when the check can't be read. */
async function weekErrors(brandId: string, now: Date) {
	const errors = await newErrorsSince(brandId, periodWindows(now, 7).current.from).catch((error) => {
		console.error(`[digest] accuracy errors unavailable for brand ${brandId}:`, error);
		return [];
	});
	return errors.map(({ factLabel, stated, expected }) => ({ factLabel, stated, expected }));
}

function shouldSkip(row: RecipientRow, now: Date, preview: boolean): boolean {
	if (row.banned || !row.emailVerified) return true;
	if (preview) return false;
	if (row.weeklyDigest === false) return true;
	return row.lastDigestAt !== null && now.getTime() - row.lastDigestAt.getTime() < RESEND_GUARD_MS;
}

async function markSent(userId: string, locale: Locale, now: Date): Promise<void> {
	await db
		.insert(notificationPreferences)
		.values({ userId, locale, lastDigestAt: now })
		.onConflictDoUpdate({ target: notificationPreferences.userId, set: { lastDigestAt: now } });
}

/** Turns the digest off for the person a signed e-mail link was issued to. */
export async function unsubscribeFromDigest(userId: string): Promise<boolean> {
	const [known] = await db.select({ id: user.id }).from(user).where(eq(user.id, userId)).limit(1);
	if (!known) return false;
	await db
		.insert(notificationPreferences)
		.values({ userId, weeklyDigest: false })
		.onConflictDoUpdate({ target: notificationPreferences.userId, set: { weeklyDigest: false } });
	return true;
}

type Section = DigestBrandSection & { organizationId: string };

/** AI crawler alerts that started this week; none when they can't be read. */
async function weekBotAlerts(brandId: string, now: Date) {
	const alerts = await alertsSince(brandId, periodWindows(now, 7).current.from).catch((error) => {
		console.error(`[digest] AI crawler alerts unavailable for brand ${brandId}:`, error);
		return [];
	});
	return alerts.map(({ kind, subject, details }) => ({ kind, subject, details }));
}

/** Sequential on purpose: each brand is a handful of aggregate reads, and the job runs weekly. */
async function buildSections(brandRows: BrandRow[], now: Date, appUrl: string): Promise<Section[]> {
	const sections: Section[] = [];
	for (const brand of brandRows) {
		const comparison = await compareBrandWeeks(brand, now);
		const botAlerts = await weekBotAlerts(brand.id, now);
		if (comparison.current.runs === 0 && comparison.previous.runs === 0 && botAlerts.length === 0) continue;
		const base = `${appUrl}/app/org/${encodeURIComponent(brand.orgSlug)}/brand/${encodeURIComponent(brandSegment(brand))}`;
		sections.push({
			brandName: brand.name,
			url: base,
			opportunitiesUrl: `${base}/opportunities`,
			comparison,
			accuracy: { newErrors: await weekErrors(brand.id, now), url: `${base}/accuracy` },
			aiBots: { alerts: botAlerts, url: `${base}/ai-traffic` },
			organizationId: brand.organizationId,
		});
	}
	return sections;
}

/** One entry per person, with every organization they could hear about. */
function groupByUser(memberships: RecipientRow[]) {
	const byUser = new Map<string, { row: RecipientRow; orgs: Set<string> }>();
	for (const row of memberships) {
		const entry = byUser.get(row.userId) ?? { row, orgs: new Set<string>() };
		entry.orgs.add(row.organizationId);
		byUser.set(row.userId, entry);
	}
	return [...byUser.values()];
}

function renderFor(
	row: RecipientRow,
	mine: Section[],
	orgSlug: string,
	appUrl: string,
): { content: EmailContent; locale: Locale } {
	const locale: Locale = isLocale(row.locale ?? "") ? (row.locale as Locale) : "fr";
	const token = encodeURIComponent(signEmailToken("unsubscribe-digest", row.userId));
	const content = runWithLocale(locale, () =>
		weeklyDigestEmail({
			userName: row.name,
			brands: mine,
			settingsUrl: `${appUrl}/app/org/${encodeURIComponent(orgSlug)}/settings/notifications`,
			unsubscribeUrl: `${appUrl}/unsubscribe?token=${token}`,
			oneClickUnsubscribeUrl: `${appUrl}/api/unsubscribe?token=${token}`,
		}),
	);
	return { content, locale };
}

export async function runWeeklyDigest(options: RunDigestOptions = {}): Promise<DigestRunResult> {
	const now = options.now ?? new Date();
	const send = options.send ?? sendEmail;
	const appUrl = (options.appUrl ?? getEnv("APP_URL", DEFAULT_APP_URL)).replace(/\/+$/, "");
	const preview = Boolean(options.onlyUserId);
	const result: DigestRunResult = { brands: 0, recipients: 0, sent: 0, skipped: 0, failed: 0 };

	const scopeOrgs = options.onlyUserId ? await organizationIdsOf(options.onlyUserId) : undefined;
	const brandRows = await loadBrands(scopeOrgs);
	const sections = await buildSections(brandRows, now, appUrl);
	result.brands = sections.length;
	if (sections.length === 0) return result;

	const orgIds = [...new Set(sections.map((section) => section.organizationId))];
	const recipients = groupByUser(await loadRecipients(orgIds, options.onlyUserId));
	const orgSlugs = new Map(brandRows.map((brand) => [brand.organizationId, brand.orgSlug]));

	for (const { row, orgs } of recipients) {
		result.recipients += 1;
		if (shouldSkip(row, now, preview)) {
			result.skipped += 1;
			continue;
		}
		const mine = sections
			.filter((section) => orgs.has(section.organizationId))
			.sort(byNewsworthiness)
			.slice(0, MAX_BRANDS_PER_EMAIL);
		const { content, locale } = renderFor(row, mine, orgSlugs.get(mine[0].organizationId) ?? "", appUrl);
		try {
			await send(row.email, content);
			result.sent += 1;
			if (!preview) await markSent(row.userId, locale, now);
		} catch (error) {
			result.failed += 1;
			console.error(`[digest] weekly digest failed for user ${row.userId}:`, error);
		}
	}
	return result;
}
