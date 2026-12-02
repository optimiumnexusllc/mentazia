import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { brands, competitors } from "../db/schema";
import { bareHost, type CompetitorDomains } from "./ranks";

export interface BrandContext {
	name: string;
	website: string;
	domains: string[];
	terms: string[];
	competitors: CompetitorDomains[];
}

/** The brand's own domains and names, and its competitors' (those with at least one domain). */
export async function brandContext(brandId: string): Promise<BrandContext> {
	const [brand] = await db.select().from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!brand) throw new Error("brand");
	const rivals = await db
		.select({ name: competitors.name, domains: competitors.domains })
		.from(competitors)
		.where(eq(competitors.brandId, brandId));
	const domains = [...new Set([brand.website, ...brand.additionalDomains].map(bareHost).filter(Boolean))];
	return {
		name: brand.name,
		website: brand.website,
		domains,
		terms: [brand.name, ...brand.aliases],
		competitors: rivals
			.map((rival) => ({ name: rival.name, domains: [...new Set(rival.domains.map(bareHost).filter(Boolean))] }))
			.filter((rival) => rival.domains.length > 0),
	};
}
