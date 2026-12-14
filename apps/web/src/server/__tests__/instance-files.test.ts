import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { currentAlerts } from "@/lib/instance-state";
import { DEFAULT_STATE_DIR, readInstanceFiles, stateDirectory } from "@/server/instance-files";

const NOW = new Date("2026-12-14T10:00:00Z");
const APPLIED = 57;
const DAYS_LEFT = 48;
const DISK_USED = 45;
const INODES_USED = 4;
const PING_OK = 200;
const UNKNOWN_SCHEMA = 2;
const COUNTS = { ok: 30, todo: 2, blocker: 0 } as const;

function hostState(
	generatedAt: string,
	checks = [{ id: "backup", status: "ok", label: "Sauvegarde", detail: "récente" }],
) {
	return {
		schema: 1,
		generatedAt,
		status: "ok",
		domain: "example.test",
		version: { current: "v1.2.0", available: "v1.3.0", runningSince: "2026-12-01T10:00:00Z" },
		migrations: { applied: APPLIED, pending: 0 },
		backup: { lastOkAt: "2026-12-14T03:17:00Z", verifiedAt: null, verifyOk: null },
		certificates: [{ host: "app.example.test", expiresAt: "2027-02-01T00:00:00Z", daysLeft: DAYS_LEFT }],
		disks: [{ mount: "/", usedPercent: DISK_USED, inodesPercent: INODES_USED }],
		checks,
		monitor: {
			scheduled: true,
			pingConfigured: true,
			lastPingAt: "2026-12-14T09:55:00Z",
			lastPingCode: PING_OK,
			alertingSince: null,
			notifiedAt: null,
		},
	};
}

let dir: string;

beforeEach(async () => {
	dir = await mkdtemp(path.join(tmpdir(), "instance-state-"));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

describe("readInstanceFiles", () => {
	it("reads what the host's monitoring wrote", async () => {
		await writeFile(path.join(dir, "state.json"), JSON.stringify(hostState("2026-12-14T09:55:00Z")));
		await writeFile(
			path.join(dir, "go-live-latest.json"),
			JSON.stringify({
				schema: 1,
				generatedAt: "2026-12-13T18:00:00Z",
				report: "go-live-2026-12-13-180000.md",
				counts: COUNTS,
				items: [
					{ id: "seo.indexnow", section: "Référencement", status: "todo", title: "IndexNow", detail: "", action: "x" },
				],
			}),
		);
		const files = await readInstanceFiles(dir, NOW);
		expect(files.hostProblem).toBeNull();
		expect(files.stale).toBe(false);
		expect(files.host?.version.available).toBe("v1.3.0");
		expect(files.goLive?.counts).toEqual(COUNTS);
	});

	it("says the state is stale once monitoring stopped writing it", async () => {
		await writeFile(path.join(dir, "state.json"), JSON.stringify(hostState("2026-12-14T09:40:00Z")));
		expect((await readInstanceFiles(dir, NOW)).stale).toBe(true);
	});

	it("tells a missing state from an unreadable one", async () => {
		expect(await readInstanceFiles(dir, NOW)).toEqual({
			host: null,
			hostProblem: "missing",
			stale: false,
			goLive: null,
		});
		await writeFile(path.join(dir, "state.json"), "{ not json");
		expect((await readInstanceFiles(dir, NOW)).hostProblem).toBe("unreadable");
		await writeFile(
			path.join(dir, "state.json"),
			JSON.stringify({ ...hostState("2026-12-14T09:55:00Z"), schema: UNKNOWN_SCHEMA }),
		);
		expect((await readInstanceFiles(dir, NOW)).hostProblem).toBe("unreadable");
	});
});

describe("currentAlerts", () => {
	it("lists failures before warnings and leaves out the rest", () => {
		const state = readable(
			hostState("2026-12-14T09:55:00Z", [
				{ id: "disk./", status: "warn", label: "Disque /", detail: "85 %" },
				{ id: "backup", status: "ok", label: "Sauvegarde", detail: "" },
				{ id: "service.worker", status: "fail", label: "Service worker", detail: "arrêté" },
				{ id: "clock", status: "skip", label: "Horloge", detail: "" },
			]),
		);
		expect(currentAlerts(state).map((check) => check.id)).toEqual(["service.worker", "disk./"]);
	});
});

describe("stateDirectory", () => {
	it("only accepts an absolute directory", () => {
		expect(stateDirectory({ MENTAZIA_STATE_DIR: "/srv/state" })).toBe("/srv/state");
		expect(stateDirectory({ MENTAZIA_STATE_DIR: "../etc" })).toBe(DEFAULT_STATE_DIR);
		expect(stateDirectory({})).toBe(DEFAULT_STATE_DIR);
	});
});

function readable(value: ReturnType<typeof hostState>) {
	return value as unknown as Parameters<typeof currentAlerts>[0];
}
