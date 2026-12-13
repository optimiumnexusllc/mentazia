import { MARKETS, type Market } from "../markets";
import { getProvider } from "./index";
import type { AiLocale, ExpectedLocalization } from "./localization";
import type { ModelConfig } from "./types";

export interface CoverageTarget {
	config: ModelConfig;
	label: string;
}

/** How a country fares across the targets a brand reads: all localized, some, or none. */
export type CoverageLevel = "full" | "partial" | "none";

export interface MarketCoverage {
	level: CoverageLevel;
	/** Labels of the targets that would read this country without localization. */
	unlocalized: string[];
}

/**
 * What one target does for a country: its expectation, settled by the provider's
 * live country list when it has one (the list is the one `localization.ts` caches).
 */
function settled(expected: ExpectedLocalization, served: Set<string> | null, country: string): ExpectedLocalization {
	if (expected !== "varies" || !served) return expected;
	return served.has(country) ? "native" : "none";
}

function levelOf(unlocalized: number, targets: number): CoverageLevel {
	if (unlocalized === 0) return "full";
	return unlocalized === targets ? "none" : "partial";
}

/**
 * For every market, which of the targets would read it unlocalized. A target whose
 * provider list can't be read counts as localized: the run itself will say otherwise.
 * The brand's chosen market is judged in its chosen language (Bing serves fr-CH, not it-CH);
 * every other country in its own first language.
 */
export async function marketCoverage(
	targets: CoverageTarget[],
	markets: readonly Market[] = MARKETS,
	chosen?: AiLocale,
): Promise<Record<string, MarketCoverage>> {
	const lists = await Promise.all(
		targets.map(async ({ config }) => (await getProvider(config.provider).servedCountries?.(config)) ?? null),
	);
	return Object.fromEntries(
		markets.map((market) => {
			const language = chosen?.country === market.code ? chosen.language : market.language;
			const locale = { country: market.code, language };
			const unlocalized = targets
				.filter(({ config }, index) => {
					const expected = getProvider(config.provider).expectedLocalization?.(config, locale) ?? "none";
					return settled(expected, lists[index] ?? null, market.code) === "none";
				})
				.map((target) => target.label);
			const coverage: MarketCoverage = {
				level: levelOf(unlocalized.length, targets.length),
				unlocalized: [...new Set(unlocalized)],
			};
			return [market.code, coverage];
		}),
	);
}
