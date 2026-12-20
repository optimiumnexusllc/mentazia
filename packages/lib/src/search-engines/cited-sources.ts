/**
 * The pages AI assistants cite when they answer the brand's questions are the links
 * and mentions that count most for GEO. For each, Mentazia checks whether the page
 * links to the brand, only names it, or ignores it while naming competitors.
 * Free: it reads the pages directly, no link index needed.
 */

import { and, desc, eq, gte, not, sql } from "drizzle-orm";
import { citationsOfBrand, hostOnDomains } from "../citations/brand-sql";
import { db } from "../db/db";
import { citations } from "../db/schema";
import { decodeEntities } from "../site-audit/html";
import { safeFetch } from "../site-audit/safe-fetch";
import { brandContext } from "./brand-context";
import { bareHost, type CompetitorDomains, onDomain } from "./ranks";
import { saveSettings, storeSnapshot } from "./sync";

export type SourceVerdict = "link" | "mention" | "absent" | "unreachable";

export interface CitedSource {
	url: string;
	domain: string;
	title: string | null;
	citations: number;
	/** Assistants that cited it (chatgpt, perplexity…). */
	models: string[];
	verdict: SourceVerdict;
	/** Competitors the page names or links to. */
	competitors: string[];
}

export interface CitedSourcesSnapshot {
	sources: CitedSource[];
	periodDays: number;
}

const MAX_PAGES = 30;
const PERIOD_DAYS = 60;

function hrefs(html: string): string[] {
	return [...html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi)].map((match) => decodeEntities(match[1] ?? ""));
}

function visibleText(html: string): string {
	return decodeEntities(
		html
			.replace(/<script[\s\S]*?<\/script>/gi, " ")
			.replace(/<style[\s\S]*?<\/style>/gi, " ")
			.replace(/<[^>]+>/g, " "),
	)
		.replace(/\s+/g, " ")
		.toLowerCase();
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whole-word, case-insensitive: "Atlantique" does not match "transatlantique". */
export function namesAny(text: string, terms: readonly string[]): boolean {
	return terms
		.map((term) => term.trim().toLowerCase())
		.filter((term) => term.length >= 3)
		.some((term) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(term)}($|[^\\p{L}\\p{N}])`, "u").test(text));
}

/** What a cited page does for the brand, and which competitors it names. */
export function judgePage(
	html: string,
	brand: { domains: readonly string[]; terms: readonly string[] },
	competitors: readonly CompetitorDomains[],
): { verdict: Exclude<SourceVerdict, "unreachable">; competitors: string[] } {
	const links = hrefs(html).filter((href) => /^https?:\/\//i.test(href));
	const text = visibleText(html);
	const linksTo = (domains: readonly string[]) => links.some((href) => onDomain(href, domains));
	const verdict = linksTo(brand.domains) ? "link" : namesAny(text, brand.terms) ? "mention" : "absent";
	return {
		verdict,
		competitors: competitors
			.filter((rival) => linksTo(rival.domains) || namesAny(text, [rival.name]))
			.map((rival) => rival.name),
	};
}

/** The most cited outside pages of the last 60 days: not the brand's own site nor a competitor's. */
async function mostCited(brandId: string, exclude: readonly string[], now: Date) {
	const since = new Date(now.getTime() - PERIOD_DAYS * 86_400_000);
	const rows = await db
		.select({
			url: citations.url,
			domain: citations.domain,
			title: sql<string | null>`max(${citations.title})`,
			count: sql<number>`count(*)::int`,
			models: sql<string[]>`array_agg(distinct ${citations.model})`,
		})
		.from(citations)
		.where(
			and(
				eq(citations.brandId, brandId),
				citationsOfBrand(brandId),
				gte(citations.createdAt, since),
				not(hostOnDomains(citations.domain, exclude)),
			),
		)
		.groupBy(citations.url, citations.domain)
		.orderBy(desc(sql`count(*)`))
		.limit(MAX_PAGES * 3);
	return rows.filter((row) => !onDomain(row.domain || row.url, exclude)).slice(0, MAX_PAGES);
}

export async function syncCitedSources(brandId: string, now = new Date()): Promise<CitedSourcesSnapshot> {
	const context = await brandContext(brandId);
	const pages = await mostCited(
		brandId,
		[...context.domains, ...context.competitors.flatMap((rival) => rival.domains)],
		now,
	);
	const sources: CitedSource[] = [];
	let next = 0;
	await Promise.all(
		Array.from({ length: 4 }, async () => {
			while (next < pages.length) {
				const page = pages[next++];
				if (!page) break;
				const fetched = await safeFetch(new URL(page.url), {
					accept: "text/html,*/*",
					timeoutMs: 10_000,
					maxBytes: 1_500_000,
				}).catch(() => null);
				const judged =
					fetched && fetched.status >= 200 && fetched.status < 300
						? judgePage(fetched.body, context, context.competitors)
						: { verdict: "unreachable" as const, competitors: [] };
				sources.push({
					url: page.url,
					domain: bareHost(page.domain || page.url),
					title: page.title,
					citations: page.count,
					models: page.models ?? [],
					...judged,
				});
			}
		}),
	);
	sources.sort((a, b) => b.citations - a.citations);
	const snapshot = { sources, periodDays: PERIOD_DAYS };
	await storeSnapshot(brandId, "cited-sources", snapshot);
	await saveSettings(brandId, { citedSourcesCheckedAt: now });
	return snapshot;
}
