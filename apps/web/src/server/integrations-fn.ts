/**
 * /admin/integrations: the integration bench for the instance's administrators. The checks are the operator's
 * smoke command, run here on demand; paid AI probes only when explicitly asked for.
 */

import { createServerFn } from "@tanstack/react-start";
import { runAndRecord } from "@workspace/deployment/integration-bench";
import { allIntegrationChecks } from "@workspace/deployment/integration-checks";
import type { CheckCost, CheckGroup, CheckResult } from "@workspace/lib/proof";
import { recentRuns, type StoredRun } from "@workspace/lib/proof/store";
import { z } from "zod";
import { isAdmin, requireAuthSession } from "@/lib/auth/helpers";

async function requireAdmin() {
	const session = await requireAuthSession();
	if (!isAdmin(session)) throw new Error("Unauthorized: Admin access required");
	return session;
}

export interface IntegrationDescriptor {
	id: string;
	label: string;
	group: CheckGroup;
	cost: CheckCost;
	missing: string | null;
}

export interface RunView {
	id: string;
	source: StoredRun["source"];
	startedAt: string;
	finishedAt: string;
	summary: Record<string, number>;
	results: CheckResult[];
	alertedAt: string | null;
}

export interface IntegrationStatusView {
	checks: IntegrationDescriptor[];
	runs: RunView[];
}

function view(run: StoredRun): RunView {
	return {
		...run,
		startedAt: run.startedAt.toISOString(),
		finishedAt: run.finishedAt.toISOString(),
		alertedAt: run.alertedAt?.toISOString() ?? null,
	};
}

export const getIntegrationStatusFn = createServerFn({ method: "GET" }).handler(
	async (): Promise<IntegrationStatusView> => {
		await requireAdmin();
		const checks = allIntegrationChecks().map((check) => ({
			id: check.id,
			label: check.label,
			group: check.group,
			cost: check.cost,
			missing: check.missing(),
		}));
		const runs = await recentRuns(30);
		return { checks, runs: runs.map(view) };
	},
);

let running: Promise<StoredRun> | null = null;

export const runIntegrationChecksFn = createServerFn({ method: "POST" })
	.validator(z.object({ includePaid: z.boolean(), only: z.array(z.string().max(60)).max(20).optional() }))
	.handler(async ({ data }): Promise<RunView> => {
		await requireAdmin();
		// One run at a time per server: a second click waits for the first rather than paying twice.
		if (running) return view(await running);
		running = runAndRecord("admin", { freeOnly: !data.includePaid, only: data.only });
		try {
			return view(await running);
		} finally {
			running = null;
		}
	});
