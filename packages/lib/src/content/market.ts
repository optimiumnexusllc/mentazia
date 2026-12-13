import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { brandSearchSettings, brands } from "../db/schema";
import { isLanguageFor, type Market, marketFor, resolveAiLocale } from "../markets";

export interface BrandMarket {
	market: Market;
	language: string;
}

/**
 * The country and language a brand's demand is measured in: the market its AI
 * answers are read in when chosen, else the one picked for keyword positions,
 * else the one its domain suggests.
 */
export async function brandMarket(brandId: string): Promise<BrandMarket> {
	const [row] = await db
		.select({
			website: brands.website,
			aiCountry: brands.aiCountry,
			aiLanguage: brands.aiLanguage,
			rankCountry: brandSearchSettings.rankCountry,
			rankLanguage: brandSearchSettings.rankLanguage,
		})
		.from(brands)
		.leftJoin(brandSearchSettings, eq(brandSearchSettings.brandId, brands.id))
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!row) throw new Error("brand");
	if (!row.aiCountry) {
		const ranked = marketFor(row.rankCountry);
		if (ranked) {
			return { market: ranked, language: isLanguageFor(ranked, row.rankLanguage) ? row.rankLanguage : ranked.language };
		}
	}
	const resolved = resolveAiLocale(row);
	return { market: resolved.market, language: resolved.language };
}
