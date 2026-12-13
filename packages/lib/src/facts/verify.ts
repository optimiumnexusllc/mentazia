/**
 * Checks freshly judged answers against the brand's facts and files what they get wrong.
 * Each answer is checked at most once (its `fact_checks` row is the guard), only when it
 * mentions the brand, only while recent, and within a daily budget per brand.
 */

import { and, arrayContains, count, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../db/db";
import type { DbConnection } from "../db/db-connection";
import { brands, citations, promptRuns, prompts, runExtractions, runMentions } from "../db/schema";
import {
	accuracyErrorOccurrences,
	accuracyErrors,
	brandFacts,
	type CheckedClaim,
	factCheckBudget,
	factChecks,
} from "../db/schema-facts";
import { DAILY_CHECK_LIMIT, OPEN_ERROR_STATUSES, RECENT_RUN_DAYS } from "./catalog";
import { createFactChecker, type FactChecker, type ReferenceFact } from "./checker";
import { applyCleanCheck, applySighting, errorFingerprint, seenInKey, utcDay } from "./errors";

const DAY_MS = 86_400_000;
const MAX_SOURCES = 10;

export interface CandidateRun {
	id: string;
	createdAt: Date;
	brandMentioned: boolean;
	hasText: boolean;
	alreadyChecked: boolean;
}

export type SkipReason = "no-facts" | "not-mentioned" | "no-text" | "already-checked" | "too-old" | "daily-limit";

function skipReason(run: CandidateRun, factCount: number, oldest: number): SkipReason | null {
	const reasons: [boolean, SkipReason][] = [
		[factCount === 0, "no-facts"],
		[run.alreadyChecked, "already-checked"],
		[!run.brandMentioned, "not-mentioned"],
		[!run.hasText, "no-text"],
		[run.createdAt.getTime() < oldest, "too-old"],
	];
	return reasons.find(([applies]) => applies)?.[1] ?? null;
}

/** Which answers to spend a check on, oldest first, and why the others are left. */
export function planChecks(
	runs: readonly CandidateRun[],
	context: { factCount: number; checkedToday: number; now: Date; limit?: number },
): { check: string[]; skipped: Record<string, SkipReason> } {
	const skipped: Record<string, SkipReason> = {};
	const limit = context.limit ?? DAILY_CHECK_LIMIT;
	const oldest = context.now.getTime() - RECENT_RUN_DAYS * DAY_MS;
	const eligible = [...runs]
		.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
		.filter((run) => {
			const reason = skipReason(run, context.factCount, oldest);
			if (reason) skipped[run.id] = reason;
			return reason === null;
		});
	const budget = Math.max(0, limit - context.checkedToday);
	const overBudget = Object.fromEntries(eligible.slice(budget).map((run) => [run.id, "daily-limit" as const]));
	return { check: eligible.slice(0, budget).map((run) => run.id), skipped: { ...skipped, ...overBudget } };
}

export interface VerifyOptions {
	conn?: DbConnection;
	checker?: FactChecker;
	now?: Date;
	limit?: number;
}

export interface VerifyResult {
	checked: number;
	contradictions: number;
	failed: number;
	skipped: Record<string, SkipReason>;
}

interface LoadedRun {
	id: string;
	promptId: string;
	model: string;
	createdAt: Date;
	question: string;
	text: string | null;
	brandMentioned: boolean;
	alreadyChecked: boolean;
}

async function loadRuns(conn: DbConnection, brandId: string, runIds: string[]): Promise<LoadedRun[]> {
	const rows = await conn
		.select({
			id: promptRuns.id,
			promptId: promptRuns.promptId,
			model: promptRuns.model,
			createdAt: promptRuns.createdAt,
			question: prompts.value,
			text: runExtractions.textContent,
			brandMentioned: runMentions.brandMentioned,
			checkedRun: factChecks.runId,
		})
		.from(promptRuns)
		.innerJoin(prompts, eq(prompts.id, promptRuns.promptId))
		.leftJoin(runExtractions, eq(runExtractions.runId, promptRuns.id))
		.leftJoin(runMentions, eq(runMentions.runId, promptRuns.id))
		.leftJoin(factChecks, eq(factChecks.runId, promptRuns.id))
		.where(and(eq(promptRuns.brandId, brandId), inArray(promptRuns.id, runIds)));
	return rows.map(({ checkedRun, brandMentioned, ...row }) => ({
		...row,
		brandMentioned: brandMentioned ?? false,
		alreadyChecked: checkedRun !== null,
	}));
}

async function checkedSince(conn: DbConnection, brandId: string, since: Date): Promise<number> {
	const [row] = await conn
		.select({ n: count() })
		.from(factChecks)
		.where(and(eq(factChecks.brandId, brandId), gte(factChecks.checkedAt, since)));
	return row?.n ?? 0;
}

type CheckPlan = ReturnType<typeof planChecks>;

/**
 * Plans under a per-brand lock and books the checks it grants before releasing it, so two
 * jobs for the same brand can't both spend what is left of the day's budget.
 */
async function reserveChecks(
	conn: DbConnection,
	brandId: string,
	now: Date,
	plan: (checkedToday: number) => CheckPlan,
): Promise<CheckPlan> {
	const day = utcDay(now);
	return conn.transaction(async (tx) => {
		await tx.execute(sql`select pg_advisory_xact_lock(hashtext('elmo-fact-budget'), hashtext(${brandId}))`);
		const [booked] = await tx
			.select({ reserved: factCheckBudget.reserved })
			.from(factCheckBudget)
			.where(and(eq(factCheckBudget.brandId, brandId), eq(factCheckBudget.day, day)));
		const checked = await checkedSince(tx, brandId, new Date(`${day}T00:00:00Z`));
		const used = Math.max(booked?.reserved ?? 0, checked);
		const planned = plan(used);
		if (planned.check.length > 0) {
			const reserved = used + planned.check.length;
			await tx
				.insert(factCheckBudget)
				.values({ brandId, day, reserved })
				.onConflictDoUpdate({ target: [factCheckBudget.brandId, factCheckBudget.day], set: { reserved } });
		}
		return planned;
	});
}

export async function loadReferenceFacts(conn: DbConnection, brandId: string): Promise<ReferenceFact[]> {
	return conn
		.select({ id: brandFacts.id, category: brandFacts.category, label: brandFacts.label, value: brandFacts.value })
		.from(brandFacts)
		.where(eq(brandFacts.brandId, brandId))
		.orderBy(brandFacts.position, brandFacts.createdAt);
}

async function runSources(conn: DbConnection, runId: string): Promise<string[]> {
	const rows = await conn
		.select({ url: citations.url })
		.from(citations)
		.where(eq(citations.promptRunId, runId))
		.orderBy(citations.citationIndex)
		.limit(MAX_SOURCES);
	return [...new Set(rows.map((row) => row.url))];
}

interface Sighting {
	brandId: string;
	run: LoadedRun;
	claim: CheckedClaim;
	importance: string;
	category: string;
	sources: string[];
}

async function fileSighting(tx: DbConnection, sighting: Sighting): Promise<string> {
	const { brandId, run, claim } = sighting;
	const fingerprint = errorFingerprint(claim);
	const [existing] = await tx
		.select()
		.from(accuracyErrors)
		.where(and(eq(accuracyErrors.brandId, brandId), eq(accuracyErrors.fingerprint, fingerprint)))
		.for("update");
	let errorId: string;
	if (existing) {
		errorId = existing.id;
		await tx
			.update(accuracyErrors)
			.set({
				...applySighting(existing, { at: run.createdAt, model: run.model, promptId: run.promptId }),
				expected: claim.expected,
			})
			.where(eq(accuracyErrors.id, existing.id));
	} else {
		const [created] = await tx
			.insert(accuracyErrors)
			.values({
				brandId,
				fingerprint,
				factId: claim.factId,
				factLabel: claim.factLabel,
				category: sighting.category,
				importance: sighting.importance,
				expected: claim.expected,
				stated: claim.stated,
				firstSeenAt: run.createdAt,
				lastSeenAt: run.createdAt,
				occurrences: 1,
				models: [run.model],
				seenIn: [seenInKey(run)],
				statusChangedAt: run.createdAt,
			})
			.returning({ id: accuracyErrors.id });
		errorId = created.id;
	}
	await tx
		.insert(accuracyErrorOccurrences)
		.values({
			errorId,
			runId: run.id,
			brandId,
			model: run.model,
			excerpt: claim.excerpt,
			sources: sighting.sources,
			seenAt: run.createdAt,
		})
		.onConflictDoNothing();
	return errorId;
}

/** Every open error seen on this question and model, and not repeated, moves a day closer to "fixed". */
async function countCleanCheck(tx: DbConnection, brandId: string, run: LoadedRun, repeated: Set<string>) {
	const open = await tx
		.select()
		.from(accuracyErrors)
		.where(
			and(
				eq(accuracyErrors.brandId, brandId),
				inArray(accuracyErrors.status, [...OPEN_ERROR_STATUSES]),
				arrayContains(accuracyErrors.seenIn, [seenInKey(run)]),
			),
		);
	for (const error of open) {
		if (repeated.has(error.id)) continue;
		const patch = applyCleanCheck(error, { at: run.createdAt, model: run.model, promptId: run.promptId });
		if (patch) await tx.update(accuracyErrors).set(patch).where(eq(accuracyErrors.id, error.id));
	}
}

async function recordCheck(
	conn: DbConnection,
	brandId: string,
	run: LoadedRun,
	result: { claims: CheckedClaim[]; checker: string },
	facts: Map<string, { importance: string; category: string }>,
	sources: string[],
): Promise<number> {
	const tally = (verdict: CheckedClaim["verdict"]) => result.claims.filter((claim) => claim.verdict === verdict).length;
	return conn.transaction(async (tx) => {
		const inserted = await tx
			.insert(factChecks)
			.values({
				runId: run.id,
				brandId,
				model: run.model,
				runAt: run.createdAt,
				supported: tally("supported"),
				contradicted: tally("contradicted"),
				unverifiable: tally("unverifiable"),
				claims: result.claims,
				checker: result.checker,
			})
			.onConflictDoNothing()
			.returning({ runId: factChecks.runId });
		// Another worker got there first.
		if (inserted.length === 0) return 0;
		const repeated = new Set<string>();
		for (const claim of result.claims.filter((item) => item.verdict === "contradicted")) {
			const fact = facts.get(claim.factId ?? "");
			const sighting = {
				brandId,
				run,
				claim,
				sources,
				importance: fact?.importance ?? "medium",
				category: fact?.category ?? "custom",
			};
			repeated.add(await fileSighting(tx, sighting));
		}
		await countCleanCheck(tx, brandId, run, repeated);
		return repeated.size;
	});
}

export async function verifyRuns(
	brandId: string,
	runIds: string[],
	options: VerifyOptions = {},
): Promise<VerifyResult> {
	const conn = options.conn ?? db;
	const now = options.now ?? new Date();
	const result: VerifyResult = { checked: 0, contradictions: 0, failed: 0, skipped: {} };
	if (runIds.length === 0) return result;
	const factRows = await conn
		.select({ id: brandFacts.id, importance: brandFacts.importance, category: brandFacts.category })
		.from(brandFacts)
		.where(eq(brandFacts.brandId, brandId));
	const runs = await loadRuns(conn, brandId, runIds);
	const candidates = runs.map((run) => ({ ...run, hasText: Boolean(run.text?.trim()) }));
	const planFor = (checkedToday: number) =>
		planChecks(candidates, { factCount: factRows.length, checkedToday, now, limit: options.limit });
	const plan = factRows.length === 0 ? planFor(0) : await reserveChecks(conn, brandId, now, planFor);
	result.skipped = plan.skipped;
	if (plan.check.length === 0) return result;

	const [brand] = await conn.select({ name: brands.name }).from(brands).where(eq(brands.id, brandId));
	const facts = await loadReferenceFacts(conn, brandId);
	const factInfo = new Map(factRows.map((fact) => [fact.id, fact]));
	const checker = options.checker ?? createFactChecker();
	const byId = new Map(runs.map((run) => [run.id, run]));
	for (const runId of plan.check) {
		const run = byId.get(runId);
		if (!run?.text) continue;
		try {
			const checked = await checker.check({
				brandName: brand?.name ?? "",
				question: run.question,
				answer: run.text,
				facts,
			});
			const sources = await runSources(conn, run.id);
			result.contradictions += await recordCheck(conn, brandId, run, checked, factInfo, sources);
			result.checked += 1;
		} catch (error) {
			result.failed += 1;
			console.error(`[facts] checking run ${run.id} failed:`, error);
		}
	}
	return result;
}

/** Recent answers that mention the brand and were never checked, for a catch-up after facts are first saved. */
export async function uncheckedRecentRuns(
	brandId: string,
	now = new Date(),
	conn: DbConnection = db,
): Promise<string[]> {
	const rows = await conn
		.select({ id: promptRuns.id })
		.from(promptRuns)
		.innerJoin(runMentions, eq(runMentions.runId, promptRuns.id))
		.leftJoin(factChecks, eq(factChecks.runId, promptRuns.id))
		.where(
			and(
				eq(promptRuns.brandId, brandId),
				eq(runMentions.brandMentioned, true),
				isNull(factChecks.runId),
				gte(promptRuns.createdAt, new Date(now.getTime() - RECENT_RUN_DAYS * DAY_MS)),
			),
		)
		.limit(DAILY_CHECK_LIMIT);
	return rows.map((row) => row.id);
}
