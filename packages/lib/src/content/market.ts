import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { brandSearchSettings, brands } from "../db/schema";
import { defaultMarket, type Market, marketFor } from "../search-engines/ranks";

export interface BrandMarket {
	market: Market;
	language: string;
}

/**
 * The country and language a brand's demand is measured in. Today: the market
 * chosen for keyword positions, else the one its domain suggests. Kept apart so
 * it can read the brand's own AI market once `brands` carries one.
 */
export async function brandMarket(brandId: string, locale: "fr" | "en" = "fr"): Promise<BrandMarket> {
	const [row] = await db
		.select({
			website: brands.website,
			rankCountry: brandSearchSettings.rankCountry,
			rankLanguage: brandSearchSettings.rankLanguage,
		})
		.from(brands)
		.leftJoin(brandSearchSettings, eq(brandSearchSettings.brandId, brands.id))
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!row) throw new Error("brand");
	const market = marketFor(row.rankCountry) ?? defaultMarket(row.website, locale);
	return { market, language: row.rankLanguage ?? market.language };
}
