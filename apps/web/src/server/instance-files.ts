/**
 * Reads the host's monitoring files from MENTAZIA_STATE_DIR, mounted read-only into the web container. The app
 * never talks to Docker; it only reads these files, and treats anything it cannot parse as absent.
 */

import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { pool } from "@workspace/lib/db/db";
import { readMaintenance } from "@workspace/lib/maintenance/store";
import type { z } from "zod";
import { collectInstanceFacts, type InstanceFacts } from "@/lib/health-details";
import { type GoLiveReport, goLiveSchema, type HostState, hostStateSchema, STATE_STALE_MS } from "@/lib/instance-state";

export const DEFAULT_STATE_DIR = "/var/lib/mentazia";
/** Half a megabyte: far above a real state file, low enough to never load something unexpected. */
const MAX_FILE_BYTES = 524_288;

export type FileProblem = "missing" | "unreadable";

export interface InstanceFiles {
	host: HostState | null;
	hostProblem: FileProblem | null;
	/** The newest state is older than STATE_STALE_MS: what it says may no longer be true. */
	stale: boolean;
	goLive: GoLiveReport | null;
}

async function readJson<T>(
	file: string,
	schema: z.ZodType<T>,
): Promise<{ value: T | null; problem: FileProblem | null }> {
	try {
		const info = await stat(file);
		if (!info.isFile() || info.size > MAX_FILE_BYTES) return { value: null, problem: "unreadable" };
		const parsed = schema.safeParse(JSON.parse(await readFile(file, "utf8")));
		return parsed.success ? { value: parsed.data, problem: null } : { value: null, problem: "unreadable" };
	} catch (error) {
		const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
		return { value: null, problem: missing ? "missing" : "unreadable" };
	}
}

export function stateDirectory(env: Record<string, string | undefined> = process.env): string {
	const configured = env.MENTAZIA_STATE_DIR?.trim();
	return configured && path.isAbsolute(configured) ? configured : DEFAULT_STATE_DIR;
}

export async function readInstanceFiles(dir: string, now = new Date()): Promise<InstanceFiles> {
	const [host, goLive] = await Promise.all([
		readJson(path.join(dir, "state.json"), hostStateSchema),
		readJson(path.join(dir, "go-live-latest.json"), goLiveSchema),
	]);
	const generated = host.value ? Date.parse(host.value.generatedAt) : Number.NaN;
	return {
		host: host.value,
		hostProblem: host.problem,
		stale: host.value !== null && (Number.isNaN(generated) || now.getTime() - generated > STATE_STALE_MS),
		goLive: goLive.value,
	};
}

export interface InstanceStatusView extends InstanceFiles {
	app: { version: string; facts: InstanceFacts | null };
	stateDir: string;
	readAt: string;
}

async function liveFacts(): Promise<InstanceFacts | null> {
	try {
		return await collectInstanceFacts((text) => pool.query(text), readMaintenance);
	} catch (error) {
		console.error("[admin/instance] database facts unavailable:", error);
		return null;
	}
}

export async function loadInstanceStatus(now = new Date()): Promise<InstanceStatusView> {
	const stateDir = stateDirectory();
	const [files, facts] = await Promise.all([readInstanceFiles(stateDir, now), liveFacts()]);
	return { ...files, app: { version: __APP_VERSION__, facts }, stateDir, readAt: now.toISOString() };
}
