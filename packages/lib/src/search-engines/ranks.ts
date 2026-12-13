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

export { defaultMarket, MARKETS, type Market, marketFor } from "../markets";

export const RANK_LANGUAGES = ["fr", "en"] as const;
export type RankDevice = "mobile" | "desktop";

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
