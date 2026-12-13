/**
 * Agency sharing: read-only dashboard links, data feeds for spreadsheets and
 * scheduled client report e-mails. Members manage them per brand; the public
 * side resolves a token to exactly one brand and reads nothing else.
 */

import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import { getModelMeta } from "@workspace/config/models";
import { ClientReportNotAllowedError, sendClientReport } from "@workspace/deployment/client-reports";
import { tl } from "@workspace/i18n";
import {
	type AccessLinkKind,
	AccessLinkLimitError,
	type AccessLinkSummary,
	createAccessLink,
	type DailySeriesPoint,
	type DeliveryEntry,
	FixedWindowLimiter,
	hashAccessToken,
	listAccessLinks,
	listDeliveries,
	loadDailySeries,
	type ReportScheduleInput,
	type ReportScheduleSettings,
	readReportSchedule,
	recordLinkView,
	resolveAccessLink,
	revokeAccessLink,
	saveReportSchedule,
	seriesToCsv,
	TtlCache,
} from "@workspace/lib/agency";
import { decodeLogo, readBrandingRow, whiteLabelAllowed } from "@workspace/lib/client-report/branding";
import { brandComparison, loadReportBrand, type ReportPeriod } from "@workspace/lib/client-report/build";
import { getBrandSentiment } from "@/server/analytics-core";
import { buildClientReport } from "@/server/client-report";
import { emailConfigured } from "@/server/notifications";

export type SharePeriod = ReportPeriod;

export const FEED_DEFAULT_DAYS = 90;
export const FEED_MAX_DAYS = 365;

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const DASHBOARD_VIEWS_PER_MINUTE = 120;
const FEED_FETCHES_PER_WINDOW = 30;
const FEED_WINDOW_MS = 10 * MINUTE_MS;
const PUBLIC_CACHE_MS = 5 * MINUTE_MS;
const MAX_QUOTES = 6;
const TESTS_PER_WINDOW = 5;
const TEST_WINDOW_MS = 10 * MINUTE_MS;
const MAX_VOICES = 8;
const QUOTE_LENGTH = 320;
const DEFAULT_COLOR = "#4338ca";

// Trailing slashes, so "https://app.example/" and "https://app.example" give the same links.
const TRAILING_SLASHES = /\/+$/;

function appUrl(): string {
	return getEnv("APP_URL", DEFAULT_APP_URL).replace(TRAILING_SLASHES, "");
}

/** Built from APP_URL, never from the request's Host header, so a forged header can't hand out links elsewhere. */
export function shareUrl(kind: AccessLinkKind, token: string): string {
	const encoded = encodeURIComponent(token);
	return kind === "dashboard" ? `${appUrl()}/partage/${encoded}` : `${appUrl()}/api/feed/${encoded}.csv`;
}

export class SharingNotAllowedError extends Error {
	constructor() {
		super(
			tl(
				"Le partage et les rapports automatiques sont inclus dans les offres Pro, Business et Agency.",
				"Sharing and scheduled reports are included in the Pro, Business and Agency plans.",
			),
		);
	}
}

async function requireSharing(brandId: string): Promise<void> {
	const brand = await loadReportBrand(brandId);
	if (!(await whiteLabelAllowed(brand.organizationId))) throw new SharingNotAllowedError();
}

export interface SharingSettings {
	allowed: boolean;
	/** Org admins create links and schedules; other members see them. */
	canManage: boolean;
	emailConfigured: boolean;
	links: AccessLinkSummary[];
	schedule: ReportScheduleSettings;
	deliveries: DeliveryEntry[];
}

export async function readSharingSettings(brandId: string, canManage = false): Promise<SharingSettings> {
	const brand = await loadReportBrand(brandId);
	const [allowed, links, schedule, deliveries] = await Promise.all([
		whiteLabelAllowed(brand.organizationId),
		listAccessLinks(brandId),
		readReportSchedule(brandId),
		listDeliveries(brandId),
	]);
	return { allowed, canManage, emailConfigured: emailConfigured(), links, schedule, deliveries };
}

export async function createShareLink(
	brandId: string,
	userId: string,
	input: { kind: AccessLinkKind; label: string; expiresInDays: number | null },
	now = new Date(),
): Promise<{ link: AccessLinkSummary; url: string }> {
	await requireSharing(brandId);
	try {
		const { link, token } = await createAccessLink(
			{
				brandId,
				kind: input.kind,
				label: input.label,
				expiresAt: input.expiresInDays === null ? null : new Date(now.getTime() + input.expiresInDays * DAY_MS),
				userId,
			},
			now,
		);
		return { link, url: shareUrl(input.kind, token) };
	} catch (error) {
		if (error instanceof AccessLinkLimitError) {
			throw new Error(
				tl(
					"Cette marque a déjà 25 liens actifs de ce type. Révoquez ceux qui ne servent plus.",
					"This brand already has 25 active links of this kind. Revoke the ones no longer in use.",
				),
			);
		}
		throw error;
	}
}

export async function revokeShareLink(brandId: string, linkId: string): Promise<void> {
	await revokeAccessLink(brandId, linkId);
	feedCache.deleteWhere((key) => key.startsWith(`${linkId}|`));
}

export async function saveSchedule(brandId: string, input: ReportScheduleInput): Promise<ReportScheduleSettings> {
	await requireSharing(brandId);
	return await saveReportSchedule(brandId, input);
}

// Each test builds a PDF and may audit the site, so a burst of clicks is turned away.
const testLimiter = new FixedWindowLimiter(TESTS_PER_WINDOW, TEST_WINDOW_MS);

export async function sendTestReport(
	brandId: string,
	email: string,
	input: { frequency: ReportScheduleInput["frequency"]; locale: ReportScheduleInput["locale"] },
): Promise<void> {
	if (!emailConfigured()) {
		throw new Error(
			tl(
				"L’envoi d’e-mails n’est pas configuré sur ce serveur (RESEND_API_KEY et RESEND_FROM_EMAIL).",
				"E-mail isn’t configured on this server (RESEND_API_KEY and RESEND_FROM_EMAIL).",
			),
		);
	}
	if (!testLimiter.take(brandId)) {
		throw new Error(
			tl(
				"Plusieurs tests viennent d’être envoyés pour cette marque. Réessayez dans quelques minutes.",
				"Several tests were just sent for this brand. Try again in a few minutes.",
			),
		);
	}
	try {
		const result = await sendClientReport(brandId, {
			kind: "test",
			recipients: [email],
			...input,
			build: (id, options) => buildClientReport(id, options),
		});
		if (result.sent === 0) {
			throw new Error(
				tl("L’e-mail de test n’a pas pu être envoyé. Réessayez.", "The test e-mail couldn’t be sent. Try again."),
			);
		}
	} catch (error) {
		if (error instanceof ClientReportNotAllowedError) throw new SharingNotAllowedError();
		throw error;
	}
}

// Public side. A person reloading a dashboard stays well under these; a script does not.
const dashboardLimiter = new FixedWindowLimiter(DASHBOARD_VIEWS_PER_MINUTE, MINUTE_MS);
const feedLimiter = new FixedWindowLimiter(FEED_FETCHES_PER_WINDOW, FEED_WINDOW_MS);
const dashboardCache = new TtlCache<SharedDashboardData>(PUBLIC_CACHE_MS);
const feedCache = new TtlCache<string>(PUBLIC_CACHE_MS);

export interface SharedBranding {
	agencyName: string;
	logoDataUrl: string | null;
	color: string;
	website: string;
	contactEmail: string;
	poweredBy: boolean;
}

export interface SharedQuote {
	model: string;
	sentiment: "positive" | "mixed" | "negative";
	prompt: string;
	passage: string;
	createdAt: string;
}

export interface SharedDashboardData {
	brandName: string;
	days: SharePeriod;
	from: string;
	to: string;
	runs: number;
	visibility: number | null;
	visibilityDelta: number | null;
	averagePosition: number | null;
	models: { model: string; label: string; visibility: number | null; delta: number | null }[];
	shareOfVoice: { name: string; share: number; isBrand: boolean }[];
	topDomains: { domain: string; citations: number }[];
	sentiment: { positive: number; neutral: number; negative: number; mixed: number; assessed: number };
	trend: { date: string; visibility: number | null }[];
	quotes: SharedQuote[];
}

export type SharedDashboardResult =
	| { status: "ok"; branding: SharedBranding; data: SharedDashboardData }
	| { status: "not-found" }
	| { status: "rate-limited" };

export async function sharedBranding(organizationId: string): Promise<SharedBranding> {
	const [row, allowed] = await Promise.all([readBrandingRow(organizationId), whiteLabelAllowed(organizationId)]);
	if (!row || !allowed || !row.agencyName) {
		return { agencyName: "", logoDataUrl: null, color: DEFAULT_COLOR, website: "", contactEmail: "", poweredBy: true };
	}
	return {
		agencyName: row.agencyName,
		logoDataUrl: decodeLogo(row.logoDataUrl) ? row.logoDataUrl : null,
		color: row.color,
		website: row.website,
		contactEmail: row.contactEmail,
		poweredBy: !row.hidePoweredBy,
	};
}

/** One point a day across every model, so the line shows the brand rather than the model mix. */
export function dailyVisibility(points: readonly DailySeriesPoint[]): { date: string; visibility: number | null }[] {
	const byDay = points.reduce((days, point) => {
		const day = days.get(point.date) ?? { runs: 0, mentions: 0 };
		return days.set(point.date, { runs: day.runs + point.runs, mentions: day.mentions + point.mentions });
	}, new Map<string, { runs: number; mentions: number }>());
	return [...byDay.entries()]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([date, day]) => ({ date, visibility: day.runs > 0 ? day.mentions / day.runs : null }));
}

// Images "![alt](src)" go; links "[text](url)" keep their text; emphasis, code, heading and quote marks go.
const MARKDOWN_IMAGE = /!\[[^\]]*\]\([^)]*\)/g;
const MARKDOWN_LINK = /\[([^\]]+)\]\([^)]*\)/g;
const MARKDOWN_MARKS = /[*_`#>]+/g;
const WHITESPACE_RUN = /\s+/g;

/** Plain text for a quote: the passage is markdown, and the page shows it as text. */
export function plainPassage(markdown: string, max = QUOTE_LENGTH): string {
	const text = markdown
		.replace(MARKDOWN_IMAGE, "")
		.replace(MARKDOWN_LINK, "$1")
		.replace(MARKDOWN_MARKS, "")
		.replace(WHITESPACE_RUN, " ")
		.trim();
	return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

async function loadSharedData(brandId: string, days: SharePeriod, now: Date): Promise<SharedDashboardData> {
	const brand = await loadReportBrand(brandId);
	const from = new Date(now.getTime() - days * DAY_MS);
	const [{ comparison }, series, sentiment] = await Promise.all([
		brandComparison(brand, days, now),
		loadDailySeries(brandId, from, now),
		getBrandSentiment(brandId, { from: from.toISOString(), to: now.toISOString(), timezone: "UTC" }),
	]);
	const c = comparison.current;
	const quotes = [...sentiment.praise, ...sentiment.mixed, ...sentiment.criticism]
		.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
		.slice(0, MAX_QUOTES)
		.map((quote) => ({
			model: getModelMeta(quote.model).label,
			sentiment: quote.sentiment as SharedQuote["sentiment"],
			prompt: quote.prompt,
			passage: plainPassage(quote.passage),
			createdAt: quote.createdAt,
		}));
	return {
		brandName: brand.name,
		days,
		from: from.toISOString(),
		to: now.toISOString(),
		runs: c.runs,
		visibility: c.visibility,
		visibilityDelta: comparison.visibilityDelta,
		averagePosition: c.averagePosition,
		models: comparison.modelDeltas.map((row) => ({
			model: row.model,
			label: getModelMeta(row.model).label,
			visibility: row.current,
			delta: row.delta,
		})),
		shareOfVoice: c.shareOfVoice.slice(0, MAX_VOICES).map(({ name, share, isBrand }) => ({ name, share, isBrand })),
		topDomains: c.topDomains,
		sentiment: c.sentiment,
		trend: dailyVisibility(series),
		quotes,
	};
}

export async function readSharedDashboard(
	token: string,
	days: SharePeriod,
	now = new Date(),
): Promise<SharedDashboardResult> {
	if (!dashboardLimiter.take(hashAccessToken(token), now.getTime())) return { status: "rate-limited" };
	const link = await resolveAccessLink(token, "dashboard", now);
	if (!link) return { status: "not-found" };
	const brand = await loadReportBrand(link.brandId);
	if (!(await whiteLabelAllowed(brand.organizationId))) return { status: "not-found" };
	await recordLinkView(link.linkId, now);
	const key = `${link.brandId}|${days}`;
	let data = dashboardCache.get(key, now.getTime());
	if (!data) {
		data = await loadSharedData(link.brandId, days, now);
		dashboardCache.set(key, data, now.getTime());
	}
	return { status: "ok", branding: await sharedBranding(brand.organizationId), data };
}

export type FeedFormat = "csv" | "json";

export type FeedResult =
	| { status: "ok"; body: string; format: FeedFormat; filename: string }
	| { status: "not-found" }
	| { status: "rate-limited" };

export function feedDays(raw: string | null): number {
	const value = Number(raw);
	if (!Number.isInteger(value) || value < 1) return FEED_DEFAULT_DAYS;
	return Math.min(value, FEED_MAX_DAYS);
}

export async function readFeed(token: string, format: FeedFormat, days: number, now = new Date()): Promise<FeedResult> {
	if (!feedLimiter.take(hashAccessToken(token), now.getTime())) return { status: "rate-limited" };
	const link = await resolveAccessLink(token, "feed", now);
	if (!link) return { status: "not-found" };
	const brand = await loadReportBrand(link.brandId);
	if (!(await whiteLabelAllowed(brand.organizationId))) return { status: "not-found" };
	await recordLinkView(link.linkId, now);
	const key = `${link.linkId}|${format}|${days}`;
	let body = feedCache.get(key, now.getTime());
	if (body === undefined) {
		const points = await loadDailySeries(link.brandId, new Date(now.getTime() - days * DAY_MS), now);
		body =
			format === "csv"
				? seriesToCsv(points)
				: JSON.stringify({
						brand: brand.name,
						from: new Date(now.getTime() - days * DAY_MS).toISOString(),
						to: now.toISOString(),
						data: points,
					});
		feedCache.set(key, body, now.getTime());
	}
	return { status: "ok", body, format, filename: `mentazia-ai-visibility.${format}` };
}
