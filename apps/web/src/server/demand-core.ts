/**
 * The "Demande IA" data in the shape the page and the public API share: dates as
 * ISO strings, internal ids and bookkeeping left out.
 */

import type { DemandEstimate, DemandPrompt, DemandTopic, SerpReference } from "@workspace/lib/db/schema-demand";
import { type DemandReport, demandReport, type SerpKeywordRow } from "@workspace/lib/demand";
import type { BrandDemand } from "@/lib/api/schemas/demand";

type EstimateView = NonNullable<BrandDemand["topics"][number]["estimate"]>;

function estimateView(estimate: DemandEstimate | null): EstimateView | null {
	if (!estimate) return null;
	return {
		low: estimate.low,
		mid: estimate.mid,
		high: estimate.high,
		confidence: estimate.confidence,
		sources: estimate.evidence.map((entry) => ({ kind: entry.kind, volume: entry.volume, keywords: entry.keywords })),
		ratio: estimate.ratio,
	};
}

const DIRECTIONS = new Set(["growing", "declining", "stable"]);

function topicView(topic: DemandTopic): BrandDemand["topics"][number] {
	return {
		key: topic.key,
		label: topic.label,
		keywords: topic.keywords,
		questions: topic.questions,
		estimate: estimateView(topic.estimate),
		promptTypes: topic.promptTypes,
		trend: {
			direction: DIRECTIONS.has(topic.trendDirection ?? "")
				? (topic.trendDirection as "growing" | "declining" | "stable")
				: null,
			change: topic.trendChange,
			peakMonths: topic.peakMonths,
			months: topic.trend.map((month) => ({
				year: month.year,
				month: month.month,
				volume: month.volume === null ? null : Math.round(month.volume),
			})),
		},
		brandShare: topic.brandShare,
		shareOfVoice: topic.shareOfVoice,
		leader: topic.leader,
		leaderShare: topic.leaderShare,
		runs: topic.runs,
		trackedPrompts: topic.trackedPrompts,
	};
}

function promptView(row: DemandPrompt): BrandDemand["prompts"][number] {
	return {
		id: row.id,
		prompt: row.prompt,
		query: row.query,
		origins: row.origins,
		topicKey: row.topicKey,
		stage: row.stage,
		intent: row.intent,
		promptType: row.promptType,
		estimate: estimateView(row.estimate),
		score: row.score,
		factors: row.factors,
		competitors: row.competitors,
	};
}

const sourceView = (reference: SerpReference) => ({
	domain: reference.domain,
	url: reference.url,
	title: reference.title,
});

function keywordView(row: SerpKeywordRow): BrandDemand["serp"]["keywords"][number] {
	return {
		keyword: row.keyword,
		checkedAt: row.checkedAt,
		aiOverview: row.aiOverview,
		overviewCited: row.overviewCited,
		sources: row.overviewSources.map(sourceView),
		competitorsCited: row.competitorsCited,
		peopleAlsoAsk: row.peopleAlsoAsk,
		aiMode: row.aiMode
			? { cited: row.aiMode.cited, sources: row.aiMode.references.map(sourceView), checkedAt: row.aiMode.checkedAt }
			: null,
	};
}

export function demandView(brandId: string, report: DemandReport): BrandDemand {
	return {
		brandId,
		market: { country: report.market.country, language: report.market.language },
		mode: report.capabilities.mode,
		topicsAt: report.state.topicsAt,
		discoveredAt: report.state.discoveryAt,
		notes: [report.state.topicsNote, report.state.discoveryNote].filter((note): note is string => Boolean(note)),
		sources: report.state.sources,
		interval: report.method.interval,
		topics: report.topics.map(topicView),
		prompts: report.prompts.map(promptView),
		serp: {
			tracked: report.serp.tracked,
			withOverview: report.serp.withOverview,
			cited: report.serp.cited,
			topSources: report.serp.topSources,
			keywords: report.serp.keywords.map(keywordView),
		},
	};
}

export async function brandDemand(brandId: string): Promise<BrandDemand> {
	return demandView(brandId, await demandReport(brandId));
}

export interface DemandPage extends BrandDemand {
	budget: { month: string; limitUsd: number; spentUsd: number };
	capabilities: DemandReport["capabilities"];
}

export async function demandPage(brandId: string): Promise<DemandPage> {
	const report = await demandReport(brandId);
	return {
		...demandView(brandId, report),
		budget: { month: report.budget.month, limitUsd: report.budget.limitUsd, spentUsd: report.budget.spentUsd },
		capabilities: report.capabilities,
	};
}
