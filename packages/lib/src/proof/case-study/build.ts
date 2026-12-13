/**
 * A before/after case study from a brand's own measurements. Pure: the loader supplies the numbers, this decides
 * what can honestly be said about them. A figure that was not measured over both periods is left out rather than
 * shown as zero, the engines and questions compared are the ones measured in both periods, and a study whose data
 * is too thin says so and cannot be published.
 */

import { type Cluster, clusteredInterval, type Interval, pairedClusterPValue } from "./stats";

export type Localized = { fr: string; en: string };
export type CaseStudyNamingInput = { naming: "named" | "anonymized"; anonymizedLabel: string | null };

export interface Window {
	from: Date;
	to: Date;
}

export interface ModelWindowRow {
	/** The tracked question the answers are to. */
	prompt: string;
	model: string;
	runs: number;
	mentioned: number;
	positionSum: number;
	positionedRuns: number;
}

export interface EngineCount {
	prompt: string;
	model: string;
	count: number;
}

export interface BeforeAfter<T = number> {
	before: T;
	after: T;
}

export interface CaseStudyInput {
	brand: { name: string; website: string };
	consent: CaseStudyNamingInput;
	windows: { before: Window; after: Window };
	pivot: { date: Date; source: "kit" | "apply" | "manual" };
	models: BeforeAfter<ModelWindowRow[]>;
	/** Answers naming each tracked competitor, per engine. */
	competitorMentions: BeforeAfter<EngineCount[]>;
	/** Citations of the brand's own site, per engine. */
	ownCitations: BeforeAfter<EngineCount[]>;
	weekly: Array<{ week: string; prompt: string; model: string; runs: number; mentioned: number }>;
	/** Null when the measure did not cover both periods. */
	traffic: {
		visits: BeforeAfter | null;
		conversions: BeforeAfter | null;
		ga4Sessions: BeforeAfter | null;
		ga4KeyEvents: BeforeAfter | null;
	};
	actions: Array<{ date: Date; title: Localized; channel: string }>;
	now: Date;
}

export type MetricUnit = "percent" | "count" | "position" | "per100";

export interface CaseStudyMetric {
	key: string;
	label: Localized;
	unit: MetricUnit;
	before: number;
	after: number;
	/** 95% intervals, for rates measured on answers. */
	interval?: BeforeAfter<Interval>;
	/** Two-sided p-value of the change; under 0.05 the change is called significant. */
	pValue?: number | null;
	/** Answers or days behind each value. */
	sample: BeforeAfter;
	source: Localized;
}

export interface CaseStudyData {
	version: 1;
	displayName: string;
	naming: "named" | "anonymized";
	website: string | null;
	periods: {
		before: { from: string; to: string };
		after: { from: string; to: string };
		pivot: string;
		pivotSource: string;
	};
	engines: string[];
	excludedEngines: string[];
	/** Questions measured in both periods; the only ones compared. Absent on studies built before it was kept. */
	prompts?: number;
	metrics: CaseStudyMetric[];
	weekly: Array<{ week: string; runs: number; visibility: number; low: number; high: number }>;
	actions: Array<{ date: string; title: Localized; channel: string }>;
	headline: Localized;
	summary: Localized[];
	sufficient: boolean;
	insufficientReasons: Localized[];
	generatedAt: string;
}

export const DEFAULT_WINDOW_DAYS = 28;
export const MIN_WINDOW_DAYS = 14;
export const MAX_WINDOW_DAYS = 90;

/** Answers per period below which a rate is too noisy to report. */
export const MIN_RUNS_PER_PERIOD = 60;
/** Questions measured in both periods below which a change cannot be told from one question's luck. */
export const MIN_PROMPTS = 5;
/** Weekly points below this many answers are left off the chart. */
const MIN_WEEKLY_RUNS = 10;
const SIGNIFICANCE = 0.05;
const PERCENT = 100;

const day = (date: Date) => date.toISOString().slice(0, 10);
const countOn = (rows: readonly EngineCount[], scope: Scope) =>
	rows.reduce((total, row) => total + (inScope(row, scope) ? row.count : 0), 0);
const sum = (rows: readonly ModelWindowRow[], key: keyof Omit<ModelWindowRow, "model" | "prompt">) =>
	rows.reduce((total, row) => total + row[key], 0);

interface Scope {
	engines: ReadonlySet<string>;
	prompts: ReadonlySet<string>;
}

const inScope = (row: { prompt: string; model: string }, scope: Scope) =>
	scope.engines.has(row.model) && scope.prompts.has(row.prompt);

function commonEngines(models: BeforeAfter<ModelWindowRow[]>): { common: string[]; excluded: string[] } {
	const before = new Set(models.before.filter((row) => row.runs > 0).map((row) => row.model));
	const after = new Set(models.after.filter((row) => row.runs > 0).map((row) => row.model));
	const common = [...before].filter((model) => after.has(model)).sort();
	const excluded = [...new Set([...before, ...after])].filter((model) => !common.includes(model)).sort();
	return { common, excluded };
}

/** Questions answered on the compared engines in both periods: a question added or dropped in between would change the mix. */
function commonPrompts(models: BeforeAfter<ModelWindowRow[]>, engines: ReadonlySet<string>): Set<string> {
	const asked = (rows: ModelWindowRow[]) =>
		new Set(rows.filter((row) => row.runs > 0 && engines.has(row.model)).map((row) => row.prompt));
	const before = asked(models.before);
	return new Set([...asked(models.after)].filter((prompt) => before.has(prompt)));
}

/** One cluster per question, in the same order for both periods. */
function clustersByPrompt(rows: readonly ModelWindowRow[], prompts: readonly string[]): Cluster[] {
	const byPrompt = new Map<string, Cluster>(prompts.map((prompt) => [prompt, { successes: 0, trials: 0 }]));
	for (const row of rows) {
		const cluster = byPrompt.get(row.prompt);
		if (!cluster) continue;
		cluster.successes += row.mentioned;
		cluster.trials += row.runs;
	}
	return prompts.map((prompt) => byPrompt.get(prompt) as Cluster);
}

function points(value: number): string {
	const rounded = Math.round(value * 10) / 10;
	return `${rounded > 0 ? "+" : ""}${rounded.toLocaleString("fr-FR")}`;
}

function pct(value: number): string {
	return `${(Math.round(value * 1000) / 10).toLocaleString("fr-FR")} %`;
}

function pctEn(value: number): string {
	return `${Math.round(value * 1000) / 10}%`;
}

function visibilityMetric(
	before: ModelWindowRow[],
	after: ModelWindowRow[],
	engines: number,
	prompts: readonly string[],
): CaseStudyMetric {
	const b = { successes: sum(before, "mentioned"), trials: sum(before, "runs") };
	const a = { successes: sum(after, "mentioned"), trials: sum(after, "runs") };
	const clusters = { before: clustersByPrompt(before, prompts), after: clustersByPrompt(after, prompts) };
	return {
		key: "visibility",
		label: { fr: "Visibilité dans les réponses IA", en: "Visibility in AI Answers" },
		unit: "percent",
		before: b.trials > 0 ? b.successes / b.trials : 0,
		after: a.trials > 0 ? a.successes / a.trials : 0,
		interval: {
			before: clusteredInterval(clusters.before) ?? { low: 0, high: 0 },
			after: clusteredInterval(clusters.after) ?? { low: 0, high: 0 },
		},
		pValue: pairedClusterPValue(clusters.before, clusters.after),
		sample: { before: b.trials, after: a.trials },
		source: {
			fr: `Relevés Mentazia : part des réponses de ${engines} moteur(s) IA qui citent la marque, sur les ${prompts.length} questions suivies sur les deux périodes qui ne la nomment pas.`,
			en: `Mentazia readings: share of answers from ${engines} AI engine(s) that mention the brand, on the ${prompts.length} tracked questions read in both periods that do not name it.`,
		},
	};
}

function shareOfVoiceMetric(
	input: CaseStudyInput,
	scope: Scope,
	before: ModelWindowRow[],
	after: ModelWindowRow[],
): CaseStudyMetric | null {
	const brand = { before: sum(before, "mentioned"), after: sum(after, "mentioned") };
	const competitors = {
		before: countOn(input.competitorMentions.before, scope),
		after: countOn(input.competitorMentions.after, scope),
	};
	const total = { before: brand.before + competitors.before, after: brand.after + competitors.after };
	if (total.before === 0 || total.after === 0 || competitors.before + competitors.after === 0) return null;
	return {
		key: "share-of-voice",
		label: { fr: "Part de voix face aux concurrents", en: "Share of Voice Against Competitors" },
		unit: "percent",
		before: brand.before / total.before,
		after: brand.after / total.after,
		sample: total,
		source: {
			fr: "Relevés Mentazia : mentions de la marque sur l’ensemble des mentions de la marque et de ses concurrents suivis.",
			en: "Mentazia readings: brand mentions over all mentions of the brand and its tracked competitors.",
		},
	};
}

function positionMetric(before: ModelWindowRow[], after: ModelWindowRow[]): CaseStudyMetric | null {
	const b = sum(before, "positionedRuns");
	const a = sum(after, "positionedRuns");
	if (b === 0 || a === 0) return null;
	return {
		key: "position",
		label: { fr: "Rang moyen quand la marque est citée", en: "Average Rank When Mentioned" },
		unit: "position",
		before: sum(before, "positionSum") / b,
		after: sum(after, "positionSum") / a,
		sample: { before: b, after: a },
		source: {
			fr: "Relevés Mentazia : ordre d’apparition de la marque parmi les marques citées (1 = citée en premier).",
			en: "Mentazia readings: the brand's order among the brands an answer names (1 = named first).",
		},
	};
}

function citationsMetric(
	input: CaseStudyInput,
	scope: Scope,
	before: ModelWindowRow[],
	after: ModelWindowRow[],
): CaseStudyMetric | null {
	const runs = { before: sum(before, "runs"), after: sum(after, "runs") };
	const cited = {
		before: countOn(input.ownCitations.before, scope),
		after: countOn(input.ownCitations.after, scope),
	};
	if (runs.before === 0 || runs.after === 0 || cited.before + cited.after === 0) return null;
	return {
		key: "citations",
		label: { fr: "Citations du site de la marque", en: "Citations of the Brand's Site" },
		unit: "per100",
		before: (cited.before / runs.before) * PERCENT,
		after: (cited.after / runs.after) * PERCENT,
		sample: runs,
		source: {
			fr: "Relevés Mentazia : liens vers le site de la marque parmi les sources des réponses, pour 100 réponses.",
			en: "Mentazia readings: links to the brand's site among answer sources, per 100 answers.",
		},
	};
}

function trafficMetrics(input: CaseStudyInput): CaseStudyMetric[] {
	const days = {
		before: Math.round((input.windows.before.to.getTime() - input.windows.before.from.getTime()) / 86_400_000),
		after: Math.round((input.windows.after.to.getTime() - input.windows.after.from.getTime()) / 86_400_000),
	};
	const defs: Array<{ key: keyof CaseStudyInput["traffic"]; label: Localized; source: Localized }> = [
		{
			key: "visits",
			label: { fr: "Visites venues d’un assistant IA", en: "Visits From AI Assistants" },
			source: {
				fr: "Collecte Mentazia sur le site de la marque (script, extension ou journaux serveur).",
				en: "Mentazia collection on the brand's site (script, plugin or server logs).",
			},
		},
		{
			key: "conversions",
			label: { fr: "Conversions après une visite IA", en: "Conversions After an AI Visit" },
			source: {
				fr: "Collecte Mentazia : conversions déclarées par le site.",
				en: "Mentazia collection: conversions the site reports.",
			},
		},
		{
			key: "ga4Sessions",
			label: { fr: "Sessions IA dans Google Analytics", en: "AI Sessions in Google Analytics" },
			source: {
				fr: "Google Analytics 4 de la marque : sessions dont la source est un assistant IA.",
				en: "The brand's Google Analytics 4: sessions whose source is an AI assistant.",
			},
		},
		{
			key: "ga4KeyEvents",
			label: { fr: "Événements clés après une session IA (GA4)", en: "Key Events After an AI Session (GA4)" },
			source: {
				fr: "Google Analytics 4 de la marque : événements clés de ces sessions.",
				en: "The brand's Google Analytics 4: key events of those sessions.",
			},
		},
	];
	return defs.flatMap(({ key, label, source }) => {
		const value = input.traffic[key];
		if (!value || value.before + value.after === 0) return [];
		return [{ key, label, unit: "count" as const, before: value.before, after: value.after, sample: days, source }];
	});
}

function weeklySeries(input: CaseStudyInput, scope: Scope): CaseStudyData["weekly"] {
	const byWeek = new Map<string, Map<string, Cluster>>();
	for (const row of input.weekly) {
		if (!inScope(row, scope)) continue;
		const week = byWeek.get(row.week) ?? new Map<string, Cluster>();
		const cluster = week.get(row.prompt) ?? { successes: 0, trials: 0 };
		cluster.successes += row.mentioned;
		cluster.trials += row.runs;
		week.set(row.prompt, cluster);
		byWeek.set(row.week, week);
	}
	return [...byWeek.entries()]
		.map(([week, clusters]) => {
			const list = [...clusters.values()];
			const runs = list.reduce((total, cluster) => total + cluster.trials, 0);
			const mentioned = list.reduce((total, cluster) => total + cluster.successes, 0);
			return { week, runs, mentioned, list };
		})
		.filter((entry) => entry.runs >= MIN_WEEKLY_RUNS)
		.sort((a, b) => a.week.localeCompare(b.week))
		.map(({ week, runs, mentioned, list }) => {
			const interval = clusteredInterval(list) ?? { low: 0, high: 0 };
			return { week, runs, visibility: mentioned / runs, ...interval };
		});
}

function insufficiency(
	input: CaseStudyInput,
	visibility: CaseStudyMetric,
	engines: string[],
	prompts: number,
): Localized[] {
	const reasons: Localized[] = [];
	if (engines.length === 0) {
		reasons.push({
			fr: "Aucun moteur IA n’a été suivi sur les deux périodes : rien n’est comparable.",
			en: "No AI engine was tracked over both periods: nothing is comparable.",
		});
	} else if (prompts < MIN_PROMPTS) {
		reasons.push({
			fr: `Seulement ${prompts} question(s) suivie(s) sur les deux périodes (minimum ${MIN_PROMPTS}).`,
			en: `Only ${prompts} question(s) tracked over both periods (minimum ${MIN_PROMPTS}).`,
		});
	}
	for (const period of ["before", "after"] as const) {
		if (visibility.sample[period] < MIN_RUNS_PER_PERIOD) {
			const n = visibility.sample[period];
			reasons.push(
				period === "before"
					? {
							fr: `Seulement ${n} réponses IA relevées avant la première action (minimum ${MIN_RUNS_PER_PERIOD}).`,
							en: `Only ${n} AI answers read before the first action (minimum ${MIN_RUNS_PER_PERIOD}).`,
						}
					: {
							fr: `Seulement ${n} réponses IA relevées sur la période « après » (minimum ${MIN_RUNS_PER_PERIOD}).`,
							en: `Only ${n} AI answers read in the “after” period (minimum ${MIN_RUNS_PER_PERIOD}).`,
						},
			);
		}
	}
	if (input.windows.after.from < input.pivot.date) {
		reasons.push({
			fr: "La période « après » commence avant la première action : attendez qu’assez de jours se soient écoulés.",
			en: "The “after” period starts before the first action: wait until enough days have passed.",
		});
	}
	return reasons;
}

function headline(name: string, visibility: CaseStudyMetric, sufficient: boolean): Localized {
	const delta = (visibility.after - visibility.before) * PERCENT;
	if (!sufficient) {
		return { fr: `${name} : données encore insuffisantes`, en: `${name}: not enough data yet` };
	}
	if (visibility.pValue !== null && visibility.pValue !== undefined && visibility.pValue < SIGNIFICANCE && delta > 0) {
		return {
			fr: `${name} : ${points(delta)} points de visibilité dans les réponses IA`,
			en: `${name}: ${delta > 0 ? "+" : ""}${Math.round(delta * 10) / 10} points of visibility in AI answers`,
		};
	}
	return {
		fr: `${name} : visibilité dans les réponses IA avant et après le plan d’action`,
		en: `${name}: visibility in AI answers before and after the action plan`,
	};
}

function summary(name: string | null, visibility: CaseStudyMetric, actions: number, sufficient: boolean): Localized[] {
	const lines: Localized[] = [
		{
			fr: `${actions} action(s) du Kit GEO appliquée(s) entre les deux périodes.`,
			en: `${actions} GEO Kit action(s) applied between the two periods.`,
		},
	];
	if (!sufficient) return lines;
	lines.unshift({
		fr: `La visibilité ${name ? `de ${name}` : "de la marque"} est passée de ${pct(visibility.before)} à ${pct(visibility.after)} des réponses IA (${visibility.sample.before} puis ${visibility.sample.after} réponses relevées).`,
		en: `${name ? `${name}'s` : "The brand's"} visibility went from ${pctEn(visibility.before)} to ${pctEn(visibility.after)} of AI answers (${visibility.sample.before} then ${visibility.sample.after} answers read).`,
	});
	const significant = visibility.pValue !== null && visibility.pValue !== undefined && visibility.pValue < SIGNIFICANCE;
	lines.splice(
		1,
		0,
		significant
			? {
					fr: "L’écart dépasse la variation naturelle des réponses IA (test à 95 %, question par question).",
					en: "The change exceeds the natural variation of AI answers (95% test, question by question).",
				}
			: {
					fr: "L’écart reste dans la variation naturelle des réponses IA (test à 95 %, question par question) : il ne peut pas être attribué avec certitude aux actions.",
					en: "The change stays within the natural variation of AI answers (95% test, question by question): it cannot be attributed to the actions with confidence.",
				},
	);
	return lines;
}

export function displayNameFor(brandName: string, consent: CaseStudyNamingInput): string {
	if (consent.naming === "named") return brandName;
	return consent.anonymizedLabel?.trim() || "Une marque cliente de Mentazia";
}

export function buildCaseStudy(input: CaseStudyInput): CaseStudyData {
	const { common, excluded } = commonEngines(input.models);
	const engines = new Set(common);
	const prompts = commonPrompts(input.models, engines);
	const scope: Scope = { engines, prompts };
	const before = input.models.before.filter((row) => inScope(row, scope));
	const after = input.models.after.filter((row) => inScope(row, scope));
	const name = displayNameFor(input.brand.name, input.consent);
	const visibility = visibilityMetric(before, after, common.length, [...prompts].sort());
	const reasons = insufficiency(input, visibility, common, prompts.size);
	const sufficient = reasons.length === 0;
	const metrics = sufficient
		? [
				visibility,
				...[
					shareOfVoiceMetric(input, scope, before, after),
					positionMetric(before, after),
					citationsMetric(input, scope, before, after),
				].filter((metric): metric is CaseStudyMetric => metric !== null),
				...trafficMetrics(input),
			]
		: [];
	const actions = input.actions
		.filter((action) => action.date >= input.windows.before.from && action.date <= input.windows.after.to)
		.sort((a, b) => a.date.getTime() - b.date.getTime())
		.map((action) => ({ date: day(action.date), title: action.title, channel: action.channel }));
	return {
		version: 1,
		displayName: name,
		naming: input.consent.naming,
		website: input.consent.naming === "named" ? input.brand.website : null,
		periods: {
			before: { from: day(input.windows.before.from), to: day(input.windows.before.to) },
			after: { from: day(input.windows.after.from), to: day(input.windows.after.to) },
			pivot: day(input.pivot.date),
			pivotSource: input.pivot.source,
		},
		engines: common,
		excludedEngines: excluded,
		prompts: prompts.size,
		metrics,
		weekly: sufficient ? weeklySeries(input, scope) : [],
		actions,
		headline: headline(name, visibility, sufficient),
		summary: summary(input.consent.naming === "named" ? name : null, visibility, actions.length, sufficient),
		sufficient,
		insufficientReasons: reasons,
		generatedAt: input.now.toISOString(),
	};
}
