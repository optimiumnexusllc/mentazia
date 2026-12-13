/**
 * What deserves an alert, from last week's figures against the week before: an answer crawler that suddenly comes
 * far less, one that is turned away (robots.txt, firewall), a surge of errors served to crawlers, an AI assistant that
 * starts sending visitors. Pure: the nightly job feeds it and stores what it returns.
 */

import { catalogEntry } from "./catalog";
import { type CrawlerDailyRow, isBlockStatus } from "./insights";
import type { RobotsReport } from "./robots-check";

export const AlertKind = {
	answerDrop: "answer-drop",
	answerBlocked: "answer-blocked",
	errorSpike: "error-spike",
	newSource: "new-source",
} as const;
export type AlertKind = (typeof AlertKind)[keyof typeof AlertKind];

export type AlertSeverity = "critical" | "warning" | "info";

export interface DetectedAlert {
	kind: AlertKind;
	/** Crawler id, assistant id, or "" for the whole site. */
	subject: string;
	severity: AlertSeverity;
	details: Record<string, string | number | string[]>;
}

const DROP_MIN_PREVIOUS_HITS = 20;
const DROP_MAX_RATIO = 0.4;
const BLOCKED_MIN_HITS = 5;
const BLOCKED_MIN_SHARE = 0.2;
const ERROR_MIN_HITS = 20;
const ERROR_MIN_RATE = 0.1;
const ERROR_RISE_FACTOR = 2;
const RATE_PRECISION = 1_000;

/** The thresholds, documented in docs/features/robots-ia.md. */
export const ALERT_THRESHOLDS = {
	/** A drop is only news for a crawler that came at least this often the week before… */
	dropMinPreviousHits: DROP_MIN_PREVIOUS_HITS,
	/** …and now comes at most this share of it. */
	dropMaxRatio: DROP_MAX_RATIO,
	/** Turned away (401, 403, 429 or a challenge) at least this many times… */
	blockedMinHits: BLOCKED_MIN_HITS,
	/** …making up at least this share of its requests. */
	blockedMinShare: BLOCKED_MIN_SHARE,
	/** Errors served to crawlers: at least this many in the week… */
	errorMinHits: ERROR_MIN_HITS,
	/** …at least this share of all crawler requests… */
	errorMinRate: ERROR_MIN_RATE,
	/** …and at least this multiple of the previous week's rate. */
	errorRiseFactor: ERROR_RISE_FACTOR,
	/** A source is new when it sent no visit in the previous four weeks. */
	newSourceMinVisits: 1,
} as const;

const ERROR_STATUS = 400;
const rounded = (rate: number) => Math.round(rate * RATE_PRECISION) / RATE_PRECISION;
const ANSWER_KINDS = new Set(["live", "index", "agent"]);

interface CrawlerWeek {
	hits: number;
	blocked: number;
	errors: number;
}

function byCrawler(rows: CrawlerDailyRow[]): Map<string, CrawlerWeek> {
	return rows
		.filter((row) => row.verification !== "spoofed")
		.reduce((map, row) => {
			const week = map.get(row.crawlerId) ?? { hits: 0, blocked: 0, errors: 0 };
			return map.set(row.crawlerId, {
				hits: week.hits + row.hits,
				blocked: week.blocked + (isBlockStatus(row.status) ? row.hits : (row.challengedHits ?? 0)),
				errors: week.errors + (row.status >= ERROR_STATUS ? row.hits : 0),
			});
		}, new Map<string, CrawlerWeek>());
}

const isAnswerCrawler = (id: string) => ANSWER_KINDS.has(catalogEntry(id)?.kind ?? "training");

function drops(current: Map<string, CrawlerWeek>, previous: Map<string, CrawlerWeek>): DetectedAlert[] {
	const t = ALERT_THRESHOLDS;
	return [...previous.entries()]
		.filter(([id, before]) => isAnswerCrawler(id) && before.hits >= t.dropMinPreviousHits)
		.flatMap(([id, before]) => {
			const now = current.get(id)?.hits ?? 0;
			if (now > before.hits * t.dropMaxRatio) return [];
			return [
				{
					kind: AlertKind.answerDrop,
					subject: id,
					severity: "warning" as const,
					details: { previous: before.hits, current: now },
				},
			];
		});
}

function firewallBlocks(current: Map<string, CrawlerWeek>): DetectedAlert[] {
	const t = ALERT_THRESHOLDS;
	return [...current.entries()]
		.filter(([id, week]) => isAnswerCrawler(id) && week.blocked >= t.blockedMinHits)
		.filter(([, week]) => week.blocked / week.hits >= t.blockedMinShare)
		.map(([id, week]) => ({
			kind: AlertKind.answerBlocked,
			subject: id,
			severity: "critical" as const,
			details: { source: "firewall", blocked: week.blocked, hits: week.hits },
		}));
}

function robotsBlocks(robots: RobotsReport, already: Set<string>): DetectedAlert[] {
	return robots.findings
		.filter((finding) => finding.blockedAll && finding.kind !== "training" && !already.has(finding.crawlerId))
		.map((finding) => ({
			kind: AlertKind.answerBlocked,
			subject: finding.crawlerId,
			severity: "critical" as const,
			details: { source: "robots", paths: ["/"] },
		}));
}

function errorSpike(current: Map<string, CrawlerWeek>, previous: Map<string, CrawlerWeek>): DetectedAlert[] {
	const t = ALERT_THRESHOLDS;
	const sum = (map: Map<string, CrawlerWeek>, pick: (week: CrawlerWeek) => number) =>
		[...map.values()].reduce((total, week) => total + pick(week), 0);
	const errors = sum(current, (week) => week.errors);
	const hits = sum(current, (week) => week.hits);
	const previousHits = sum(previous, (week) => week.hits);
	const rate = hits ? errors / hits : 0;
	const previousRate = previousHits ? sum(previous, (week) => week.errors) / previousHits : 0;
	if (errors < t.errorMinHits || rate < t.errorMinRate || rate < previousRate * t.errorRiseFactor) return [];
	return [
		{
			kind: AlertKind.errorSpike,
			subject: "",
			severity: "warning",
			details: { errors, hits, rate: rounded(rate), previousRate: rounded(previousRate) },
		},
	];
}

function newSources(visits: Map<string, number>, earlier: Map<string, number>): DetectedAlert[] {
	return [...visits.entries()]
		.filter(([id, count]) => count >= ALERT_THRESHOLDS.newSourceMinVisits && !earlier.get(id))
		.map(([id, count]) => ({
			kind: AlertKind.newSource,
			subject: id,
			severity: "info" as const,
			details: { visits: count },
		}));
}

export interface AlertInput {
	/** Crawler rows of the last 7 days, and of the 7 days before. */
	current: CrawlerDailyRow[];
	previous: CrawlerDailyRow[];
	robots: RobotsReport;
	/** Visits from AI by assistant over the last 7 days, and over the 28 days before. */
	visits: Map<string, number>;
	earlierVisits: Map<string, number>;
}

export function detectAlerts(input: AlertInput): DetectedAlert[] {
	const current = byCrawler(input.current);
	const previous = byCrawler(input.previous);
	const firewall = firewallBlocks(current);
	return [
		...firewall,
		...robotsBlocks(input.robots, new Set(firewall.map((alert) => alert.subject))),
		...drops(current, previous),
		...errorSpike(current, previous),
		...newSources(input.visits, input.earlierVisits),
	];
}
