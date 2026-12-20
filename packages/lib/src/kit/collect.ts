/**
 * Gathers a brand's signals from what Mentazia already stores (answers, facts,
 * citations, search engines, accuracy) and from a fresh read of its site.
 * Whatever lives in the web app (the site audit, the cited-domain ranking) is
 * passed in, so this module stays usable from the worker too.
 */

import { and, desc, eq, gte, sql } from "drizzle-orm";
import { citationsOfBrand, hostOnDomains } from "../citations/brand-sql";
import { brandMarket } from "../content/market";
import { fanoutQueries, promptVisibility } from "../content/signals";
import { db } from "../db/db";
import { citations, prompts } from "../db/schema";
import { aiCollectSettings } from "../db/schema-ai-bots";
import { listErrors, listFacts } from "../facts";
import { productLocale } from "../markets";
import type { BacklinksSnapshot } from "../search-engines/backlinks-sync";
import { brandContext } from "../search-engines/brand-context";
import type { CitedSourcesSnapshot } from "../search-engines/cited-sources";
import { unindexedPages } from "../search-engines/coverage-sync";
import {
	type BingSnapshot,
	type GoogleSnapshot,
	latestSnapshot,
	searchSettings,
	siteSitemap,
} from "../search-engines/sync";
import { safeFetch } from "../site-audit/safe-fetch";
import type { AuditSignal, KitLocale, KitProfile, KitSignals } from "./signals";
import { type PageFetcher, scanSite } from "./site-scan";
import { findWikidataItem, type WikidataFetch } from "./wikidata";

export interface CollectDeps {
	audit: () => Promise<AuditSignal[] | null>;
	citedDomains: () => Promise<{ domain: string; count: number }[]>;
	fetchPage?: PageFetcher;
	sitemap?: (website: string) => Promise<string[]>;
	wikidata?: WikidataFetch;
	now?: Date;
}

const DAY_MS = 86_400_000;
const VISIBILITY_DAYS = 30;
const CITATION_DAYS = 60;
const OWN_PAGE_ROWS = 200;
const SITEMAP_URLS = 2000;
const PAGE_TIMEOUT_MS = 10_000;
const PAGE_MAX_BYTES = 1_500_000;
const SEARCH_QUERIES = 100;

const defaultFetchPage: PageFetcher = async (url) => {
	const page = await safeFetch(new URL(url), {
		accept: "text/html,*/*",
		timeoutMs: PAGE_TIMEOUT_MS,
		maxBytes: PAGE_MAX_BYTES,
	});
	return page ? { status: page.status, body: page.body } : null;
};

const defaultSitemap = async (website: string): Promise<string[]> =>
	(await siteSitemap(website)).map((entry) => entry.url).slice(0, SITEMAP_URLS);

async function ownCitedPages(brandId: string, domains: string[], since: Date) {
	const rows = await db
		.select({ url: citations.url, domain: citations.domain, count: sql<number>`count(*)::int` })
		.from(citations)
		.innerJoin(prompts, eq(prompts.id, citations.promptId))
		.where(
			and(
				eq(citations.brandId, brandId),
				citationsOfBrand(brandId),
				gte(citations.createdAt, since),
				hostOnDomains(citations.domain, domains),
			),
		)
		.groupBy(citations.url, citations.domain)
		.orderBy(desc(sql`count(*)`))
		.limit(OWN_PAGE_ROWS);
	return rows.map((row) => ({ url: row.url, citations: row.count }));
}

async function searchQueries(brandId: string): Promise<KitSignals["searchQueries"]> {
	const [google, bing] = await Promise.all([
		latestSnapshot<GoogleSnapshot>(brandId, "google").catch(() => null),
		latestSnapshot<BingSnapshot>(brandId, "bing").catch(() => null),
	]);
	const fromGoogle = (google?.data.performance.queries ?? []).map((row) => ({
		query: row.key,
		impressions: row.impressions,
		position: row.position,
	}));
	const fromBing = (bing?.data.queries ?? []).map((row) => ({
		query: row.query,
		impressions: row.impressions,
		position: row.position,
	}));
	return [...fromGoogle, ...fromBing].sort((a, b) => b.impressions - a.impressions).slice(0, SEARCH_QUERIES);
}

async function connections(brandId: string): Promise<KitSignals["connections"]> {
	const [settings, [collect]] = await Promise.all([
		searchSettings(brandId),
		db
			.select({ lastEventAt: aiCollectSettings.lastEventAt })
			.from(aiCollectSettings)
			.where(eq(aiCollectSettings.brandId, brandId))
			.limit(1),
	]);
	return {
		searchConsole: Boolean(settings?.googleProperty && settings.googleStatus === "ok"),
		bing: Boolean(settings?.bingSiteUrl && settings.bingStatus === "ok"),
		indexNow: Boolean(settings?.indexnowEnabled),
		aiTraffic: Boolean(collect?.lastEventAt),
	};
}

export async function collectSignals(brandId: string, profile: KitProfile, deps: CollectDeps): Promise<KitSignals> {
	const now = deps.now ?? new Date();
	const [context, place, facts, visibility, errors, audit, citedDomains] = await Promise.all([
		brandContext(brandId),
		brandMarket(brandId),
		listFacts(brandId),
		promptVisibility(brandId, new Date(now.getTime() - VISIBILITY_DAYS * DAY_MS)),
		listErrors(brandId).catch(() => []),
		deps.audit().catch(() => null),
		deps.citedDomains().catch(() => []),
	]);
	const language: KitLocale = productLocale(place.language);
	const [fanout, cited, backlinks, unindexed, queries, linked, ownPages, sitemapUrls, wikidata] = await Promise.all([
		fanoutQueries(brandId, new Date(now.getTime() - VISIBILITY_DAYS * DAY_MS)),
		latestSnapshot<CitedSourcesSnapshot>(brandId, "cited-sources").catch(() => null),
		latestSnapshot<BacklinksSnapshot>(brandId, "backlinks").catch(() => null),
		unindexedPages(brandId).catch(() => []),
		searchQueries(brandId),
		connections(brandId),
		ownCitedPages(brandId, context.domains, new Date(now.getTime() - CITATION_DAYS * DAY_MS)),
		(deps.sitemap ?? defaultSitemap)(context.website).catch(() => []),
		findWikidataItem(context.name, context.domains, place.language, deps.wikidata),
	]);
	const origin = new URL(context.website.includes("://") ? context.website : `https://${context.website}`).origin;
	const site = await scanSite(
		origin,
		sitemapUrls,
		ownPages.map((page) => page.url),
		deps.fetchPage ?? defaultFetchPage,
	).catch(() => null);
	return {
		brand: {
			name: context.name,
			website: origin,
			domains: context.domains,
			aliases: context.terms.slice(1),
			country: place.market.code,
			countryName: place.market[language],
			language,
			marketLanguage: place.language,
		},
		profile: { city: place.market.city, ...profile },
		facts: facts.map((item) => ({
			category: item.category,
			label: item.label,
			value: item.value,
			evidence: item.evidence,
		})),
		competitors: context.competitors,
		prompts: visibility,
		fanout,
		searchQueries: queries,
		audit,
		site: site?.pages.length ? site : null,
		citedDomains,
		citedSources: cited?.data.sources ?? [],
		ownCitedPages: ownPages,
		accuracyErrors: errors.map((error) => ({
			factLabel: error.factLabel,
			stated: error.stated,
			expected: error.expected,
			occurrences: error.occurrences,
			sources: error.sources,
		})),
		unindexedPages: unindexed,
		linkGap: (backlinks?.data.gap ?? []).map((row) => ({ domain: row.domain, competitors: row.competitors })),
		connections: linked,
		wikidata,
	};
}
