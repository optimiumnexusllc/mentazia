/**
 * The shape of what the host's monitoring (deploy/lib/monitor.sh, golive.sh) leaves in MENTAZIA_STATE_DIR:
 * state.json, rewritten every 5 minutes, and go-live-latest.json. Read on the server by server/instance-files.ts.
 */

import { z } from "zod";

/** Three missed 5-minute runs: the cron job, or the host, has stopped. */
export const STATE_STALE_MS = 900_000;

const nullableString = z.string().nullable();
const nullableNumber = z.number().nullable();

export const hostStateSchema = z.object({
	schema: z.literal(1),
	generatedAt: z.string(),
	status: z.enum(["ok", "warn", "fail"]),
	domain: nullableString,
	version: z.object({ current: nullableString, available: nullableString, runningSince: nullableString }),
	migrations: z.object({ applied: nullableNumber, pending: nullableNumber }),
	backup: z.object({ lastOkAt: nullableString, verifiedAt: nullableString, verifyOk: z.boolean().nullable() }),
	certificates: z.array(z.object({ host: z.string(), expiresAt: nullableString, daysLeft: nullableNumber })),
	disks: z.array(z.object({ mount: z.string(), usedPercent: nullableNumber, inodesPercent: nullableNumber })),
	checks: z.array(
		z.object({
			id: z.string(),
			status: z.enum(["ok", "warn", "fail", "skip"]),
			label: z.string(),
			detail: z.string(),
		}),
	),
	monitor: z.object({
		scheduled: z.boolean(),
		pingConfigured: z.boolean(),
		lastPingAt: nullableString,
		lastPingCode: nullableNumber,
		alertingSince: nullableString,
		notifiedAt: nullableString,
	}),
});

export const goLiveSchema = z.object({
	schema: z.literal(1),
	generatedAt: z.string(),
	report: z.string(),
	counts: z.object({ ok: z.number(), todo: z.number(), blocker: z.number() }),
	items: z.array(
		z.object({
			id: z.string(),
			section: z.string(),
			status: z.enum(["ok", "todo", "blocker"]),
			title: z.string(),
			detail: z.string(),
			action: z.string(),
		}),
	),
});

export type HostState = z.infer<typeof hostStateSchema>;
export type HostCheck = HostState["checks"][number];
export type GoLiveReport = z.infer<typeof goLiveSchema>;

/** The checks that need someone: failures first, then warnings. */
export function currentAlerts(state: HostState): HostCheck[] {
	const rank = { fail: 0, warn: 1 } as const;
	return state.checks
		.filter(
			(check): check is HostCheck & { status: "fail" | "warn" } => check.status === "fail" || check.status === "warn",
		)
		.sort((a, b) => rank[a.status] - rank[b.status]);
}
