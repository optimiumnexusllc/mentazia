/**
 * The brand's topic map: its tracked prompts, keywords and the questions people
 * really ask, grouped into topics, each with an estimated monthly demand in the
 * brand's market, its prompt types, its trend and the brand's share of voice.
 */

import { and, eq, notInArray, sql } from "drizzle-orm";
import { extractKeywords, keywordSafe, looksLikeQuestion, words } from "../content/keywords";
import { type BrandMarket, brandMarket } from "../content/market";
import { promptVisibility } from "../content/signals";
import type { KeywordVolume } from "../content/volumes";
import { db } from "../db/db";
import { brandKeywords, prompts } from "../db/schema";
import { promptDemand } from "../db/schema-content";
import { type DemandEstimate, type DemandPromptType, demandTopics } from "../db/schema-demand";
import { brandContext } from "../search-engines/brand-context";
import { dataForSeoConfigured } from "../search-engines/dataforseo";
import { paidCall, saveDemandState } from "./budget";
import { type PromptType, promptTypeOf } from "./classify";
import { type Cluster, clusterTexts } from "./cluster";
import { DFS_PRICES, fetchKeywordMentions, MENTIONS_LIMIT, type MentionQuestion } from "./dfs";
import {
	calibrateRatio,
	estimateDemand,
	type Ratio,
	readTrend,
	shareOf,
	sumTrends,
	type TopicReadings,
} from "./estimate";
import { type RealQuery, realQueries } from "./sources";
import { budgetedVolumes } from "./volumes";

const DAY_MS = 86_400_000;
const VISIBILITY_DAYS = 30;
/** Keywords sent for volumes per topic: its strongest members. */
const KEYWORDS_PER_TOPIC = 8;
const QUESTIONS_PER_TOPIC = 12;
const EXAMPLES_PER_TYPE = 3;
/** Topics sized through LLM Mentions when DataForSEO's AI volume misses them. */
const MENTION_TOPICS = 5;
const HUNDRED = 100;
const hundredths = (value: number) => Math.round(value * HUNDRED) / HUNDRED;
/** Smoothing of prompt-type shares, so one heavy keyword doesn't take a topic's whole demand. */
const TYPE_PRIOR = 1;

export type MemberOrigin = RealQuery["origin"] | "prompt" | "keyword";

export interface Member {
	text: string;
	/** What volumes are asked for: the query itself when people typed it, the prompt's keyword otherwise. */
	keyword: string;
	origin: MemberOrigin;
	/** Monthly impressions or searches when the origin measures them. */
	monthly: number;
	promptId?: string;
}

export function keywordFor(text: string, typed: boolean): string {
	return typed ? keywordSafe(text) : (extractKeywords(text)[0] ?? keywordSafe(text));
}

export interface Visibility {
	runs: number;
	brandRuns: number;
	competitors: Map<string, number>;
}

export interface TopicInputs {
	cluster: Cluster;
	members: Member[];
	volumes: ReadonlyMap<string, KeywordVolume>;
	ratio: Ratio;
	mentions?: MentionQuestion[];
	visibility?: Visibility;
}

export interface TopicValues {
	key: string;
	label: string;
	core: string[];
	keywords: string[];
	questions: string[];
	trackedPrompts: { promptId: string; value: string }[];
	estimate: DemandEstimate | null;
	promptTypes: DemandPromptType[];
	trend: { year: number; month: number; volume: number | null }[];
	trendDirection: string | null;
	trendChange: number | null;
	peakMonths: number[];
	brandShare: number | null;
	shareOfVoice: number | null;
	leader: string | null;
	leaderShare: number | null;
	runs: number;
}

function strongestKeywords(members: readonly Member[], volumes: ReadonlyMap<string, KeywordVolume>): string[] {
	const weightOf = (keyword: string) => {
		const volume = volumes.get(keyword);
		return volume?.aiVolume ?? volume?.googleVolume ?? -1;
	};
	return [...new Set(members.map((member) => member.keyword).filter(Boolean))]
		.sort((a, b) => weightOf(b) - weightOf(a) || a.localeCompare(b))
		.slice(0, KEYWORDS_PER_TOPIC);
}

function readingsOf(inputs: TopicInputs, keywords: readonly string[]): TopicReadings {
	const fromVolumes = (pick: (volume: KeywordVolume) => number | null) =>
		keywords.map((keyword) => {
			const volume = inputs.volumes.get(keyword);
			return { keyword, volume: volume ? pick(volume) : null };
		});
	const impressions = (origin: MemberOrigin) =>
		inputs.members
			.filter((member) => member.origin === origin && member.monthly > 0)
			.map((member) => ({ keyword: member.text, volume: member.monthly }));
	return {
		ai: fromVolumes((volume) => volume.aiVolume),
		google: fromVolumes((volume) => volume.googleVolume),
		mentions: (inputs.mentions ?? []).map((question) => ({ keyword: question.question, volume: question.aiVolume })),
		searchConsole: impressions("search-console"),
		bing: impressions("bing"),
	};
}

/** Shares of the topic's demand per prompt type, from its members' volumes, smoothed. */
export function promptTypeShares(
	members: readonly Member[],
	volumes: ReadonlyMap<string, KeywordVolume>,
): { type: PromptType; share: number; examples: string[] }[] {
	const groups = members.reduce((found, member) => {
		const type = promptTypeOf(member.text);
		const volume = volumes.get(member.keyword);
		const weight = Math.max(0, volume?.aiVolume ?? volume?.googleVolume ?? member.monthly ?? 0);
		const group = found.get(type) ?? { weight: 0, examples: [] as string[] };
		return found.set(type, { weight: group.weight + weight, examples: [...group.examples, member.text] });
	}, new Map<PromptType, { weight: number; examples: string[] }>());
	const total = [...groups.values()].reduce((sum, group) => sum + group.weight + TYPE_PRIOR, 0);
	if (total === 0) return [];
	return [...groups]
		.map(([type, group]) => ({
			type,
			share: (group.weight + TYPE_PRIOR) / total,
			examples: group.examples.slice(0, EXAMPLES_PER_TYPE),
		}))
		.sort((a, b) => b.share - a.share || a.type.localeCompare(b.type));
}

function trendOf(keywords: readonly string[], volumes: ReadonlyMap<string, KeywordVolume>) {
	const found = keywords.map((keyword) => volumes.get(keyword)).filter((volume) => volume !== undefined);
	const ai = found.map((volume) => volume.aiTrend).filter((trend) => trend.length > 0);
	const google = found.map((volume) => volume.googleTrend).filter((trend) => trend.length > 0);
	return sumTrends(ai.length >= google.length && ai.length > 0 ? ai : google);
}

function visibilityValues(visibility: Visibility | undefined) {
	if (!visibility || visibility.runs === 0) {
		return { brandShare: null, shareOfVoice: null, leader: null, leaderShare: null, runs: 0 };
	}
	const rivals = [...visibility.competitors].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
	const named = visibility.brandRuns + rivals.reduce((sum, [, runs]) => sum + runs, 0);
	const [leader] = rivals;
	return {
		brandShare: visibility.brandRuns / visibility.runs,
		shareOfVoice: named === 0 ? null : visibility.brandRuns / named,
		leader: leader?.[0] ?? null,
		leaderShare: leader ? leader[1] / visibility.runs : null,
		runs: visibility.runs,
	};
}

/** Everything a topic shows, from its members and the readings gathered for them. */
export function topicFromCluster(inputs: TopicInputs): TopicValues {
	const keywords = strongestKeywords(inputs.members, inputs.volumes);
	const estimate = estimateDemand(readingsOf(inputs, keywords), inputs.ratio);
	const shares = promptTypeShares(inputs.members, inputs.volumes);
	const trend = trendOf(keywords, inputs.volumes);
	const reading = readTrend(trend);
	return {
		key: inputs.cluster.key,
		label: inputs.cluster.label,
		core: inputs.cluster.core,
		keywords,
		questions: [
			...new Set(
				inputs.members
					.filter((member) => member.origin !== "keyword" && looksLikeQuestion(member.text))
					.map((member) => member.text),
			),
		].slice(0, QUESTIONS_PER_TOPIC),
		trackedPrompts: inputs.members
			.filter((member) => member.promptId)
			.map((member) => ({ promptId: member.promptId as string, value: member.text })),
		estimate,
		promptTypes: shares.map((entry) => ({
			...entry,
			...(estimate ? shareOf(estimate, entry.share) : { low: 0, mid: 0, high: 0 }),
			share: hundredths(entry.share),
		})),
		trend,
		trendDirection: reading.direction,
		trendChange: reading.change,
		peakMonths: reading.peakMonths,
		...visibilityValues(inputs.visibility),
	};
}

async function trackedMembers(brandId: string): Promise<Member[]> {
	const [rows, keywords] = await Promise.all([
		db
			.select({ id: prompts.id, value: prompts.value, demand: promptDemand.keywords })
			.from(prompts)
			.leftJoin(promptDemand, eq(promptDemand.promptId, prompts.id))
			.where(and(eq(prompts.brandId, brandId), eq(prompts.enabled, true))),
		db.select({ keyword: brandKeywords.keyword }).from(brandKeywords).where(eq(brandKeywords.brandId, brandId)),
	]);
	return [
		...rows.map((row) => ({
			text: row.value,
			keyword: row.demand?.[0] ?? keywordFor(row.value, false),
			origin: "prompt" as const,
			monthly: 0,
			promptId: row.id,
		})),
		...keywords.map((row) => ({
			text: row.keyword,
			keyword: keywordFor(row.keyword, true),
			origin: "keyword" as const,
			monthly: 0,
		})),
	];
}

function membersOf(cluster: Cluster, all: readonly Member[]): Member[] {
	const texts = new Set(cluster.items.map((item) => item.text));
	return all.filter((member) => texts.has(member.text));
}

async function visibilityByPrompt(brandId: string, now: Date): Promise<Map<string, Visibility>> {
	const rows = await promptVisibility(brandId, new Date(now.getTime() - VISIBILITY_DAYS * DAY_MS));
	return new Map(
		rows.map((row) => [
			row.promptId,
			{
				runs: row.runs,
				brandRuns: row.brandRuns,
				competitors: new Map(row.competitors.map((rival) => [rival.name, rival.runs])),
			},
		]),
	);
}

function topicVisibility(
	members: readonly Member[],
	byPrompt: ReadonlyMap<string, Visibility>,
): Visibility | undefined {
	const found = members
		.map((member) => (member.promptId ? byPrompt.get(member.promptId) : undefined))
		.filter((v) => v !== undefined);
	if (found.length === 0) return undefined;
	return found.reduce(
		(total, entry) => ({
			runs: total.runs + entry.runs,
			brandRuns: total.brandRuns + entry.brandRuns,
			competitors: [...entry.competitors].reduce(
				(map, [name, runs]) => map.set(name, (map.get(name) ?? 0) + runs),
				new Map(total.competitors),
			),
		}),
		{ runs: 0, brandRuns: 0, competitors: new Map<string, number>() },
	);
}

/** Every member once: a text seen from several sources keeps the strongest reading and a tracked prompt's id. */
export function mergeMembers(members: readonly Member[]): Member[] {
	const byText = members.reduce((found, member) => {
		const key = words(member.text).join(" ");
		const known = found.get(key);
		if (!known) return found.set(key, member);
		const promptId = known.promptId ?? member.promptId;
		const keep = member.monthly > known.monthly ? member : known;
		return found.set(key, { ...keep, ...(promptId ? { promptId } : {}) });
	}, new Map<string, Member>());
	return [...byText.values()];
}

async function mentionsFor(
	brandId: string,
	topics: readonly { cluster: Cluster; keywords: string[] }[],
	volumes: ReadonlyMap<string, KeywordVolume>,
	place: BrandMarket,
	options: { fetcher?: typeof fetch; now: Date },
): Promise<{ found: Map<string, MentionQuestion[]>; costUsd: number }> {
	const found = new Map<string, MentionQuestion[]>();
	let costUsd = 0;
	if (!dataForSeoConfigured()) return { found, costUsd };
	const missing = topics
		.filter((topic) => topic.keywords.every((keyword) => volumes.get(keyword)?.aiVolume == null))
		.slice(0, MENTION_TOPICS);
	for (const topic of missing) {
		const seed = topic.keywords[0];
		if (!seed) continue;
		const outcome = await paidCall({
			brandId,
			key: `mentions-keyword:${place.market.location}:${place.language}:${seed}`,
			costUsd: DFS_PRICES.mentions(MENTIONS_LIMIT),
			now: options.now,
			call: () => fetchKeywordMentions(seed, place, options.fetcher),
		});
		if (!outcome.ok && outcome.code === "budget") break;
		if (outcome.ok) {
			found.set(topic.cluster.key, outcome.value);
			costUsd += outcome.costUsd;
		}
	}
	return { found, costUsd };
}

export interface TopicsRefresh {
	topics: number;
	costUsd: number;
	notes: string[];
	sources: string[];
}

/** Rebuilds the brand's topics; idempotent: run twice, the same topics (by key) are updated in place. */
export async function refreshTopics(
	brandId: string,
	options: { fetcher?: typeof fetch; now?: Date } = {},
): Promise<TopicsRefresh> {
	const now = options.now ?? new Date();
	const [context, place, tracked, real, byPrompt] = await Promise.all([
		brandContext(brandId),
		brandMarket(brandId),
		trackedMembers(brandId),
		realQueries(brandId, { now, fetcher: options.fetcher }),
		visibilityByPrompt(brandId, now),
	]);
	const members = mergeMembers([
		...tracked,
		...real.queries.map((row) => ({
			text: row.query,
			keyword: keywordFor(row.query, row.origin !== "people-also-ask"),
			origin: row.origin,
			monthly: row.origin === "fanout" ? 0 : row.monthly,
		})),
	]);
	const clusters = clusterTexts(
		members.map((member) => ({ text: member.text, weight: member.monthly + (member.promptId ? 1 : 0) })),
		context.terms,
	);
	const grouped = clusters.map((cluster) => ({ cluster, members: membersOf(cluster, members) }));
	const allKeywords = grouped.flatMap((group) => group.members.map((member) => member.keyword));
	const volumes = await budgetedVolumes(brandId, allKeywords, place, { fetcher: options.fetcher, now });
	const ratio = calibrateRatio(
		[...volumes.volumes.values()].map((volume) => ({ ai: volume.aiVolume, google: volume.googleVolume })),
	);
	const withKeywords = grouped.map((group) => ({
		...group,
		keywords: strongestKeywords(group.members, volumes.volumes),
	}));
	const { found: mentions, costUsd: mentionsCost } = await mentionsFor(brandId, withKeywords, volumes.volumes, place, {
		fetcher: options.fetcher,
		now,
	});
	const values = grouped.map((group) =>
		topicFromCluster({
			cluster: group.cluster,
			members: group.members,
			volumes: volumes.volumes,
			ratio,
			mentions: mentions.get(group.cluster.key),
			visibility: topicVisibility(group.members, byPrompt),
		}),
	);
	await storeTopics(brandId, values, place, now);
	const sources = [
		...real.sources,
		...(volumes.volumes.size > 0 ? ["dataforseo-volumes"] : []),
		...(mentions.size > 0 ? ["llm-mentions"] : []),
		...(byPrompt.size > 0 ? ["tracked-answers"] : []),
	];
	const notes = volumes.note ? [volumes.note] : [];
	await saveDemandState(brandId, { topicsAt: now, topicsNote: notes[0] ?? null, sources });
	return { topics: values.length, costUsd: volumes.costUsd + mentionsCost, notes, sources };
}

async function storeTopics(
	brandId: string,
	values: readonly TopicValues[],
	place: BrandMarket,
	now: Date,
): Promise<void> {
	await db.transaction(async (tx) => {
		const keys = values.map((value) => value.key);
		await tx
			.delete(demandTopics)
			.where(
				keys.length > 0
					? and(eq(demandTopics.brandId, brandId), notInArray(demandTopics.key, keys))
					: eq(demandTopics.brandId, brandId),
			);
		if (values.length === 0) return;
		const rows = values.map((value) => ({
			brandId,
			...value,
			locationCode: place.market.location,
			languageCode: place.language,
			computedAt: now,
		}));
		await tx
			.insert(demandTopics)
			.values(rows)
			.onConflictDoUpdate({
				target: [demandTopics.brandId, demandTopics.key],
				set: {
					label: sql`excluded.label`,
					core: sql`excluded.core`,
					keywords: sql`excluded.keywords`,
					questions: sql`excluded.questions`,
					trackedPrompts: sql`excluded.tracked_prompts`,
					locationCode: sql`excluded.location_code`,
					languageCode: sql`excluded.language_code`,
					estimate: sql`excluded.estimate`,
					promptTypes: sql`excluded.prompt_types`,
					trend: sql`excluded.trend`,
					trendDirection: sql`excluded.trend_direction`,
					trendChange: sql`excluded.trend_change`,
					peakMonths: sql`excluded.peak_months`,
					brandShare: sql`excluded.brand_share`,
					shareOfVoice: sql`excluded.share_of_voice`,
					leader: sql`excluded.leader`,
					leaderShare: sql`excluded.leader_share`,
					runs: sql`excluded.runs`,
					computedAt: sql`excluded.computed_at`,
				},
			});
	});
}

/** Topics that are stale: never computed, or older than `days`. */
export function topicsDue(at: Date | null, now: Date, days: number): boolean {
	return at === null || now.getTime() - at.getTime() >= days * DAY_MS;
}

export async function listTopics(brandId: string) {
	return db.select().from(demandTopics).where(eq(demandTopics.brandId, brandId));
}
