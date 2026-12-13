/**
 * What the "Demande IA" page and the public API show: topics with their estimate
 * and share of voice, the prompts proposed, Google's AI features for tracked
 * keywords, the budget, and which sources could be used.
 */

import { and, desc, eq } from "drizzle-orm";
import { llmMode } from "../content/llm";
import { brandMarket } from "../content/market";
import { db } from "../db/db";
import { type DemandPrompt, type DemandTopic, demandPrompts } from "../db/schema-demand";
import { dataForSeoConfigured } from "../search-engines/dataforseo";
import { googleServiceAccount } from "../search-engines/sync";
import { type BudgetStatus, budgetStatus, demandState } from "./budget";
import { INTERVAL, OVERLAP_FACTOR, SOURCE_SPREAD } from "./estimate";
import { type SerpOverview, serpOverview } from "./serp";
import { listTopics } from "./topics";

/** Data sources the deployment can use; "estimate" mode is what the page labels. */
export interface DemandCapabilities {
	dataforseo: boolean;
	searchConsole: boolean;
	llm: boolean;
	/** full: paid volumes; search-data: Search Console, Bing and answers only; none: nothing to estimate from. */
	mode: "full" | "search-data" | "none";
}

export function demandCapabilities(): DemandCapabilities {
	const dataforseo = dataForSeoConfigured();
	const searchConsole = googleServiceAccount() !== null;
	const llm = llmMode() === "live";
	return { dataforseo, searchConsole, llm, mode: modeOf(dataforseo, searchConsole || llm) };
}

function modeOf(paid: boolean, free: boolean): DemandCapabilities["mode"] {
	if (paid) return "full";
	return free ? "search-data" : "none";
}

export interface DemandReport {
	market: { country: string; location: number; language: string };
	capabilities: DemandCapabilities;
	state: {
		topicsAt: string | null;
		discoveryAt: string | null;
		topicsNote: string | null;
		discoveryNote: string | null;
		sources: string[];
	};
	budget: BudgetStatus;
	topics: DemandTopic[];
	prompts: DemandPrompt[];
	serp: SerpOverview;
	method: { interval: number; overlapFactor: number; spreads: Record<string, number> };
}

export async function demandReport(brandId: string, now = new Date()): Promise<DemandReport> {
	const [place, state, budget, topics, proposed, serp] = await Promise.all([
		brandMarket(brandId),
		demandState(brandId),
		budgetStatus(brandId, now),
		listTopics(brandId),
		db
			.select()
			.from(demandPrompts)
			.where(and(eq(demandPrompts.brandId, brandId), eq(demandPrompts.status, "new")))
			.orderBy(desc(demandPrompts.score)),
		serpOverview(brandId),
	]);
	return {
		market: { country: place.market.code, location: place.market.location, language: place.language },
		capabilities: demandCapabilities(),
		state: {
			topicsAt: state?.topicsAt?.toISOString() ?? null,
			discoveryAt: state?.discoveryAt?.toISOString() ?? null,
			topicsNote: state?.topicsNote ?? null,
			discoveryNote: state?.discoveryNote ?? null,
			sources: state?.sources ?? [],
		},
		budget,
		topics: [...topics].sort(
			(a, b) => (b.estimate?.mid ?? -1) - (a.estimate?.mid ?? -1) || a.label.localeCompare(b.label),
		),
		prompts: proposed,
		serp,
		method: { interval: INTERVAL, overlapFactor: OVERLAP_FACTOR, spreads: { ...SOURCE_SPREAD } },
	};
}
