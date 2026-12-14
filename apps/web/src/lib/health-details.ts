/**
 * The detailed /api/health answer, for the server's own monitoring only: given to a request that carries
 * MONITOR_HEALTH_TOKEN as a bearer token, never to anyone else (the public answer stays `{"status":"ok"}`).
 * It names settings and counts, never their values.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { getEnvValidationState } from "@workspace/config/env";
import { isMaintenanceActive, type MaintenanceSettings } from "@workspace/lib/maintenance/state";

const MIN_TOKEN_LENGTH = 32;
const DETAILS_TIMEOUT_MS = 5_000;
const MS_PER_SECOND = 1_000;
const HTTP_OK = 200;
const HTTP_UNAVAILABLE = 503;
const STARTED_AT = Date.now();
// One bearer credential and nothing else: "Bearer 3f9a…" matches, "Bearer a b" and "Basic 3f9a…" do not.
// https://regex101.com/?regex=%5EBearer%20(%5CS%2B)%24&testString=Bearer%203f9a
const BEARER = /^Bearer (\S+)$/;

function digest(value: string): Buffer {
	return createHash("sha256").update(value).digest();
}

export function hasHealthDetailsAccess(request: Request, token = process.env.MONITOR_HEALTH_TOKEN): boolean {
	if (!token || token.length < MIN_TOKEN_LENGTH) return false;
	const presented = BEARER.exec(request.headers.get("authorization") ?? "")?.[1];
	if (!presented) return false;
	return timingSafeEqual(digest(presented), digest(token));
}

export interface InstanceFacts {
	migrationsApplied: number | null;
	lastMigrationAt: string | null;
	workerLastJobAt: string | null;
	maintenance: boolean | null;
	/** Whether the app's own database role is a superuser (it should use the restricted application role). */
	databaseSuperuser: boolean | null;
}

const NO_FACTS: InstanceFacts = {
	migrationsApplied: null,
	lastMigrationAt: null,
	workerLastJobAt: null,
	maintenance: null,
	databaseSuperuser: null,
};

type Query = (text: string) => Promise<{ rows: Record<string, unknown>[] }>;

function isoOrNull(value: unknown): string | null {
	if (value === null || value === undefined) return null;
	const date = value instanceof Date ? value : new Date(typeof value === "string" ? value : Number(value));
	return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Tables that do not exist yet (fresh database, worker never started) read as null, not as an error. */
export async function collectInstanceFacts(
	query: Query,
	readMaintenance: () => Promise<MaintenanceSettings>,
	now = new Date(),
): Promise<InstanceFacts> {
	const { rows } = await query(
		"SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS migrations, to_regclass('pgboss.job') IS NOT NULL AS jobs, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser",
	);
	const present = rows[0] ?? {};
	const facts: InstanceFacts = {
		...NO_FACTS,
		databaseSuperuser: typeof present.superuser === "boolean" ? present.superuser : null,
	};
	if (present.migrations) {
		const migrations = await query(
			"SELECT count(*)::int AS applied, max(created_at)::text AS last FROM drizzle.__drizzle_migrations",
		);
		facts.migrationsApplied = Number(migrations.rows[0]?.applied ?? 0);
		facts.lastMigrationAt = isoOrNull(migrations.rows[0]?.last);
	}
	if (present.jobs) {
		const jobs = await query("SELECT max(completed_on) AS last FROM pgboss.job WHERE state IN ('completed', 'failed')");
		facts.workerLastJobAt = isoOrNull(jobs.rows[0]?.last);
	}
	try {
		facts.maintenance = isMaintenanceActive(await readMaintenance(), now);
	} catch {
		facts.maintenance = null;
	}
	return facts;
}

export interface HealthDetails extends InstanceFacts {
	status: "ok" | "unavailable";
	version: string;
	uptimeSeconds: number;
	databaseMs: number | null;
	missingConfig: string[];
}

function missingConfig(env: Record<string, string | undefined>): string[] {
	try {
		return getEnvValidationState(env).missing.map((entry) => entry.id);
	} catch {
		return ["DEPLOYMENT_MODE"];
	}
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
	});
	try {
		return await Promise.race([work, timeout]);
	} finally {
		clearTimeout(timer);
	}
}

async function factsOrEmpty(read: () => Promise<InstanceFacts>): Promise<InstanceFacts> {
	try {
		return await withTimeout(read(), DETAILS_TIMEOUT_MS);
	} catch {
		return NO_FACTS;
	}
}

export async function detailedHealthResponse(options: {
	ping: () => Promise<unknown>;
	facts: () => Promise<InstanceFacts>;
	version: string;
	env?: Record<string, string | undefined>;
}): Promise<Response> {
	const started = performance.now();
	let databaseMs: number | null = null;
	try {
		await withTimeout(Promise.resolve(options.ping()), DETAILS_TIMEOUT_MS);
		databaseMs = Math.round(performance.now() - started);
	} catch (error) {
		console.error("[health] database check failed:", error);
	}
	const facts = databaseMs === null ? NO_FACTS : await factsOrEmpty(options.facts);
	const body: HealthDetails = {
		status: databaseMs === null ? "unavailable" : "ok",
		version: options.version,
		uptimeSeconds: Math.round((Date.now() - STARTED_AT) / MS_PER_SECOND),
		databaseMs,
		...facts,
		missingConfig: missingConfig(options.env ?? process.env),
	};
	return Response.json(body, {
		status: body.status === "ok" ? HTTP_OK : HTTP_UNAVAILABLE,
		headers: { "Cache-Control": "private, no-store", Vary: "Authorization" },
	});
}
