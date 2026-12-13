/**
 * The monthly barometer run: every enabled panel, each public question once per configured engine, within a
 * monthly call budget. Off unless BAROMETER_ENABLED=1.
 */

import { parseScrapeTargets } from "@workspace/config/scrape-targets";
import { and, eq, isNull, lt, sql, sum } from "drizzle-orm";
import { db } from "../../db/db";
import { barometerAnswers, barometerPanels, barometerSnapshots } from "../../db/schema-proof";
import { getProvider } from "../../providers";
import type { ModelConfig } from "../../providers/types";
import { extractorFor, extractRun } from "../../text-extraction";
import { brandsNamed, computeSnapshot } from "./compute";

export const DEFAULT_MAX_CALLS_PER_MONTH = 300;

export function barometerEnabled(env: Record<string, string | undefined> = process.env): boolean {
	return env.BAROMETER_ENABLED === "1";
}

export function monthOf(date: Date): string {
	return date.toISOString().slice(0, 7);
}

/** BAROMETER_TARGETS (same format as SCRAPE_TARGETS), else the instance's SCRAPE_TARGETS; configured providers only. */
export function barometerTargets(env: Record<string, string | undefined> = process.env): ModelConfig[] {
	const raw = env.BAROMETER_TARGETS?.trim() || env.SCRAPE_TARGETS;
	try {
		return parseScrapeTargets(raw).filter(
			(target) => target.provider !== "stub" && getProvider(target.provider).isConfigured(),
		);
	} catch {
		return [];
	}
}

export function monthlyBudget(env: Record<string, string | undefined> = process.env): number {
	const value = Number(env.BAROMETER_MAX_CALLS_PER_MONTH);
	return Number.isInteger(value) && value >= 0 ? value : DEFAULT_MAX_CALLS_PER_MONTH;
}

async function callsThisMonth(month: string): Promise<number> {
	const [row] = await db
		.select({ n: sum(barometerAnswers.attempts) })
		.from(barometerAnswers)
		.where(eq(barometerAnswers.month, month));
	return Number(row?.n ?? 0);
}

type Asker = (
	target: ModelConfig,
	prompt: string,
	locale: { country: string; language: string },
) => Promise<{ text: string | null; localization: string | null }>;

const askProvider: Asker = async (target, prompt, locale) => {
	const provider = getProvider(target.provider);
	const result = await provider.run(target.model, prompt, {
		webSearch: target.webSearch,
		version: target.version,
		locale,
	});
	const { textContent } = extractRun(
		result.rawOutput,
		extractorFor({ provider: target.provider, model: target.model }),
	);
	return { text: textContent, localization: result.localization?.method ?? null };
};

export interface BarometerRunResult {
	panels: number;
	calls: number;
	skippedForBudget: number;
	snapshots: number;
}

/** Reads that succeeded this month; a failed one is asked again on a later run. */
async function answeredThisMonth(panelId: string, month: string): Promise<Set<string>> {
	const rows = await db
		.select({ model: barometerAnswers.model, provider: barometerAnswers.provider, prompt: barometerAnswers.prompt })
		.from(barometerAnswers)
		.where(
			and(eq(barometerAnswers.panelId, panelId), eq(barometerAnswers.month, month), isNull(barometerAnswers.error)),
		);
	return new Set(rows.map((row) => `${row.provider}|${row.model}|${row.prompt}`));
}

/** Reads what is missing for the month, then (re)computes each panel's snapshot. Resumable: answers are kept as they come. */
export async function runBarometer(
	options: {
		now?: Date;
		panelId?: string;
		ask?: Asker;
		targets?: ModelConfig[];
		env?: Record<string, string | undefined>;
	} = {},
): Promise<BarometerRunResult> {
	const env = options.env ?? process.env;
	const now = options.now ?? new Date();
	const month = monthOf(now);
	const targets = options.targets ?? barometerTargets(env);
	const ask = options.ask ?? askProvider;
	const budget = monthlyBudget(env) - (await callsThisMonth(month));
	const panels = await db
		.select()
		.from(barometerPanels)
		.where(options.panelId ? eq(barometerPanels.id, options.panelId) : eq(barometerPanels.enabled, true));
	const result: BarometerRunResult = { panels: panels.length, calls: 0, skippedForBudget: 0, snapshots: 0 };
	const budgetLeft = { value: budget };
	for (const panel of panels) {
		await readPanel(panel, month, targets, ask, budgetLeft, result);
		await snapshotPanel(panel, month, now);
		result.snapshots += 1;
	}
	return result;
}

type Panel = typeof barometerPanels.$inferSelect;

async function askOnce(ask: Asker, target: ModelConfig, prompt: string, panel: Panel, month: string): Promise<void> {
	const answer: { text: string | null; localization: string | null; error?: string } = await ask(target, prompt, {
		country: panel.country,
		language: panel.language,
	}).catch((error: unknown) => ({
		text: null,
		localization: null,
		error: error instanceof Error ? error.message.slice(0, 300) : String(error),
	}));
	const reading = {
		text: answer.text,
		mentioned: answer.text ? brandsNamed(answer.text, panel.brands) : [],
		localization: answer.localization,
		error: answer.error ?? (answer.text?.trim() ? null : "empty answer"),
		createdAt: new Date(),
	};
	await db
		.insert(barometerAnswers)
		.values({ panelId: panel.id, month, model: target.model, provider: target.provider, prompt, ...reading })
		.onConflictDoUpdate({
			target: [
				barometerAnswers.panelId,
				barometerAnswers.month,
				barometerAnswers.provider,
				barometerAnswers.model,
				barometerAnswers.prompt,
			],
			set: { ...reading, attempts: sql`${barometerAnswers.attempts} + 1` },
		});
}

async function readPanel(
	panel: Panel,
	month: string,
	targets: readonly ModelConfig[],
	ask: Asker,
	budget: { value: number },
	result: BarometerRunResult,
): Promise<void> {
	const done = await answeredThisMonth(panel.id, month);
	const missing = panel.prompts.flatMap((prompt) =>
		targets
			.filter((target) => !done.has(`${target.provider}|${target.model}|${prompt}`))
			.map((target) => ({ prompt, target })),
	);
	for (const { prompt, target } of missing) {
		if (budget.value <= 0) {
			result.skippedForBudget += 1;
			continue;
		}
		budget.value -= 1;
		result.calls += 1;
		await askOnce(ask, target, prompt, panel, month);
	}
}

export async function snapshotPanel(
	panel: typeof barometerPanels.$inferSelect,
	month: string,
	now = new Date(),
): Promise<void> {
	const answers = await db
		.select({
			model: barometerAnswers.model,
			prompt: barometerAnswers.prompt,
			text: barometerAnswers.text,
			localization: barometerAnswers.localization,
		})
		.from(barometerAnswers)
		.where(and(eq(barometerAnswers.panelId, panel.id), eq(barometerAnswers.month, month)));
	const data = computeSnapshot({
		month,
		sector: { fr: panel.sectorFr, en: panel.sectorEn },
		country: panel.country,
		language: panel.language,
		brands: panel.brands,
		answers,
		now,
	});
	await db
		.insert(barometerSnapshots)
		.values({ panelId: panel.id, month, data })
		.onConflictDoUpdate({
			target: [barometerSnapshots.panelId, barometerSnapshots.month],
			set: { data, createdAt: now },
		});
}

/** Answers older than 13 months are dropped; the snapshots stay. */
export async function pruneBarometerAnswers(now = new Date()): Promise<void> {
	const cutoff = new Date(now.getTime() - 400 * 86_400_000);
	await db.delete(barometerAnswers).where(lt(barometerAnswers.createdAt, cutoff));
}
