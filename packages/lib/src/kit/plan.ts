/**
 * The 30/60/90-day plan: every applicable recommendation, ranked by impact over
 * effort, placed in a horizon no earlier than what it depends on, with the
 * progress score the customer sees move as they tick items off.
 */

import type { KitItemStatus } from "../db/schema-kit";
import { type Evaluation, KIT_CATALOG, LEVEL_SCORE, type Recommendation } from "./catalog";
import type { KitSignals } from "./signals";

/** Days from the start of the plan. */
const FIRST = 30;
const SECOND = 60;
const THIRD = 90;
export type Horizon = typeof FIRST | typeof SECOND | typeof THIRD;
export const HORIZONS: readonly Horizon[] = [FIRST, SECOND, THIRD];

export interface PlanItem {
	id: string;
	recommendation: Recommendation;
	evaluation: Evaluation;
	/** What the customer recorded, or "ok" when the data shows it is already in place. */
	status: KitItemStatus | "ok";
	horizon: Horizon;
	priority: number;
	/** Recommendations it waits for that are still open. */
	blockedBy: string[];
}

export interface Plan {
	items: PlanItem[];
	/** Share of applicable impact already done or in place, 0–100. */
	progress: number;
	counts: { open: number; done: number; inPlace: number; unknown: number };
	thisWeek: PlanItem[];
}

const IMPACT_WEIGHT = 2;
const WEEK_ITEMS = 5;
const PERCENT = 100;

export function priorityOf(recommendation: Recommendation): number {
	return LEVEL_SCORE[recommendation.impact] * IMPACT_WEIGHT - LEVEL_SCORE[recommendation.effort];
}

const BASE_HORIZON: Record<Recommendation["effort"], Horizon> = { low: FIRST, medium: SECOND, high: THIRD };

function ownHorizon(recommendation: Recommendation): Horizon {
	if (recommendation.delay === "quarter") return THIRD;
	return BASE_HORIZON[recommendation.effort];
}

const OPEN: ReadonlySet<PlanItem["status"]> = new Set(["todo", "in_progress"]);

function laterOf(a: Horizon, b: Horizon): Horizon {
	return a >= b ? a : b;
}

/** A horizon is never earlier than those of the open items it depends on. */
function placeHorizons(items: PlanItem[]): PlanItem[] {
	const byId = new Map(items.map((item) => [item.id, item]));
	const resolve = (item: PlanItem, seen: ReadonlySet<string>): Horizon => {
		const deps = item.blockedBy
			.map((id) => byId.get(id))
			.filter((dep): dep is PlanItem => Boolean(dep) && !seen.has(dep?.id ?? ""));
		return deps.reduce<Horizon>(
			(horizon, dep) => laterOf(horizon, resolve(dep, new Set([...seen, item.id]))),
			item.horizon,
		);
	};
	return items.map((item) => ({ ...item, horizon: resolve(item, new Set()) }));
}

const APPLICABLE = new Set(["triggered", "ok"]);

/** The plan from the signals and the statuses the customer recorded (keyed by recommendation id). */
export function buildPlan(signals: KitSignals, statuses: ReadonlyMap<string, KitItemStatus>): Plan {
	const evaluated = KIT_CATALOG.map((recommendation) => ({
		recommendation,
		evaluation: recommendation.evaluate(signals),
	}));
	const relevant = evaluated.filter(({ evaluation, recommendation }) => {
		const recorded = statuses.get(recommendation.id);
		return APPLICABLE.has(evaluation.state) || evaluation.state === "unknown" || recorded === "done";
	});
	const statusOf = (id: string, evaluation: Evaluation): PlanItem["status"] => {
		const recorded = statuses.get(id);
		if (recorded === "done" || recorded === "dismissed") return recorded;
		if (evaluation.state === "ok") return "ok";
		return recorded ?? "todo";
	};
	const drafts: PlanItem[] = relevant.map(({ recommendation, evaluation }) => ({
		id: recommendation.id,
		recommendation,
		evaluation,
		status: statusOf(recommendation.id, evaluation),
		horizon: ownHorizon(recommendation),
		priority: priorityOf(recommendation),
		blockedBy: [],
	}));
	const openIds = new Set(
		drafts.filter((item) => OPEN.has(item.status) && item.evaluation.state === "triggered").map((item) => item.id),
	);
	const withDeps = drafts.map((item) => ({
		...item,
		blockedBy: (item.recommendation.dependsOn ?? []).filter((id) => openIds.has(id)),
	}));
	const items = placeHorizons(withDeps).sort(
		(a, b) => a.horizon - b.horizon || a.blockedBy.length - b.blockedBy.length || b.priority - a.priority,
	);
	return { items, progress: progressOf(items), counts: countsOf(items), thisWeek: thisWeek(items) };
}

function weight(item: PlanItem): number {
	return LEVEL_SCORE[item.recommendation.impact];
}

export function progressOf(items: readonly PlanItem[]): number {
	const counted = items.filter((item) => item.status !== "dismissed" && item.evaluation.state !== "unknown");
	const total = counted.reduce((sum, item) => sum + weight(item), 0);
	if (!total) return 0;
	const achieved = counted
		.filter((item) => item.status === "done" || item.status === "ok")
		.reduce((sum, item) => sum + weight(item), 0);
	return Math.round((achieved / total) * PERCENT);
}

function countsOf(items: readonly PlanItem[]): Plan["counts"] {
	return {
		open: items.filter((item) => OPEN.has(item.status) && item.evaluation.state === "triggered").length,
		done: items.filter((item) => item.status === "done").length,
		inPlace: items.filter((item) => item.status === "ok").length,
		unknown: items.filter((item) => item.evaluation.state === "unknown" && OPEN.has(item.status)).length,
	};
}

/** What to do now: open, unblocked, first-horizon items, best impact for effort first. */
export function thisWeek(items: readonly PlanItem[]): PlanItem[] {
	return items
		.filter((item) => OPEN.has(item.status) && item.evaluation.state === "triggered" && !item.blockedBy.length)
		.sort((a, b) => a.horizon - b.horizon || b.priority - a.priority)
		.slice(0, WEEK_ITEMS);
}
