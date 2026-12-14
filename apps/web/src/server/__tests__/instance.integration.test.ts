import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/lib/db/db";
import { clearMaintenanceCache, writeMaintenance } from "@workspace/lib/maintenance/store";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/** The console's server function as the browser calls it: straight to the handler. */
vi.mock("@tanstack/react-start", () => ({
	createServerFn: () => ({ handler: (handler: () => Promise<unknown>) => handler }),
}));

const session = { current: { user: { id: "admin-1", role: "admin" }, session: { id: "s" } } };
vi.mock("@/lib/auth/helpers", () => ({
	requirePlatformAdmin: async () => {
		if (session.current.user.role !== "admin") throw new Error("Unauthorized: Admin access required");
		return session.current;
	},
}));

const { Route: healthRoute } = await import("@/routes/api/health/index");
const { getInstanceStatusFn } = await import("@/server/instance-fn");

const TOKEN_LENGTH = 64;
const TOKEN = "f".repeat(TOKEN_LENGTH);
const HTTP_OK = 200;
const migrationsDir = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../../../../../packages/lib/src/db/migrations",
);

type Handler = (input: { request: Request }) => Promise<Response>;
const healthGet = (healthRoute.options.server as { handlers: { GET: Handler } }).handlers.GET;

function healthRequest(authorization?: string) {
	return healthGet({
		request: new Request("https://app.example.test/api/health", {
			headers: authorization ? { Authorization: authorization } : {},
		}),
	});
}

let stateDir: string;
let createdJobTable = false;

beforeAll(async () => {
	stateDir = await mkdtemp(path.join(tmpdir(), "instance-it-"));
	vi.stubEnv("MENTAZIA_STATE_DIR", stateDir);
	vi.stubEnv("MONITOR_HEALTH_TOKEN", TOKEN);
	const existing = await pool.query("SELECT to_regclass('pgboss.job') IS NOT NULL AS present");
	createdJobTable = !existing.rows[0]?.present;
	if (createdJobTable) {
		await pool.query("CREATE SCHEMA IF NOT EXISTS pgboss");
		await pool.query(
			"CREATE TABLE pgboss.job (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, state text, completed_on timestamptz)",
		);
	}
});

afterEach(async () => {
	session.current = { user: { id: "admin-1", role: "admin" }, session: { id: "s" } };
	await writeMaintenance(
		{ enabled: false, scope: "app", messageFr: "", messageEn: "", startsAt: null, endsAt: null },
		"test",
	);
	clearMaintenanceCache();
});

afterAll(async () => {
	if (createdJobTable) await pool.query("DROP SCHEMA IF EXISTS pgboss CASCADE");
	await rm(stateDir, { recursive: true, force: true });
	vi.unstubAllEnvs();
});

describe("/api/health", () => {
	it("tells the public only whether the service is up", async () => {
		const responses = await Promise.all([undefined, "Bearer wrong", `Basic ${TOKEN}`].map(healthRequest));
		expect(responses.map((response) => response.status)).toEqual([HTTP_OK, HTTP_OK, HTTP_OK]);
		expect(await Promise.all(responses.map((response) => response.json()))).toEqual([
			{ status: "ok" },
			{ status: "ok" },
			{ status: "ok" },
		]);
	});

	it("gives the server's monitoring the details, never cached", async () => {
		await pool.query(
			"INSERT INTO pgboss.job (name, state, completed_on) VALUES ('schedule-maintenance', 'completed', now())",
		);
		const response = await healthRequest(`Bearer ${TOKEN}`);
		expect(response.status).toBe(HTTP_OK);
		expect(response.headers.get("Cache-Control")).toBe("private, no-store");
		const body = await response.json();
		const journal = (await readdir(migrationsDir)).filter((file) => file.endsWith(".sql"));
		expect(body.status).toBe("ok");
		expect(body.migrationsApplied).toBe(journal.length);
		expect(body.workerLastJobAt).not.toBeNull();
		expect(body.maintenance).toBe(false);
		expect(typeof body.databaseSuperuser).toBe("boolean");
		expect(Array.isArray(body.missingConfig)).toBe(true);
		expect(JSON.stringify(body)).not.toContain(process.env.DATABASE_URL ?? "never");
	});
});

describe("getInstanceStatusFn", () => {
	it("is reserved to the instance's administrators", async () => {
		session.current = { user: { id: "user-1", role: "user" }, session: { id: "s" } };
		await expect(getInstanceStatusFn()).rejects.toThrow("Unauthorized");
	});

	it("says when the host has not written its state yet, and still reads the database", async () => {
		await writeMaintenance(
			{ enabled: true, scope: "app", messageFr: "", messageEn: "", startsAt: null, endsAt: null },
			"test",
		);
		const view = await getInstanceStatusFn();
		expect(view.hostProblem).toBe("missing");
		expect(view.host).toBeNull();
		expect(view.stateDir).toBe(stateDir);
		expect(view.app.facts?.maintenance).toBe(true);
		expect(view.app.facts?.migrationsApplied).toBeGreaterThan(0);
	});

	it("returns the host's state and the last go-live report", async () => {
		const generatedAt = new Date().toISOString();
		await writeFile(
			path.join(stateDir, "state.json"),
			JSON.stringify({
				schema: 1,
				generatedAt,
				status: "fail",
				domain: "example.test",
				version: { current: "v1.2.0", available: null, runningSince: null },
				migrations: { applied: 1, pending: 0 },
				backup: { lastOkAt: null, verifiedAt: null, verifyOk: null },
				certificates: [],
				disks: [],
				checks: [{ id: "service.worker", status: "fail", label: "Service worker", detail: "arrêté" }],
				monitor: {
					scheduled: true,
					pingConfigured: false,
					lastPingAt: null,
					lastPingCode: null,
					alertingSince: generatedAt,
					notifiedAt: generatedAt,
				},
			}),
		);
		await writeFile(
			path.join(stateDir, "go-live-latest.json"),
			JSON.stringify({
				schema: 1,
				generatedAt,
				report: "go-live-x.md",
				counts: { ok: 1, todo: 0, blocker: 1 },
				items: [{ id: "admin", section: "Application", status: "blocker", title: "Admin", detail: "", action: "a" }],
			}),
		);
		const view = await getInstanceStatusFn();
		expect(view.hostProblem).toBeNull();
		expect(view.stale).toBe(false);
		expect(view.host?.checks[0]?.status).toBe("fail");
		expect(view.goLive?.counts.blocker).toBe(1);
	});
});
