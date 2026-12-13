import { desc, eq, lt } from "drizzle-orm";
import { db } from "../db/db";
import { user } from "../db/schema-auth";
import { integrationCheckRuns } from "../db/schema-proof";
import type { CheckResult } from "./checks";
import type { SmokeReport } from "./report";

export type RunSource = "cli" | "worker" | "admin";
const KEPT_RUNS = 400;

export interface StoredRun {
	id: string;
	source: RunSource;
	startedAt: Date;
	finishedAt: Date;
	summary: Record<string, number>;
	results: CheckResult[];
	alertedAt: Date | null;
}

function toStored(row: typeof integrationCheckRuns.$inferSelect): StoredRun {
	return { ...row, source: row.source as RunSource, results: row.results as CheckResult[] };
}

export async function recordRun(report: SmokeReport, source: RunSource): Promise<StoredRun> {
	const [row] = await db
		.insert(integrationCheckRuns)
		.values({
			source,
			startedAt: new Date(report.startedAt),
			finishedAt: new Date(report.finishedAt),
			summary: report.summary,
			results: report.results,
		})
		.returning();
	const [cutoff] = await db
		.select({ startedAt: integrationCheckRuns.startedAt })
		.from(integrationCheckRuns)
		.orderBy(desc(integrationCheckRuns.startedAt))
		.offset(KEPT_RUNS)
		.limit(1);
	if (cutoff) await db.delete(integrationCheckRuns).where(lt(integrationCheckRuns.startedAt, cutoff.startedAt));
	if (!row) throw new Error("run not recorded");
	return toStored(row);
}

export async function recentRuns(limit = 30): Promise<StoredRun[]> {
	const rows = await db
		.select()
		.from(integrationCheckRuns)
		.orderBy(desc(integrationCheckRuns.startedAt))
		.limit(Math.min(Math.max(limit, 1), 200));
	return rows.map(toStored);
}

export async function markAlerted(runId: string, at = new Date()): Promise<void> {
	await db.update(integrationCheckRuns).set({ alertedAt: at }).where(eq(integrationCheckRuns.id, runId));
}

/**
 * Probes that fail now and that the operator has not been told about: a probe that keeps failing is reported
 * once, when an alert about it actually went out, not every day; one whose alert could not be sent (no e-mail
 * set up, sending failed) is reported again on the next run. `history` is the earlier runs of the same checks,
 * newest first.
 */
export function regressions(
	current: readonly CheckResult[],
	history: ReadonlyArray<Pick<StoredRun, "results" | "alertedAt">>,
): CheckResult[] {
	const statuses = history.map((run) => new Map(run.results.map((result) => [result.id, result.status])));
	const reported = (id: string) => {
		for (const [index, run] of history.entries()) {
			if (statuses[index]?.get(id) !== "ko") return false;
			if (run.alertedAt) return true;
		}
		return false;
	};
	return current.filter((result) => result.status === "ko" && !reported(result.id));
}

/** Who hears about a regression: OPERATOR_ALERT_EMAIL (comma-separated), or else every instance administrator. */
export async function operatorRecipients(env: Record<string, string | undefined> = process.env): Promise<string[]> {
	const configured = (env.OPERATOR_ALERT_EMAIL ?? "")
		.split(",")
		.map((value) => value.trim())
		.filter((value) => /^[^@\s]+@[^@\s]+$/.test(value));
	if (configured.length > 0) return configured;
	const admins = await db.select({ email: user.email }).from(user).where(eq(user.role, "admin")).limit(20);
	return admins.map((row) => row.email).filter(Boolean);
}

/** The source's latest runs, newest first. */
export async function latestRuns(source: RunSource, limit = 60): Promise<StoredRun[]> {
	const rows = await db
		.select()
		.from(integrationCheckRuns)
		.where(eq(integrationCheckRuns.source, source))
		.orderBy(desc(integrationCheckRuns.startedAt))
		.limit(limit);
	return rows.map(toStored);
}
