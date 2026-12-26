/** Gathers the link profile of a brand and its competitors once a week, as one snapshot. */

import {
	dfsDay,
	type GapDomain,
	type LinkSummary,
	linkGap,
	linkSummary,
	type ReferringDomain,
	referringDomains,
} from "./backlinks";
import { brandContext } from "./brand-context";
import { dataForSeoConfigured, dataForSeoErrorCode } from "./dataforseo";
import { bareHost } from "./ranks";
import { saveSettings, storeSnapshot } from "./sync";

export interface BacklinksSnapshot {
	brand: LinkSummary;
	competitors: (LinkSummary & { name: string })[];
	top: ReferringDomain[];
	gained: ReferringDomain[];
	lost: ReferringDomain[];
	gap: GapDomain[];
}

const MAX_COMPETITORS = 5;

/**
 * What one sync is booked at against the brand's DataForSEO budget, rounded up:
 * at most 4 + 2 × MAX_COMPETITORS requests at $0.02, plus their rows.
 */
export const BACKLINKS_SYNC_USD = 0.4;

export async function syncBacklinks(
	brandId: string,
	now = new Date(),
	fetcher?: typeof fetch,
): Promise<{ ok: boolean; code?: string }> {
	if (!dataForSeoConfigured()) return { ok: false, code: "not-configured" };
	try {
		const context = await brandContext(brandId);
		const domain = context.domains[0] ?? bareHost(context.website);
		const since = dfsDay(new Date(now.getTime() - 30 * 86_400_000));
		const rivals = context.competitors.slice(0, MAX_COMPETITORS);
		const [brand, brandDomains, gained, lost, competitorData] = await Promise.all([
			linkSummary(domain, fetcher),
			referringDomains(domain, { limit: 1000 }, fetcher),
			referringDomains(
				domain,
				{ limit: 50, filters: ["first_seen", ">", since], orderBy: ["first_seen,desc"] },
				fetcher,
			),
			referringDomains(
				domain,
				{ limit: 50, status: "lost", filters: ["lost_date", ">", since], orderBy: ["lost_date,desc"] },
				fetcher,
			),
			Promise.all(
				rivals.map(async (rival) => {
					const target = rival.domains[0] as string;
					const [summary, domains] = await Promise.all([
						linkSummary(target, fetcher),
						referringDomains(target, { limit: 200 }, fetcher),
					]);
					return { name: rival.name, summary, domains };
				}),
			),
		]);
		const snapshot: BacklinksSnapshot = {
			brand,
			competitors: competitorData.map((rival) => ({ ...rival.summary, name: rival.name })),
			top: brandDomains.slice(0, 50),
			gained,
			lost,
			gap: linkGap(
				competitorData.map((rival) => ({ name: rival.name, domains: rival.domains })),
				new Set(brandDomains.map((item) => bareHost(item.domain))),
				context.domains,
			),
		};
		await storeSnapshot(brandId, "backlinks", snapshot);
		await saveSettings(brandId, { backlinksCheckedAt: now, backlinksError: null });
		return { ok: true };
	} catch (error) {
		const code = dataForSeoErrorCode(error);
		await saveSettings(brandId, { backlinksCheckedAt: now, backlinksError: code });
		return { ok: false, code };
	}
}
