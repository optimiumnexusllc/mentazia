/**
 * Every client brand of an agency at a glance. Read in a fixed number of
 * grouped queries over the rollups and the alert tables, whatever the number
 * of brands, and only for the brands the caller may open.
 */

import { and, eq, gte, inArray, isNull, max, sql } from "drizzle-orm";
import { db } from "../db/db";
import {
	brandSearchSettings,
	brands,
	prompts,
	rollupCompetitorMentions,
	rollupPromptRuns,
	SYSTEM_TAGS,
} from "../db/schema";
import { aiBotAlerts, aiCollectSettings } from "../db/schema-ai-bots";
import { applyEvents, brandWordPressLinks } from "../db/schema-apply";
import { accuracyErrors } from "../db/schema-facts";
import { geoKitItems } from "../db/schema-kit";
import { alertEvents } from "../db/schema-lab";

const DAY_MS = 86_400_000;
export const TREND_DAYS = 28;
export const WINDOW_DAYS = 7;
/** Tracking runs several times a day; three days without an answer means something stopped. */
const STALE_RUN_HOURS = 72;
const COLLECTOR_STALE_DAYS = 7;
const OPEN_ACCURACY_STATUSES = ["new", "fixing"];
const POINTS = 100;

export type ConnectionKey = "ga4" | "collector" | "wordpress" | "search-console" | "bing";
export type ConnectionState = "ok" | "error" | "stale" | "pending";

export interface PortfolioConnection {
	key: ConnectionKey;
	state: ConnectionState;
}

export type RiskReason =
	| "no-recent-answers"
	| "visibility-drop"
	| "visibility-dip"
	| "accuracy-errors"
	| "robot-alerts"
	| "lab-alerts"
	| "connection-errors";

export type RiskLevel = "high" | "medium" | "low";

export interface PortfolioBrand {
	brandId: string;
	name: string;
	slug: string | null;
	website: string;
	enabled: boolean;
	onboarded: boolean;
	/** The last seven days, 0..1. */
	visibility: number | null;
	previousVisibility: number | null;
	/** In points, current minus previous week. */
	visibilityDelta: number | null;
	shareOfVoice: number | null;
	answers: number;
	/** One value a day, oldest first, over TREND_DAYS; null on days without answers. */
	trend: (number | null)[];
	alerts: { robots: number; lab: number; accuracy: number; total: number };
	kit: { done: number; total: number } | null;
	lastAnswerAt: string | null;
	lastTeamActionAt: string | null;
	connections: PortfolioConnection[];
	risk: { level: RiskLevel; score: number; reasons: RiskReason[] };
}

export interface PortfolioSummary {
	brands: number;
	atRisk: number;
	openAlerts: number;
	/** Mean of the brands' weekly visibility, brands without answers left out. */
	averageVisibility: number | null;
}

export interface Portfolio {
	generatedAt: string;
	from: string;
	summary: PortfolioSummary;
	brands: PortfolioBrand[];
}

const SEVERE = 3;
const NOTABLE = 2;
const MINOR = 1;
const RISK_WEIGHTS: Record<RiskReason, number> = {
	"no-recent-answers": SEVERE,
	"visibility-drop": SEVERE,
	"visibility-dip": NOTABLE,
	"accuracy-errors": MINOR,
	"robot-alerts": MINOR,
	"lab-alerts": MINOR,
	"connection-errors": MINOR,
};
const HOUR_MS = 3_600_000;
const DELTA_DECIMALS = 10;
const DROP_POINTS = 10;
const DIP_POINTS = 5;
const HIGH_RISK = 4;
const MEDIUM_RISK = 2;
const MANY_ACCURACY_ERRORS = 3;
const RISK_LEVELS: { min: number; level: RiskLevel }[] = [
	{ min: HIGH_RISK, level: "high" },
	{ min: MEDIUM_RISK, level: "medium" },
];

type RiskInput = Pick<PortfolioBrand, "enabled" | "visibilityDelta" | "alerts" | "connections" | "lastAnswerAt">;

function riskReasons(brand: RiskInput, now: Date): RiskReason[] {
	const staleBefore = now.getTime() - STALE_RUN_HOURS * HOUR_MS;
	const lastAnswer = brand.lastAnswerAt ? Date.parse(brand.lastAnswerAt) : null;
	const delta = brand.visibilityDelta;
	const checks: [RiskReason, boolean][] = [
		["no-recent-answers", brand.enabled && (lastAnswer === null || lastAnswer < staleBefore)],
		["visibility-drop", delta !== null && delta <= -DROP_POINTS],
		["visibility-dip", delta !== null && delta <= -DIP_POINTS && delta > -DROP_POINTS],
		["accuracy-errors", brand.alerts.accuracy > 0],
		["robot-alerts", brand.alerts.robots > 0],
		["lab-alerts", brand.alerts.lab > 0],
		["connection-errors", brand.connections.some((connection) => connection.state === "error")],
	];
	return checks.filter(([, hit]) => hit).map(([reason]) => reason);
}

/** A score, not a forecast: each signal weighs what it usually costs a client when ignored. */
export function assessRisk(brand: RiskInput, now = new Date()): PortfolioBrand["risk"] {
	const reasons = riskReasons(brand, now);
	const extra = brand.alerts.accuracy >= MANY_ACCURACY_ERRORS ? 1 : 0;
	const score = reasons.reduce((total, reason) => total + RISK_WEIGHTS[reason], extra);
	const level = RISK_LEVELS.find((entry) => score >= entry.min)?.level ?? "low";
	return { level, score, reasons };
}

/** Riskiest first; then the steepest drop; then by name. */
export function compareByRisk(a: PortfolioBrand, b: PortfolioBrand): number {
	return (
		b.risk.score - a.risk.score ||
		(a.visibilityDelta ?? 0) - (b.visibilityDelta ?? 0) ||
		a.name.localeCompare(b.name) ||
		a.brandId.localeCompare(b.brandId)
	);
}

export interface DailyBrandRuns {
	brandId: string;
	day: string;
	runs: number;
	mentioned: number;
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

export function trendDays(now: Date, days = TREND_DAYS): string[] {
	const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
	return Array.from({ length: days }, (_, i) => isoDay(new Date(today - (days - 1 - i) * DAY_MS)));
}

const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null);

/** Weekly visibility now and the week before, and the daily line, from per-day rows of one brand. */
export function visibilityFigures(rows: readonly DailyBrandRuns[], now: Date) {
	const days = trendDays(now);
	const byDay = new Map(rows.map((row) => [row.day, row]));
	const sum = (window: string[]) =>
		window.reduce(
			(total, day) => {
				const row = byDay.get(day);
				return { runs: total.runs + (row?.runs ?? 0), mentioned: total.mentioned + (row?.mentioned ?? 0) };
			},
			{ runs: 0, mentioned: 0 },
		);
	const current = sum(days.slice(-WINDOW_DAYS));
	const previous = sum(days.slice(days.length - WINDOW_DAYS - WINDOW_DAYS, days.length - WINDOW_DAYS));
	const visibility = ratio(current.mentioned, current.runs);
	const previousVisibility = ratio(previous.mentioned, previous.runs);
	return {
		visibility,
		previousVisibility,
		visibilityDelta:
			visibility !== null && previousVisibility !== null
				? Math.round((visibility - previousVisibility) * POINTS * DELTA_DECIMALS) / DELTA_DECIMALS
				: null,
		answers: current.runs,
		mentioned: current.mentioned,
		trend: days.map((day) => {
			const row = byDay.get(day);
			return row && row.runs > 0 ? row.mentioned / row.runs : null;
		}),
	};
}

interface ConnectionRow {
	ga4Property: string | null;
	ga4Status: string | null;
	collectorLastEventAt: Date | null;
	collectorConfigured: boolean;
	wordpressStatus: string | null;
	googleProperty: string | null;
	googleStatus: string | null;
	bingSiteUrl: string | null;
	bingStatus: string | null;
}

const STATUS_STATES: Record<string, ConnectionState> = { ok: "ok", connected: "ok", error: "error" };
const okOrError = (status: string | null): ConnectionState => STATUS_STATES[status ?? ""] ?? "pending";

function collectorState(lastEventAt: Date | null | undefined, now: Date): ConnectionState {
	if (!lastEventAt) return "pending";
	return now.getTime() - lastEventAt.getTime() < COLLECTOR_STALE_DAYS * DAY_MS ? "ok" : "stale";
}

/** Only what the brand set up: an unused integration is no problem. */
export function connectionStates(row: Partial<ConnectionRow>, now: Date): PortfolioConnection[] {
	const states: PortfolioConnection[] = [];
	if (row.ga4Property) states.push({ key: "ga4", state: okOrError(row.ga4Status ?? null) });
	if (row.collectorConfigured) states.push({ key: "collector", state: collectorState(row.collectorLastEventAt, now) });
	if (row.wordpressStatus) states.push({ key: "wordpress", state: okOrError(row.wordpressStatus) });
	if (row.googleProperty) states.push({ key: "search-console", state: okOrError(row.googleStatus ?? null) });
	if (row.bingSiteUrl) states.push({ key: "bing", state: okOrError(row.bingStatus ?? null) });
	return states;
}

const unbrandedEnabled = and(eq(prompts.enabled, true), sql`NOT (${SYSTEM_TAGS.BRANDED} = ANY(${prompts.systemTags}))`);

export async function loadDailyBrandRuns(ids: string[], from: Date): Promise<DailyBrandRuns[]> {
	const day = sql<string>`to_char(${rollupPromptRuns.bucket} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
	return db
		.select({
			brandId: rollupPromptRuns.brandId,
			day,
			runs: sql<number>`sum(${rollupPromptRuns.runs})::int`,
			mentioned: sql<number>`sum(${rollupPromptRuns.brandMentionedRuns})::int`,
		})
		.from(rollupPromptRuns)
		.innerJoin(prompts, and(eq(prompts.id, rollupPromptRuns.promptId), unbrandedEnabled))
		.where(and(inArray(rollupPromptRuns.brandId, ids), gte(rollupPromptRuns.bucket, from)))
		.groupBy(rollupPromptRuns.brandId, day);
}

async function competitorMentions(ids: string[], from: Date): Promise<Map<string, number>> {
	const rows = await db
		.select({
			brandId: rollupCompetitorMentions.brandId,
			mentions: sql<number>`sum(${rollupCompetitorMentions.runs})::int`,
		})
		.from(rollupCompetitorMentions)
		.innerJoin(prompts, and(eq(prompts.id, rollupCompetitorMentions.promptId), unbrandedEnabled))
		.where(and(inArray(rollupCompetitorMentions.brandId, ids), gte(rollupCompetitorMentions.bucket, from)))
		.groupBy(rollupCompetitorMentions.brandId);
	return new Map(rows.map((row) => [row.brandId, row.mentions]));
}

async function lastAnswers(ids: string[], since: Date): Promise<Map<string, Date>> {
	const rows = await db
		.select({ brandId: rollupPromptRuns.brandId, last: max(rollupPromptRuns.lastRunAt) })
		.from(rollupPromptRuns)
		.where(and(inArray(rollupPromptRuns.brandId, ids), gte(rollupPromptRuns.bucket, since)))
		.groupBy(rollupPromptRuns.brandId);
	return new Map(rows.flatMap((row) => (row.last ? [[row.brandId, new Date(row.last)] as const] : [])));
}

const countBy = (rows: { brandId: string; n: number }[]) => new Map(rows.map((row) => [row.brandId, row.n]));
const countCol = sql<number>`count(*)::int`;

async function alertCounts(ids: string[], since: Date) {
	const [robots, accuracy, lab] = await Promise.all([
		db
			.select({ brandId: aiBotAlerts.brandId, n: countCol })
			.from(aiBotAlerts)
			.where(and(inArray(aiBotAlerts.brandId, ids), isNull(aiBotAlerts.resolvedAt)))
			.groupBy(aiBotAlerts.brandId),
		db
			.select({ brandId: accuracyErrors.brandId, n: countCol })
			.from(accuracyErrors)
			.where(and(inArray(accuracyErrors.brandId, ids), inArray(accuracyErrors.status, OPEN_ACCURACY_STATUSES)))
			.groupBy(accuracyErrors.brandId),
		db
			.select({ brandId: alertEvents.brandId, n: countCol })
			.from(alertEvents)
			.where(and(inArray(alertEvents.brandId, ids), eq(alertEvents.status, "sent"), gte(alertEvents.createdAt, since)))
			.groupBy(alertEvents.brandId),
	]);
	return { robots: countBy(robots), accuracy: countBy(accuracy), lab: countBy(lab) };
}

async function kitProgress(ids: string[]) {
	const rows = await db
		.select({
			brandId: geoKitItems.brandId,
			done: sql<number>`count(*) filter (where ${geoKitItems.status} = 'done')::int`,
			total: sql<number>`count(*) filter (where ${geoKitItems.status} <> 'dismissed')::int`,
			lastDone: max(geoKitItems.doneAt),
		})
		.from(geoKitItems)
		.where(inArray(geoKitItems.brandId, ids))
		.groupBy(geoKitItems.brandId);
	return new Map(rows.map((row) => [row.brandId, row]));
}

async function lastApplies(ids: string[]): Promise<Map<string, Date>> {
	const rows = await db
		.select({ brandId: applyEvents.brandId, last: max(applyEvents.createdAt) })
		.from(applyEvents)
		.where(inArray(applyEvents.brandId, ids))
		.groupBy(applyEvents.brandId);
	return new Map(rows.flatMap((row) => (row.last ? [[row.brandId, new Date(row.last)] as const] : [])));
}

async function connections(ids: string[]): Promise<Map<string, Partial<ConnectionRow>>> {
	const [collect, wordpress, search] = await Promise.all([
		db
			.select({
				brandId: aiCollectSettings.brandId,
				ga4Property: aiCollectSettings.ga4Property,
				ga4Status: aiCollectSettings.ga4Status,
				collectorLastEventAt: aiCollectSettings.lastEventAt,
				keyHash: aiCollectSettings.keyHash,
			})
			.from(aiCollectSettings)
			.where(inArray(aiCollectSettings.brandId, ids)),
		db
			.select({ brandId: brandWordPressLinks.brandId, status: brandWordPressLinks.status })
			.from(brandWordPressLinks)
			.where(inArray(brandWordPressLinks.brandId, ids)),
		db
			.select({
				brandId: brandSearchSettings.brandId,
				googleProperty: brandSearchSettings.googleProperty,
				googleStatus: brandSearchSettings.googleStatus,
				bingSiteUrl: brandSearchSettings.bingSiteUrl,
				bingStatus: brandSearchSettings.bingStatus,
			})
			.from(brandSearchSettings)
			.where(inArray(brandSearchSettings.brandId, ids)),
	]);
	const parts: [string, Partial<ConnectionRow>][] = [
		...collect.map(({ brandId, keyHash, ...row }): [string, Partial<ConnectionRow>] => [
			brandId,
			{ ...row, collectorConfigured: keyHash !== null || row.collectorLastEventAt !== null },
		]),
		...wordpress.map((row): [string, Partial<ConnectionRow>] => [row.brandId, { wordpressStatus: row.status }]),
		...search.map(({ brandId, ...row }): [string, Partial<ConnectionRow>] => [brandId, row]),
	];
	return parts.reduce(
		(merged, [brandId, part]) => merged.set(brandId, { ...merged.get(brandId), ...part }),
		new Map<string, Partial<ConnectionRow>>(),
	);
}

const latest = (...dates: (Date | null | undefined)[]): string | null => {
	const times = dates.filter((date): date is Date => date instanceof Date).map((date) => date.getTime());
	return times.length > 0 ? new Date(Math.max(...times)).toISOString() : null;
};

function summarize(rows: readonly PortfolioBrand[]): PortfolioSummary {
	const measured = rows.filter((row) => row.visibility !== null);
	return {
		brands: rows.length,
		atRisk: rows.filter((row) => row.risk.level === "high").length,
		openAlerts: rows.reduce((total, row) => total + row.alerts.total, 0),
		averageVisibility:
			measured.length > 0 ? measured.reduce((total, row) => total + (row.visibility ?? 0), 0) / measured.length : null,
	};
}

/**
 * `brandIds` null reads every brand of the organization; a list is intersected
 * with it, so an id from elsewhere is simply not there.
 */
export async function loadPortfolio(
	organizationId: string,
	brandIds: readonly string[] | null,
	now = new Date(),
): Promise<Portfolio> {
	const from = new Date(Date.parse(trendDays(now)[0]));
	const empty: Portfolio = {
		generatedAt: now.toISOString(),
		from: from.toISOString(),
		summary: summarize([]),
		brands: [],
	};
	if (brandIds !== null && brandIds.length === 0) return empty;
	const brandRows = await db
		.select({
			id: brands.id,
			name: brands.name,
			slug: brands.slug,
			website: brands.website,
			enabled: brands.enabled,
			onboarded: brands.onboarded,
		})
		.from(brands)
		.where(
			and(eq(brands.organizationId, organizationId), brandIds === null ? undefined : inArray(brands.id, [...brandIds])),
		);
	if (brandRows.length === 0) return empty;
	const ids = brandRows.map((row) => row.id);
	const weekStart = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
	const [daily, rivals, answered, alerts, kit, applies, links] = await Promise.all([
		loadDailyBrandRuns(ids, from),
		competitorMentions(ids, new Date(Date.parse(trendDays(now)[TREND_DAYS - WINDOW_DAYS]))),
		lastAnswers(ids, from),
		alertCounts(ids, weekStart),
		kitProgress(ids),
		lastApplies(ids),
		connections(ids),
	]);

	const rows = brandRows.map((brand): PortfolioBrand => {
		const figures = visibilityFigures(
			daily.filter((row) => row.brandId === brand.id),
			now,
		);
		const voices = figures.mentioned + (rivals.get(brand.id) ?? 0);
		const counts = {
			robots: alerts.robots.get(brand.id) ?? 0,
			lab: alerts.lab.get(brand.id) ?? 0,
			accuracy: alerts.accuracy.get(brand.id) ?? 0,
		};
		const kitRow = kit.get(brand.id);
		const base = {
			brandId: brand.id,
			name: brand.name,
			slug: brand.slug,
			website: brand.website,
			enabled: brand.enabled,
			onboarded: brand.onboarded,
			visibility: figures.visibility,
			previousVisibility: figures.previousVisibility,
			visibilityDelta: figures.visibilityDelta,
			shareOfVoice: voices > 0 ? figures.mentioned / voices : null,
			answers: figures.answers,
			trend: figures.trend,
			alerts: { ...counts, total: counts.robots + counts.lab + counts.accuracy },
			kit: kitRow && kitRow.total > 0 ? { done: kitRow.done, total: kitRow.total } : null,
			lastAnswerAt: latest(answered.get(brand.id)),
			lastTeamActionAt: latest(applies.get(brand.id), kitRow?.lastDone ? new Date(kitRow.lastDone) : null),
			connections: connectionStates(links.get(brand.id) ?? {}, now),
		};
		return { ...base, risk: assessRisk(base, now) };
	});
	rows.sort(compareByRisk);
	return { generatedAt: now.toISOString(), from: from.toISOString(), summary: summarize(rows), brands: rows };
}
