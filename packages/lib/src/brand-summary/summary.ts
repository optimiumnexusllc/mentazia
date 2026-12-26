/**
 * A brand's AI-visibility over one period, and how it moved against the period
 * before. Pure: the queries in `./queries` feed it, and the weekly digest, the
 * client report and the GEO badge all read from it, so they never disagree.
 */

export interface ModelStatRow {
	model: string;
	runs: number;
	mentioned: number;
	positive: number;
	neutral: number;
	negative: number;
	mixed: number;
	positionSum: number;
	positionedRuns: number;
}

export interface CompetitorRow {
	name: string;
	/** Runs that mentioned the competitor. */
	runs: number;
}

export interface DomainRow {
	domain: string;
	citations: number;
}

export interface PromptRow {
	promptId: string;
	value: string;
	runs: number;
	mentioned: number;
}

export interface PeriodStats {
	/** Inclusive start, exclusive end. */
	from: Date;
	to: Date;
	models: ModelStatRow[];
	/** The most named competitors, for display. */
	competitors: CompetitorRow[];
	/** Runs naming each competitor, summed over all of them, listed or not. */
	competitorRuns: number;
	domains: DomainRow[];
	prompts: PromptRow[];
}

export interface ModelSummary {
	model: string;
	runs: number;
	/** 0..1, null with no runs. */
	visibility: number | null;
}

export interface ShareOfVoiceEntry {
	name: string;
	/** Runs naming this entity over runs naming any tracked entity, 0..1. */
	share: number;
	runs: number;
	isBrand: boolean;
}

export interface SentimentSummary {
	positive: number;
	neutral: number;
	negative: number;
	mixed: number;
	/** Brand-mentioning runs the judge assessed. */
	assessed: number;
}

export interface PeriodSummary {
	from: Date;
	to: Date;
	runs: number;
	mentioned: number;
	visibility: number | null;
	averagePosition: number | null;
	sentiment: SentimentSummary;
	models: ModelSummary[];
	shareOfVoice: ShareOfVoiceEntry[];
	topDomains: DomainRow[];
	/** The prompts the brand is most often missing from, worst first. */
	gaps: Array<PromptRow & { visibility: number }>;
	/** The prompts the brand wins most, best first. */
	wins: Array<PromptRow & { visibility: number }>;
}

const ratio = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

export function summarizePeriod(stats: PeriodStats, brandName: string): PeriodSummary {
	let runs = 0;
	let mentioned = 0;
	let positionSum = 0;
	let positionedRuns = 0;
	const sentiment: SentimentSummary = { positive: 0, neutral: 0, negative: 0, mixed: 0, assessed: 0 };

	for (const row of stats.models) {
		runs += row.runs;
		mentioned += row.mentioned;
		positionSum += row.positionSum;
		positionedRuns += row.positionedRuns;
		sentiment.positive += row.positive;
		sentiment.neutral += row.neutral;
		sentiment.negative += row.negative;
		sentiment.mixed += row.mixed;
	}
	sentiment.assessed = sentiment.positive + sentiment.neutral + sentiment.negative + sentiment.mixed;

	const models = stats.models
		.filter((row) => row.runs > 0)
		.map((row) => ({ model: row.model, runs: row.runs, visibility: ratio(row.mentioned, row.runs) }))
		.sort((a, b) => (b.visibility ?? 0) - (a.visibility ?? 0) || b.runs - a.runs);

	const voices = [
		{ name: brandName, runs: mentioned, isBrand: true },
		...stats.competitors.filter((row) => row.runs > 0).map((row) => ({ ...row, isBrand: false })),
	];
	const voiceTotal = mentioned + stats.competitorRuns;
	const shareOfVoice = voices
		.map((entry) => ({ ...entry, share: voiceTotal > 0 ? entry.runs / voiceTotal : 0 }))
		.sort((a, b) => b.runs - a.runs || Number(b.isBrand) - Number(a.isBrand));

	const scored = stats.prompts
		.filter((row) => row.runs > 0)
		.map((row) => ({ ...row, visibility: row.mentioned / row.runs }));
	const gaps = scored
		.filter((row) => row.visibility < 0.5)
		.sort((a, b) => a.visibility - b.visibility || b.runs - a.runs)
		.slice(0, 5);
	const wins = scored
		.filter((row) => row.visibility >= 0.5)
		.sort((a, b) => b.visibility - a.visibility || b.runs - a.runs)
		.slice(0, 5);

	return {
		from: stats.from,
		to: stats.to,
		runs,
		mentioned,
		visibility: ratio(mentioned, runs),
		averagePosition: positionedRuns > 0 ? positionSum / positionedRuns : null,
		sentiment,
		models,
		shareOfVoice,
		topDomains: [...stats.domains].sort((a, b) => b.citations - a.citations).slice(0, 8),
		gaps,
		wins,
	};
}

export type AlertKind = "visibility-drop" | "visibility-rise" | "model-drop" | "overtaken" | "negative-rise";

export interface DigestAlert {
	kind: AlertKind;
	/** The model or competitor the alert is about, when it is about one. */
	subject?: string;
	/** In percentage points; positive is up. */
	delta: number;
}

export interface PeriodComparison {
	current: PeriodSummary;
	previous: PeriodSummary;
	/** Percentage points, null when either period has no runs. */
	visibilityDelta: number | null;
	/** Ranks; negative means the brand moved up the list. */
	positionDelta: number | null;
	modelDeltas: Array<{ model: string; current: number | null; previous: number | null; delta: number | null }>;
	alerts: DigestAlert[];
}

/** Thresholds, in percentage points, below which a move is noise rather than news. */
export const ALERT_THRESHOLDS = {
	visibility: 5,
	model: 10,
	negative: 10,
	/** A model needs this many runs in both periods before its move is reported. */
	minModelRuns: 5,
} as const;

const points = (value: number | null): number | null => (value === null ? null : Math.round(value * 1000) / 10);

function pointDelta(current: number | null, previous: number | null): number | null {
	if (current === null || previous === null) return null;
	return Math.round((current - previous) * 1000) / 10;
}

function modelAlerts(current: PeriodSummary, previous: PeriodSummary) {
	const previousByModel = new Map(previous.models.map((row) => [row.model, row]));
	const deltas: PeriodComparison["modelDeltas"] = [];
	const alerts: DigestAlert[] = [];
	for (const row of current.models) {
		const before = previousByModel.get(row.model);
		const delta = pointDelta(row.visibility, before?.visibility ?? null);
		deltas.push({ model: row.model, current: row.visibility, previous: before?.visibility ?? null, delta });
		const enoughRuns =
			row.runs >= ALERT_THRESHOLDS.minModelRuns && (before?.runs ?? 0) >= ALERT_THRESHOLDS.minModelRuns;
		if (delta !== null && enoughRuns && delta <= -ALERT_THRESHOLDS.model) {
			alerts.push({ kind: "model-drop", subject: row.model, delta });
		}
	}
	return { deltas, alerts };
}

function overtakenAlerts(current: PeriodSummary, previous: PeriodSummary): DigestAlert[] {
	const brandNow = current.shareOfVoice.find((entry) => entry.isBrand);
	const brandBefore = previous.shareOfVoice.find((entry) => entry.isBrand);
	// Without a previous period there is no "before" to have been ahead in.
	if (!brandNow || !brandBefore || previous.runs === 0) return [];
	const beforeByName = new Map(previous.shareOfVoice.map((entry) => [entry.name, entry]));
	const alerts: DigestAlert[] = [];
	for (const entry of current.shareOfVoice) {
		if (entry.isBrand) continue;
		const before = beforeByName.get(entry.name);
		const aheadNow = entry.runs > brandNow.runs;
		const aheadBefore = before ? before.runs > brandBefore.runs : false;
		if (aheadNow && !aheadBefore) {
			alerts.push({ kind: "overtaken", subject: entry.name, delta: pointDelta(entry.share, brandNow.share) ?? 0 });
		}
	}
	return alerts.slice(0, 2);
}

function negativeShare(summary: PeriodSummary): number | null {
	return ratio(summary.sentiment.negative, summary.sentiment.assessed);
}

export function comparePeriods(current: PeriodSummary, previous: PeriodSummary): PeriodComparison {
	const visibilityDelta = pointDelta(current.visibility, previous.visibility);
	const positionDelta =
		current.averagePosition !== null && previous.averagePosition !== null
			? Math.round((current.averagePosition - previous.averagePosition) * 10) / 10
			: null;

	const alerts: DigestAlert[] = [];
	if (visibilityDelta !== null && visibilityDelta <= -ALERT_THRESHOLDS.visibility) {
		alerts.push({ kind: "visibility-drop", delta: visibilityDelta });
	} else if (visibilityDelta !== null && visibilityDelta >= ALERT_THRESHOLDS.visibility) {
		alerts.push({ kind: "visibility-rise", delta: visibilityDelta });
	}

	const models = modelAlerts(current, previous);
	alerts.push(...models.alerts, ...overtakenAlerts(current, previous));

	const negativeDelta = pointDelta(negativeShare(current), negativeShare(previous));
	if (negativeDelta !== null && negativeDelta >= ALERT_THRESHOLDS.negative) {
		alerts.push({ kind: "negative-rise", delta: negativeDelta });
	}

	return { current, previous, visibilityDelta, positionDelta, modelDeltas: models.deltas, alerts };
}

/** Rounded percent for display, e.g. 0.4234 -> 42. */
export function percent(value: number | null): number | null {
	const pts = points(value);
	return pts === null ? null : Math.round(pts);
}

/**
 * One 0-100 number for the badge and the report cover: how ready the site is
 * for AI crawlers (the technical audit) and how often AI actually recommends the
 * brand. Visibility weighs more because it is the outcome; a missing half falls
 * back to the other alone.
 */
export function geoScore(input: { auditScore: number | null; visibility: number | null }): number | null {
	const { auditScore, visibility } = input;
	// 60 % visibility is already category-leading, so it maps to full marks.
	const visibilityScore = visibility === null ? null : Math.min(100, (visibility / 0.6) * 100);
	if (auditScore === null && visibilityScore === null) return null;
	if (auditScore === null) return Math.round(visibilityScore as number);
	if (visibilityScore === null) return Math.round(auditScore);
	return Math.round(auditScore * 0.4 + visibilityScore * 0.6);
}

/** The same bands as the site audit, so one grade reads the same everywhere. */
export { gradeFor as geoGrade } from "../site-audit/audit";
