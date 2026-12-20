/**
 * The web app enqueues the work and then polls the job's result *by brand* —
 * the brand id is the org id, so callers prove access to the brand and we
 * never hand a job's output to someone outside that org.
 *
 * Jobs are found by the brand id in their data rather than by job id, so the
 * client never has to round-trip an opaque id.
 */

import { tl } from "@workspace/i18n";
import type { JobWithMetadata } from "pg-boss";
import { getBoss } from "@/lib/boss-client";

export const IN_FLIGHT_STATES = new Set(["created", "active", "retry"]);

export type BrandJob = JobWithMetadata<Record<string, unknown>>;

export type BrandJobStatus<T> =
	| { status: "pending" }
	| { status: "done"; output: T }
	| { status: "failed"; error: string };

const DAY_MS = 24 * 60 * 60 * 1000;

/** Runs of the last 24 hours that count against a daily cap: cancelled ones did cost, failed ones are retried for free. */
export function runsInLastDay(jobs: BrandJob[], now = Date.now()): { used: number; resetsAt: Date } {
	const counted = jobs.filter((job) => job.state !== "failed" && job.createdOn.getTime() > now - DAY_MS);
	return { used: counted.length, resetsAt: new Date((counted.at(-1)?.createdOn.getTime() ?? now) + DAY_MS) };
}

export function describeWait(until: Date, now = Date.now()): string {
	const minutes = Math.max(1, Math.ceil((until.getTime() - now) / 60_000));
	if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
	const hours = Math.ceil(minutes / 60);
	return tl(`${hours} heure${hours === 1 ? "" : "s"}`, `${hours} hour${hours === 1 ? "" : "s"}`);
}

/** Newest first. Bounded by the queue's retention, so a brand only ever has a handful. */
export async function brandJobs(queue: string, brandId: string): Promise<BrandJob[]> {
	const boss = await getBoss();
	const jobs = await boss.findJobs<Record<string, unknown>>(queue, { data: { brandId } });
	return jobs.sort((a, b) => b.createdOn.getTime() - a.createdOn.getTime());
}

export async function latestBrandJob(queue: string, brandId: string): Promise<BrandJob | undefined> {
	const [latest] = await brandJobs(queue, brandId);
	return latest;
}

/**
 * `failureMessage` is shown to the user when a job ends in a failed/cancelled
 * state. The real error (provider messages, stack traces) is already captured
 * server-side by the worker's Sentry wrapper; we never forward it to the browser.
 */
export async function readBrandJob<T>(
	queue: string,
	brandId: string,
	failureMessage: string,
): Promise<BrandJobStatus<T>> {
	const job = await latestBrandJob(queue, brandId);

	// No job yet — the enqueue may not be visible, or the worker hasn't picked
	// it up. Either way the client should keep polling.
	if (!job) return { status: "pending" };
	if (job.state === "completed") return { status: "done", output: job.output as T };
	if (job.state === "failed" || job.state === "cancelled") {
		console.error(`[${queue}] job ended without a result`, { brandId, jobId: job.id, state: job.state });
		return { status: "failed", error: failureMessage };
	}
	return { status: "pending" };
}

export async function cancelLatestBrandJob(queue: string, brandId: string): Promise<void> {
	const job = await latestBrandJob(queue, brandId);
	if (!job || !IN_FLIGHT_STATES.has(job.state)) return;
	const boss = await getBoss();
	try {
		await boss.cancel(queue, job.id);
	} catch {
		// Job may have completed between the read and the cancel — nothing to do.
	}
}
