/**
 * Real demand behind tracked prompts: each prompt's keywords and the monthly
 * volumes DataForSEO estimates for them, refreshed once a month by the worker.
 */

import { and, asc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "../db/db";
import { brands, prompts } from "../db/schema";
import { brandContentSettings, type MonthlyVolume, promptDemand } from "../db/schema-content";
import { dataForSeoConfigured, dataForSeoErrorCode } from "../search-engines/dataforseo";
import { extractKeywords } from "./keywords";
import { type BrandMarket, brandMarket } from "./market";
import { saveContentSettings } from "./settings";
import { cachedVolumes, type KeywordVolume, VOLUME_MAX_AGE_DAYS } from "./volumes";

const DAY_MS = 86_400_000;

export interface Demand {
	aiVolume: number | null;
	googleVolume: number | null;
	trend: MonthlyVolume[];
	trendSource: "ai" | "google" | null;
}

function strongest(
	keywords: readonly string[],
	volumes: ReadonlyMap<string, KeywordVolume>,
	pick: (volume: KeywordVolume) => number | null,
): KeywordVolume | null {
	return keywords
		.map((keyword) => volumes.get(keyword.toLowerCase()))
		.filter((volume): volume is KeywordVolume => volume !== undefined && pick(volume) !== null)
		.reduce<KeywordVolume | null>(
			(best, volume) => (best === null || (pick(volume) ?? 0) > (pick(best) ?? 0) ? volume : best),
			null,
		);
}

/**
 * The keywords of one prompt are wordings of the same need, so its demand is the
 * largest of theirs, not their sum.
 */
export function demandFor(keywords: readonly string[], volumes: ReadonlyMap<string, KeywordVolume>): Demand {
	const ai = strongest(keywords, volumes, (volume) => volume.aiVolume);
	const google = strongest(keywords, volumes, (volume) => volume.googleVolume);
	const trends = [
		{ source: "ai" as const, trend: ai?.aiTrend ?? [] },
		{ source: "google" as const, trend: google?.googleTrend ?? [] },
	];
	const chosen = trends.find((entry) => entry.trend.length > 0);
	return {
		aiVolume: ai?.aiVolume ?? null,
		googleVolume: google?.googleVolume ?? null,
		trend: chosen?.trend ?? [],
		trendSource: chosen?.source ?? null,
	};
}

/** Change over the trend: the last three months against the first three. Null without enough data. */
const TREND_WINDOW = 3;
const TREND_MIN_MONTHS = TREND_WINDOW + TREND_WINDOW;
export function trendChange(trend: readonly MonthlyVolume[]): number | null {
	const values = trend.map((month) => month.volume).filter((volume): volume is number => volume !== null);
	if (values.length < TREND_MIN_MONTHS) return null;
	const average = (list: number[]) => list.reduce((sum, value) => sum + value, 0) / list.length;
	const before = average(values.slice(0, TREND_WINDOW));
	const after = average(values.slice(-TREND_WINDOW));
	if (before === 0) return after === 0 ? 0 : null;
	return (after - before) / before;
}

export type DemandRefresh =
	| { ok: true; prompts: number; keywords: number; costUsd: number; partial: { ai?: string; google?: string } }
	| { ok: false; code: string };

function errorLabel(errors: { ai?: string; google?: string }): string | null {
	if (errors.ai) return `ai-${errors.ai}`;
	if (errors.google) return `google-${errors.google}`;
	return null;
}

type PromptRow = { id: string; value: string };
type DemandRow = typeof promptDemand.$inferSelect;

function keywordsOf(prompt: PromptRow, stored: DemandRow | undefined, place: BrandMarket): string[] {
	const reusable =
		stored &&
		stored.promptValue === prompt.value &&
		stored.locationCode === place.market.location &&
		stored.languageCode === place.language;
	return reusable ? stored.keywords : extractKeywords(prompt.value);
}

export async function refreshPromptDemand(
	brandId: string,
	options: { fetcher?: typeof fetch; now?: Date; force?: boolean } = {},
): Promise<DemandRefresh> {
	const now = options.now ?? new Date();
	if (!dataForSeoConfigured()) {
		await saveContentSettings(brandId, { demandError: "not-configured" });
		return { ok: false, code: "not-configured" };
	}
	const place = await brandMarket(brandId);
	const [rows, stored] = await Promise.all([
		db
			.select({ id: prompts.id, value: prompts.value })
			.from(prompts)
			.where(and(eq(prompts.brandId, brandId), eq(prompts.enabled, true))),
		db.select().from(promptDemand).where(eq(promptDemand.brandId, brandId)),
	]);
	const storedById = new Map(stored.map((row) => [row.promptId, row]));
	const planned = rows.map((prompt) => ({ prompt, keywords: keywordsOf(prompt, storedById.get(prompt.id), place) }));
	try {
		const result = await cachedVolumes(
			planned.flatMap((entry) => entry.keywords),
			place,
			{ fetcher: options.fetcher, now, force: options.force },
		);
		const values = planned.map(({ prompt, keywords }) => ({
			promptId: prompt.id,
			brandId,
			promptValue: prompt.value,
			keywords,
			locationCode: place.market.location,
			languageCode: place.language,
			...demandFor(keywords, result.volumes),
			checkedAt: now,
		}));
		if (values.length > 0) {
			await db
				.insert(promptDemand)
				.values(values)
				.onConflictDoUpdate({
					target: promptDemand.promptId,
					set: {
						promptValue: sql`excluded.prompt_value`,
						keywords: sql`excluded.keywords`,
						locationCode: sql`excluded.location_code`,
						languageCode: sql`excluded.language_code`,
						aiVolume: sql`excluded.ai_volume`,
						googleVolume: sql`excluded.google_volume`,
						trend: sql`excluded.trend`,
						trendSource: sql`excluded.trend_source`,
						checkedAt: sql`excluded.checked_at`,
					},
				});
		}
		await saveContentSettings(brandId, { demandCheckedAt: now, demandError: errorLabel(result.errors) });
		return {
			ok: true,
			prompts: values.length,
			keywords: result.fetched,
			costUsd: result.costUsd,
			partial: result.errors,
		};
	} catch (error) {
		const code = dataForSeoErrorCode(error);
		await saveContentSettings(brandId, { demandError: code });
		return { ok: false, code };
	}
}

export interface PromptDemandRow extends Demand {
	promptId: string;
	value: string;
	enabled: boolean;
	keywords: string[];
	checkedAt: string | null;
	change: number | null;
}

/** Every prompt of the brand with its demand, measured or not yet. */
export async function promptDemandList(brandId: string): Promise<PromptDemandRow[]> {
	const rows = await db
		.select({ prompt: prompts, demand: promptDemand })
		.from(prompts)
		.leftJoin(promptDemand, eq(promptDemand.promptId, prompts.id))
		.where(eq(prompts.brandId, brandId))
		.orderBy(asc(prompts.value));
	return rows.map(({ prompt, demand }) => {
		const current = demand && demand.promptValue === prompt.value ? demand : null;
		const trend = current?.trend ?? [];
		return {
			promptId: prompt.id,
			value: prompt.value,
			enabled: prompt.enabled,
			keywords: current?.keywords ?? extractKeywords(prompt.value),
			aiVolume: current?.aiVolume ?? null,
			googleVolume: current?.googleVolume ?? null,
			trend,
			trendSource: (current?.trendSource as Demand["trendSource"]) ?? null,
			checkedAt: current?.checkedAt?.toISOString() ?? null,
			change: trendChange(trend),
		};
	});
}

export interface DemandRoundResult {
	brands: number;
	refreshed: number;
	failed: number;
	costUsd: number;
}

/** The monthly round: brands whose volumes are a month old, one after the other. */
export async function refreshAllPromptDemand(now = new Date()): Promise<DemandRoundResult> {
	const result: DemandRoundResult = { brands: 0, refreshed: 0, failed: 0, costUsd: 0 };
	if (!dataForSeoConfigured()) return result;
	const stale = new Date(now.getTime() - VOLUME_MAX_AGE_DAYS * DAY_MS);
	const due = await db
		.selectDistinct({ id: brands.id })
		.from(brands)
		.innerJoin(prompts, and(eq(prompts.brandId, brands.id), eq(prompts.enabled, true)))
		.leftJoin(brandContentSettings, eq(brandContentSettings.brandId, brands.id))
		.where(
			and(
				eq(brands.enabled, true),
				or(isNull(brandContentSettings.demandCheckedAt), lt(brandContentSettings.demandCheckedAt, stale)),
			),
		);
	result.brands = due.length;
	return due.reduce(async (previous, brand) => {
		const totals = await previous;
		const outcome = await refreshPromptDemand(brand.id, { now }).catch(() => ({ ok: false, code: "error" }) as const);
		return outcome.ok
			? { ...totals, refreshed: totals.refreshed + 1, costUsd: totals.costUsd + outcome.costUsd }
			: { ...totals, failed: totals.failed + 1 };
	}, Promise.resolve(result));
}
