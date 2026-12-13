/**
 * Before/after for each action: the share of answers naming the brand on the
 * questions the action targets, over the 28 days before it was done, against
 * the days since. Read from the same rollups as the Visibility page.
 */

import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { db } from "../db/db";
import { rollupPromptRuns } from "../db/schema";
import type { KitVisibilityWindow } from "../db/schema-kit";

const DAY_MS = 86_400_000;
export const BASELINE_DAYS = 28;
/** Fewer days since the action, or fewer answers, and the comparison says nothing yet. */
export const MIN_DAYS_AFTER = 7;
export const MIN_EFFECT_RUNS = 5;
const PERCENT = 100;

export interface Effect {
	state: "too-early" | "no-data" | "measured";
	before: number | null;
	after: number | null;
	/** Points gained or lost (after − before), when measured. */
	delta: number | null;
	daysSince: number;
}

function rate(window: KitVisibilityWindow | null): number | null {
	if (!window || window.runs < MIN_EFFECT_RUNS) return null;
	return Math.round((window.brandRuns / window.runs) * PERCENT);
}

export function effectOf(
	baseline: KitVisibilityWindow | null,
	current: KitVisibilityWindow | null,
	doneAt: Date,
	now: Date,
): Effect {
	const daysSince = Math.floor((now.getTime() - doneAt.getTime()) / DAY_MS);
	const before = rate(baseline);
	const after = rate(current);
	if (daysSince < MIN_DAYS_AFTER) return { state: "too-early", before, after: null, delta: null, daysSince };
	if (before === null || after === null) return { state: "no-data", before, after, delta: null, daysSince };
	return { state: "measured", before, after, delta: after - before, daysSince };
}

export function baselineRange(doneAt: Date): { from: Date; to: Date } {
	return { from: new Date(doneAt.getTime() - BASELINE_DAYS * DAY_MS), to: doneAt };
}

/** Answers and brand mentions on some prompts (all of them when none given) between two dates. */
export async function visibilityWindow(
	brandId: string,
	promptIds: readonly string[],
	from: Date,
	to: Date,
): Promise<KitVisibilityWindow> {
	const [row] = await db
		.select({
			runs: sql<number>`coalesce(sum(${rollupPromptRuns.runs}), 0)::int`,
			brandRuns: sql<number>`coalesce(sum(${rollupPromptRuns.brandMentionedRuns}), 0)::int`,
		})
		.from(rollupPromptRuns)
		.where(
			and(
				eq(rollupPromptRuns.brandId, brandId),
				gte(rollupPromptRuns.bucket, from),
				lt(rollupPromptRuns.bucket, to),
				promptIds.length ? inArray(rollupPromptRuns.promptId, [...promptIds]) : undefined,
			),
		);
	return { from: from.toISOString(), to: to.toISOString(), runs: row?.runs ?? 0, brandRuns: row?.brandRuns ?? 0 };
}
