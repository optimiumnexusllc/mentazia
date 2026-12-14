import { MAINTENANCE_OFF } from "@workspace/lib/maintenance/state";
import { afterEach, describe, expect, it, vi } from "vitest";
import { collectInstanceFacts, detailedHealthResponse, hasHealthDetailsAccess } from "@/lib/health-details";

const TOKEN_LENGTH = 64;
const TOKEN = "a".repeat(TOKEN_LENGTH);
const APPLIED = 57;
const HTTP_OK = 200;
const HTTP_UNAVAILABLE = 503;

function request(authorization?: string): Request {
	return new Request("http://127.0.0.1:3000/api/health", {
		headers: authorization ? { Authorization: authorization } : {},
	});
}

const facts = async () => ({
	migrationsApplied: APPLIED,
	lastMigrationAt: "2026-12-10T10:00:00.000Z",
	workerLastJobAt: "2026-12-14T09:55:00.000Z",
	maintenance: false,
	databaseSuperuser: false,
});

describe("hasHealthDetailsAccess", () => {
	it("opens the details only to the configured bearer token", () => {
		expect(hasHealthDetailsAccess(request(`Bearer ${TOKEN}`), TOKEN)).toBe(true);
		expect(hasHealthDetailsAccess(request(), TOKEN)).toBe(false);
		expect(hasHealthDetailsAccess(request(`Bearer ${"b".repeat(TOKEN_LENGTH)}`), TOKEN)).toBe(false);
		expect(hasHealthDetailsAccess(request(`Basic ${TOKEN}`), TOKEN)).toBe(false);
		expect(hasHealthDetailsAccess(request(`Bearer ${TOKEN.slice(1)}`), TOKEN)).toBe(false);
	});

	it("never opens them when no token, or a guessable one, is configured", () => {
		expect(hasHealthDetailsAccess(request("Bearer none"), undefined)).toBe(false);
		expect(hasHealthDetailsAccess(request("Bearer none"), "none")).toBe(false);
		expect(hasHealthDetailsAccess(request("Bearer "), "")).toBe(false);
		expect(hasHealthDetailsAccess(request("Bearer short"), "short")).toBe(false);
	});
});

describe("detailedHealthResponse", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("reports the instance's state without any setting's value", async () => {
		const response = await detailedHealthResponse({
			ping: async () => [{ "?column?": 1 }],
			facts,
			version: "1.4.0",
			env: { DEPLOYMENT_MODE: "local", DATABASE_URL: "postgres://user:hunter2@db/x" },
		});
		expect(response.status).toBe(HTTP_OK);
		expect(response.headers.get("Cache-Control")).toBe("private, no-store");
		expect(response.headers.get("Vary")).toBe("Authorization");
		const body = await response.json();
		expect(body).toMatchObject({
			status: "ok",
			version: "1.4.0",
			migrationsApplied: APPLIED,
			workerLastJobAt: "2026-12-14T09:55:00.000Z",
			maintenance: false,
		});
		expect(body.missingConfig).toContain("BETTER_AUTH_SECRET");
		expect(JSON.stringify(body)).not.toContain("hunter2");
	});

	it("answers 503 with empty facts when the database is down", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const readFacts = vi.fn(facts);
		const response = await detailedHealthResponse({
			ping: async () => {
				throw new Error('password authentication failed for user "postgres"');
			},
			facts: readFacts,
			version: "1.4.0",
			env: { DEPLOYMENT_MODE: "local" },
		});
		expect(response.status).toBe(HTTP_UNAVAILABLE);
		const body = await response.json();
		expect(body).toMatchObject({ status: "unavailable", databaseMs: null, migrationsApplied: null });
		expect(JSON.stringify(body)).not.toContain("password");
		expect(readFacts).not.toHaveBeenCalled();
	});
});

describe("collectInstanceFacts", () => {
	it("reads missing tables as unknown instead of failing", async () => {
		const query = vi.fn(async () => ({ rows: [{ migrations: false, jobs: false, superuser: true }] }));
		const result = await collectInstanceFacts(query, async () => MAINTENANCE_OFF);
		expect(result).toEqual({
			migrationsApplied: null,
			lastMigrationAt: null,
			workerLastJobAt: null,
			maintenance: false,
			databaseSuperuser: true,
		});
		expect(query).toHaveBeenCalledTimes(1);
	});

	it("counts scheduled maintenance windows as active", async () => {
		const now = new Date("2026-12-14T10:00:00Z");
		const query = async () => ({ rows: [{ migrations: false, jobs: false }] });
		const scheduled = {
			...MAINTENANCE_OFF,
			startsAt: new Date("2026-12-14T09:00:00Z"),
			endsAt: new Date("2026-12-14T11:00:00Z"),
		};
		expect((await collectInstanceFacts(query, async () => scheduled, now)).maintenance).toBe(true);
		const broken = async () => {
			throw new Error("down");
		};
		expect((await collectInstanceFacts(query, broken, now)).maintenance).toBeNull();
	});
});
