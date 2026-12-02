/**
 * Inbound links from DataForSEO's link index (the whole web, not only what Bing
 * reports), compared with competitors, plus the "link gap": sites that link to
 * competitors and not to the brand.
 */

import { dfsPost } from "./dataforseo";
import { bareHost } from "./ranks";

export interface LinkSummary {
	target: string;
	backlinks: number;
	referringDomains: number;
	referringMainDomains: number;
	nofollowDomains: number;
	/** 0–100: DataForSEO's authority score for the target. */
	rank: number;
	brokenBacklinks: number;
	spamScore: number;
}

export interface ReferringDomain {
	domain: string;
	rank: number;
	backlinks: number;
	firstSeen: string | null;
	lostDate: string | null;
	spamScore: number;
}

interface RawSummary {
	target?: string;
	backlinks?: number;
	referring_domains?: number;
	referring_main_domains?: number;
	referring_domains_nofollow?: number;
	rank?: number;
	broken_backlinks?: number;
	backlinks_spam_score?: number;
}

interface RawDomain {
	domain?: string;
	rank?: number;
	backlinks?: number;
	first_seen?: string | null;
	lost_date?: string | null;
	backlinks_spam_score?: number;
}

export function parseSummary(target: string, raw: RawSummary | null): LinkSummary {
	return {
		target,
		backlinks: raw?.backlinks ?? 0,
		referringDomains: raw?.referring_domains ?? 0,
		referringMainDomains: raw?.referring_main_domains ?? 0,
		nofollowDomains: raw?.referring_domains_nofollow ?? 0,
		rank: raw?.rank ?? 0,
		brokenBacklinks: raw?.broken_backlinks ?? 0,
		spamScore: raw?.backlinks_spam_score ?? 0,
	};
}

/** "2026-11-04 08:12:00 +00:00" → ISO, or null. */
export function dfsDate(value: string | null | undefined): string | null {
	if (!value) return null;
	const date = new Date(
		value
			.replace(" ", "T")
			.replace(" +00:00", "Z")
			.replace(/ ([+-]\d{2}):(\d{2})$/, "$1:$2"),
	);
	return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function parseDomains(raw: { items?: RawDomain[] | null } | null): ReferringDomain[] {
	return (raw?.items ?? [])
		.filter((item) => item.domain)
		.map((item) => ({
			domain: item.domain as string,
			rank: item.rank ?? 0,
			backlinks: item.backlinks ?? 0,
			firstSeen: dfsDate(item.first_seen),
			lostDate: dfsDate(item.lost_date),
			spamScore: item.backlinks_spam_score ?? 0,
		}));
}

/** DataForSEO's date filter format. */
export function dfsDay(date: Date): string {
	return `${date.toISOString().slice(0, 10)} 00:00:00 +00:00`;
}

const COMMON = { include_subdomains: true, exclude_internal_backlinks: true, rank_scale: "one_hundred" };

export async function linkSummary(target: string, fetcher?: typeof fetch): Promise<LinkSummary> {
	const domain = bareHost(target);
	return parseSummary(
		domain,
		await dfsPost<RawSummary>("/backlinks/summary/live", { target: domain, ...COMMON }, fetcher),
	);
}

export async function referringDomains(
	target: string,
	options: { limit?: number; status?: "live" | "lost"; filters?: unknown[]; orderBy?: string[] } = {},
	fetcher?: typeof fetch,
): Promise<ReferringDomain[]> {
	const raw = await dfsPost<{ items?: RawDomain[] }>(
		"/backlinks/referring_domains/live",
		{
			target: bareHost(target),
			...COMMON,
			limit: options.limit ?? 100,
			backlinks_status_type: options.status ?? "live",
			order_by: options.orderBy ?? ["rank,desc"],
			...(options.filters ? { filters: options.filters } : {}),
		},
		fetcher,
	);
	return parseDomains(raw);
}

export interface GapDomain {
	domain: string;
	rank: number;
	/** Competitors this site links to. */
	competitors: string[];
}

/**
 * Sites that link to competitors and not to the brand, the ones linking to the most
 * competitors first. `brandDomains` is the brand's referring domains as far as known.
 */
export function linkGap(
	competitorDomains: readonly { name: string; domains: ReferringDomain[] }[],
	brandReferring: ReadonlySet<string>,
	ownDomains: readonly string[],
	limit = 30,
): GapDomain[] {
	const gap = new Map<string, GapDomain>();
	const own = new Set(ownDomains.map(bareHost));
	for (const competitor of competitorDomains) {
		for (const domain of competitor.domains) {
			const key = bareHost(domain.domain);
			if (brandReferring.has(key) || own.has(key) || domain.spamScore >= 60) continue;
			const entry = gap.get(key) ?? { domain: key, rank: domain.rank, competitors: [] };
			if (!entry.competitors.includes(competitor.name)) entry.competitors.push(competitor.name);
			entry.rank = Math.max(entry.rank, domain.rank);
			gap.set(key, entry);
		}
	}
	return [...gap.values()]
		.sort((a, b) => b.competitors.length - a.competitors.length || b.rank - a.rank)
		.slice(0, limit);
}
