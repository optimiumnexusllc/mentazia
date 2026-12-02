/**
 * Keyword positions on Google and Bing, independent of the customer's Search
 * Console: any keyword, any market, the brand and its competitors on the same
 * results page, and whether Google's AI Overview cites them.
 */

import type { KeywordAiOverview, KeywordCompetitorRank } from "../db/schema";

/** Results read per check: positions beyond are reported as "beyond 30". */
export const RANK_DEPTH = 30;
/** Keywords a brand can follow. */
export const RANK_KEYWORD_LIMIT = 100;

export interface Market {
	code: string;
	fr: string;
	en: string;
	/** DataForSEO location code (Google Ads geotarget id). */
	location: number;
	language: string;
}

/** Markets offered in the app, French-speaking Africa first. Location codes are Google Ads geotargets. */
export const MARKETS: Market[] = [
	{ code: "CI", fr: "Côte d’Ivoire", en: "Côte d’Ivoire", location: 2384, language: "fr" },
	{ code: "SN", fr: "Sénégal", en: "Senegal", location: 2686, language: "fr" },
	{ code: "CM", fr: "Cameroun", en: "Cameroon", location: 2120, language: "fr" },
	{ code: "BJ", fr: "Bénin", en: "Benin", location: 2204, language: "fr" },
	{ code: "TG", fr: "Togo", en: "Togo", location: 2768, language: "fr" },
	{ code: "BF", fr: "Burkina Faso", en: "Burkina Faso", location: 2854, language: "fr" },
	{ code: "ML", fr: "Mali", en: "Mali", location: 2466, language: "fr" },
	{ code: "NE", fr: "Niger", en: "Niger", location: 2562, language: "fr" },
	{ code: "GN", fr: "Guinée", en: "Guinea", location: 2324, language: "fr" },
	{ code: "GA", fr: "Gabon", en: "Gabon", location: 2266, language: "fr" },
	{ code: "CG", fr: "Congo", en: "Republic of the Congo", location: 2178, language: "fr" },
	{ code: "CD", fr: "RD Congo", en: "DR Congo", location: 2180, language: "fr" },
	{ code: "MG", fr: "Madagascar", en: "Madagascar", location: 2450, language: "fr" },
	{ code: "MA", fr: "Maroc", en: "Morocco", location: 2504, language: "fr" },
	{ code: "TN", fr: "Tunisie", en: "Tunisia", location: 2788, language: "fr" },
	{ code: "DZ", fr: "Algérie", en: "Algeria", location: 2012, language: "fr" },
	{ code: "FR", fr: "France", en: "France", location: 2250, language: "fr" },
	{ code: "BE", fr: "Belgique", en: "Belgium", location: 2056, language: "fr" },
	{ code: "CH", fr: "Suisse", en: "Switzerland", location: 2756, language: "fr" },
	{ code: "LU", fr: "Luxembourg", en: "Luxembourg", location: 2442, language: "fr" },
	{ code: "CA", fr: "Canada", en: "Canada", location: 2124, language: "fr" },
	{ code: "NG", fr: "Nigeria", en: "Nigeria", location: 2566, language: "en" },
	{ code: "GH", fr: "Ghana", en: "Ghana", location: 2288, language: "en" },
	{ code: "KE", fr: "Kenya", en: "Kenya", location: 2404, language: "en" },
	{ code: "ZA", fr: "Afrique du Sud", en: "South Africa", location: 2710, language: "en" },
	{ code: "GB", fr: "Royaume-Uni", en: "United Kingdom", location: 2826, language: "en" },
	{ code: "US", fr: "États-Unis", en: "United States", location: 2840, language: "en" },
];

export const RANK_LANGUAGES = ["fr", "en"] as const;
export type RankDevice = "mobile" | "desktop";

export function marketFor(code: string | null | undefined): Market | undefined {
	return MARKETS.find((market) => market.code === code?.toUpperCase());
}

/** The market a brand most likely targets: its country domain (.ci, .sn…), else France or the US by language. */
export function defaultMarket(website: string, locale: "fr" | "en" = "fr"): Market {
	let tld = "";
	try {
		tld = new URL(website).hostname.split(".").pop()?.toUpperCase() ?? "";
	} catch {}
	const byTld = marketFor(tld === "UK" ? "GB" : tld);
	return byTld ?? (marketFor(locale === "fr" ? "FR" : "US") as Market);
}

export function bareHost(value: string): string {
	try {
		const host = value.includes("://") ? new URL(value).hostname : (value.split("/")[0] ?? "");
		return host.toLowerCase().replace(/^www\./, "");
	} catch {
		return value.toLowerCase();
	}
}

/** True when `host` is `domain` or one of its subdomains. */
export function onDomain(host: string, domains: readonly string[]): boolean {
	const bare = bareHost(host);
	return domains.some((domain) => {
		const target = bareHost(domain);
		return target !== "" && (bare === target || bare.endsWith(`.${target}`));
	});
}

interface SerpItem {
	type?: string;
	rank_group?: number;
	domain?: string;
	url?: string;
	items?: unknown;
	references?: unknown;
}

export interface SerpResult {
	items?: SerpItem[] | null;
}

export interface CompetitorDomains {
	name: string;
	domains: string[];
}

export interface RankReading {
	position: number | null;
	url: string | null;
	competitors: KeywordCompetitorRank[];
	aiOverview: KeywordAiOverview | null;
}

/** Every reference URL inside an AI Overview, however deep DataForSEO nests them. */
export function overviewReferences(node: unknown, out: string[] = []): string[] {
	if (Array.isArray(node)) {
		for (const child of node) overviewReferences(child, out);
	} else if (node && typeof node === "object") {
		const record = node as Record<string, unknown>;
		if (record.type === "ai_overview_reference" && typeof record.url === "string") out.push(record.url);
		for (const key of ["items", "references", "components"]) overviewReferences(record[key], out);
	}
	return out;
}

function bestOrganic(items: SerpItem[], domains: readonly string[]): { position: number | null; url: string | null } {
	const hit = items.find((item) => item.type === "organic" && onDomain(item.domain ?? item.url ?? "", domains));
	return { position: hit?.rank_group ?? null, url: hit?.url ?? null };
}

function readOverview(
	items: SerpItem[],
	brandDomains: readonly string[],
	competitors: readonly CompetitorDomains[],
): KeywordAiOverview | null {
	const overviews = items.filter((item) => item.type === "ai_overview");
	if (overviews.length === 0) return null;
	const urls = [...new Set(overviewReferences(overviews))];
	const cited = urls.find((url) => onDomain(url, brandDomains)) ?? null;
	return {
		cited: cited !== null,
		citedUrl: cited,
		competitors: competitors
			.filter((competitor) => urls.some((url) => onDomain(url, competitor.domains)))
			.map((competitor) => competitor.name),
		sources: urls.length,
	};
}

/** Reads one results page: the brand's best organic position, its competitors', and the AI Overview. */
export function readSerp(
	result: SerpResult | null,
	brandDomains: readonly string[],
	competitors: readonly CompetitorDomains[],
	withOverview: boolean,
): RankReading {
	const items = result?.items ?? [];
	const own = bestOrganic(items, brandDomains);
	return {
		...own,
		competitors: competitors.map((competitor) => ({
			name: competitor.name,
			...bestOrganic(items, competitor.domains),
		})),
		aiOverview: withOverview ? readOverview(items, brandDomains, competitors) : null,
	};
}

/** Cleans what people type or paste: trims, collapses spaces, drops duplicates and over-long lines. */
export function cleanKeywords(input: string | readonly string[]): string[] {
	const lines = typeof input === "string" ? input.split(/[\n,;]+/) : input;
	const seen = new Set<string>();
	const out: string[] = [];
	for (const line of lines) {
		const keyword = line.replace(/\s+/g, " ").trim();
		const key = keyword.toLowerCase();
		if (keyword.length < 2 || keyword.length > 150 || seen.has(key)) continue;
		seen.add(key);
		out.push(keyword);
	}
	return out;
}

/** Search queries worth tracking: not already followed, and not the brand's own name (it ranks first anyway). */
export function suggestKeywords(
	queries: readonly { key: string; impressions: number }[],
	tracked: readonly string[],
	brandTerms: readonly string[],
	limit = 15,
): string[] {
	const followed = new Set(tracked.map((keyword) => keyword.toLowerCase()));
	const terms = brandTerms.map((term) => term.toLowerCase()).filter((term) => term.length >= 3);
	return [...queries]
		.sort((a, b) => b.impressions - a.impressions)
		.map((query) => query.key.trim())
		.filter((key) => key && !followed.has(key.toLowerCase()) && !terms.some((term) => key.toLowerCase().includes(term)))
		.filter((key, index, all) => all.indexOf(key) === index)
		.slice(0, limit);
}

export interface RankPoint {
	position: number | null;
	checkedAt: string;
}

/** Positive when the brand moved up (from 8 to 5 is +3); null when either reading is missing. */
export function rankChange(latest: number | null, previous: number | null | undefined): number | null {
	if (previous === undefined) return null;
	if (latest === null && previous === null) return null;
	const beyond = RANK_DEPTH + 1;
	return (previous ?? beyond) - (latest ?? beyond);
}
