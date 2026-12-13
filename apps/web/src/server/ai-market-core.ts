/** Split from ai-market-fn.ts so integration tests reach it without a request context. */

import { getModelMeta } from "@workspace/config/models";
import { type ModelConfig, parseScrapeTargets } from "@workspace/config/scrape-targets";
import { db } from "@workspace/lib/db/db";
import { brands, promptRuns } from "@workspace/lib/db/schema";
import { MARKETS, type MarketLanguage, resolveAiLocale } from "@workspace/lib/markets";
import { type ExpectedLocalization, expectedLocalization } from "@workspace/lib/providers";
import { type MarketCoverage, marketCoverage } from "@workspace/lib/providers/market-coverage";
import { and, eq, gt, sql } from "drizzle-orm";

/** Long enough to cover a weekly cadence twice. */
const RECENT_MS = 14 * 86_400_000;

export interface AiMarketTarget {
	model: string;
	label: string;
	provider: string;
	expected: ExpectedLocalization;
}

export interface AiMarketView {
	country: string;
	language: MarketLanguage;
	deduced: boolean;
	markets: { code: string; name: string }[];
	targets: AiMarketTarget[];
	/** For every country, which of the brand's platforms would read it without localization. */
	coverage: Record<string, MarketCoverage>;
	/** Runs of the last two weeks read for the current market, and those a provider couldn't localize. */
	recent: { runs: number; unlocalized: { label: string; runs: number }[] };
}

function brandTargets(enabledModels: string[] | null): ModelConfig[] {
	try {
		const configs = parseScrapeTargets(process.env.SCRAPE_TARGETS);
		return enabledModels === null ? configs : configs.filter((config) => enabledModels.includes(config.model));
	} catch {
		return [];
	}
}

export async function aiMarketView(brandId: string, locale: "fr" | "en"): Promise<AiMarketView | null> {
	const brand = await db.query.brands.findFirst({ where: eq(brands.id, brandId) });
	if (!brand) return null;
	const resolved = resolveAiLocale(brand);
	const market = { country: resolved.country, language: resolved.language };

	const since = new Date(Date.now() - RECENT_MS);
	const rows = await db
		.select({
			model: promptRuns.model,
			localization: promptRuns.aiLocalization,
			runs: sql<number>`count(*)::int`,
		})
		.from(promptRuns)
		.where(
			and(
				eq(promptRuns.brandId, brandId),
				gt(promptRuns.createdAt, since),
				eq(promptRuns.aiCountry, market.country),
				eq(promptRuns.aiLanguage, market.language),
			),
		)
		.groupBy(promptRuns.model, promptRuns.aiLocalization);

	const unlocalized = rows
		.filter((row) => row.localization === "none")
		.reduce((byLabel, row) => {
			const label = getModelMeta(row.model).label;
			return byLabel.set(label, (byLabel.get(label) ?? 0) + row.runs);
		}, new Map<string, number>());

	const configs = brandTargets(brand.enabledModels);
	const labelled = configs.map((config) => ({ config, label: getModelMeta(config.model).label }));
	return {
		...market,
		deduced: resolved.deduced,
		markets: MARKETS.map((entry) => ({ code: entry.code, name: locale === "fr" ? entry.fr : entry.en })),
		targets: labelled.map(({ config, label }) => ({
			model: config.model,
			label,
			provider: config.provider,
			expected: expectedLocalization(config, market),
		})),
		coverage: await marketCoverage(labelled, MARKETS, market),
		recent: {
			runs: rows.reduce((sum, row) => sum + row.runs, 0),
			unlocalized: [...unlocalized].map(([label, runs]) => ({ label, runs })),
		},
	};
}

/** Null clears the choice, so the market is deduced from the website again. Applies from the next runs. */
export async function saveAiMarket(
	brandId: string,
	market: { country: string; language: MarketLanguage } | null,
): Promise<void> {
	await db
		.update(brands)
		.set({ aiCountry: market?.country ?? null, aiLanguage: market?.language ?? null, updatedAt: new Date() })
		.where(eq(brands.id, brandId));
}
