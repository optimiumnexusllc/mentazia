/**
 * "Ce que les communautés disent": the threads, videos and review pages AI
 * actually cites in its answers, whether they name the brand, how the answers
 * citing them speak of it, and what to do about each. Nothing is ever posted for
 * the brand: the suggestions are for a person to act on.
 */

import { sql } from "drizzle-orm";
import { db } from "../db/db";
import { communitySnapshots } from "../db/schema-lab";
import { brandContext } from "../search-engines/brand-context";
import { judgePage, type SourceVerdict } from "../search-engines/cited-sources";
import { bareHost, onDomain } from "../search-engines/ranks";
import { safeFetch } from "../site-audit/safe-fetch";

export type CommunityKind = "forum" | "video" | "reviews" | "social";

export type CommunityAction =
	| "reply-thread"
	| "answer-question"
	| "answer-criticism"
	| "publish-video"
	| "pitch-creator"
	| "ask-reviews"
	| "answer-reviews"
	| "keep-up";

export interface CommunitySource {
	url: string;
	domain: string;
	title: string | null;
	kind: CommunityKind;
	citations: number;
	models: string[];
	verdict: SourceVerdict;
	competitors: string[];
	/** Answers citing this page that named the brand, and how they spoke of it. */
	answers: { runs: number; mentioned: number; positive: number; negative: number };
	action: CommunityAction;
}

export interface CommunitySnapshot {
	sources: CommunitySource[];
	periodDays: number;
	checkedAt: string;
}

const PERIOD_DAYS = 60;
const MAX_SOURCES = 25;
const DAY_MS = 86_400_000;
const FETCH_TIMEOUT_MS = 10_000;
const FETCH_MAX_BYTES = 1_500_000;
const FETCHERS = 4;
/** Some pages are classified as communities but not kept; reading twice the list leaves room. */
const CANDIDATE_FACTOR = 2;
const HTTP_OK_FROM = 200;
const HTTP_OK_TO = 300;

const VIDEO_DOMAINS = ["youtube.com", "youtu.be", "vimeo.com", "tiktok.com", "dailymotion.com"];
const REVIEW_DOMAINS = [
	"trustpilot.com",
	"avis-verifies.com",
	"tripadvisor.com",
	"tripadvisor.fr",
	"g2.com",
	"capterra.com",
	"yelp.com",
];
const FORUM_DOMAINS = [
	"reddit.com",
	"quora.com",
	"stackexchange.com",
	"stackoverflow.com",
	"commentcamarche.net",
	"doctissimo.fr",
	"jeuxvideo.com",
];
const SOCIAL_DOMAINS = ["facebook.com", "linkedin.com", "x.com", "twitter.com", "instagram.com", "threads.net"];

/** The community kind of a cited page, from its domain first and the stored page classification second. */
export function communityKind(url: string, pageType: string, category: string): CommunityKind | null {
	const host = bareHost(url);
	if (onDomain(host, VIDEO_DOMAINS) || pageType === "video") return "video";
	if (onDomain(host, REVIEW_DOMAINS) || category === "reviews" || pageType === "review") return "reviews";
	if (onDomain(host, FORUM_DOMAINS) || pageType === "forum") return "forum";
	if (onDomain(host, SOCIAL_DOMAINS) || category === "social") return "social";
	return null;
}

type ActionInput = Pick<CommunitySource, "verdict" | "competitors" | "answers">;

const named = (s: ActionInput) => s.verdict === "link" || s.verdict === "mention";

const ACTIONS: Record<CommunityKind, (s: ActionInput) => CommunityAction> = {
	video: (s) => {
		if (named(s)) return "keep-up";
		return s.competitors.length ? "pitch-creator" : "publish-video";
	},
	reviews: (s) => {
		if (s.answers.negative > 0) return "answer-reviews";
		return s.verdict === "link" ? "keep-up" : "ask-reviews";
	},
	forum: (s) => {
		if (s.answers.negative > 0) return "answer-criticism";
		if (named(s)) return "keep-up";
		return s.competitors.length ? "reply-thread" : "answer-question";
	},
	social: (s) => {
		if (s.answers.negative > 0) return "answer-criticism";
		return s.verdict === "absent" ? "answer-question" : "keep-up";
	},
};

export function suggestAction(
	kind: CommunityKind,
	source: Pick<CommunitySource, "verdict" | "competitors" | "answers">,
): CommunityAction {
	return ACTIONS[kind](source);
}

interface Row {
	url: string;
	domain: string;
	title: string | null;
	pageType: string;
	category: string;
	citations: number;
	models: string[];
	runs: number;
	mentioned: number;
	positive: number;
	negative: number;
}

async function citedCommunityPages(brandId: string, since: Date): Promise<Row[]> {
	const result = await db.execute(sql`
		SELECT cp.url, cp.domain, cp.title, cp.page_type AS "pageType", cp.static_category AS "category",
			count(*)::int AS citations,
			array_agg(DISTINCT c.model) AS models,
			count(DISTINCT c.prompt_run_id)::int AS runs,
			count(DISTINCT c.prompt_run_id) FILTER (WHERE m.brand_mentioned)::int AS mentioned,
			count(DISTINCT c.prompt_run_id) FILTER (WHERE m.assessments->'brand'->>'sentiment' = 'positive')::int AS positive,
			count(DISTINCT c.prompt_run_id) FILTER (WHERE m.assessments->'brand'->>'sentiment' = 'negative')::int AS negative
		FROM citations c
		JOIN cited_pages cp ON cp.id = c.page_id
		LEFT JOIN run_mentions m ON m.run_id = c.prompt_run_id
		WHERE c.brand_id = ${brandId} AND c.created_at >= ${since.toISOString()}::timestamptz
			AND (cp.page_type IN ('forum', 'video', 'review') OR cp.static_category IN ('reviews', 'social'))
		GROUP BY cp.url, cp.domain, cp.title, cp.page_type, cp.static_category
		ORDER BY count(*) DESC
		LIMIT ${MAX_SOURCES * CANDIDATE_FACTOR}
	`);
	return result.rows as unknown as Row[];
}

export type HtmlFetcher = (url: string) => Promise<string | null>;

const fetchHtml: HtmlFetcher = async (url) => {
	const page = await safeFetch(new URL(url), {
		accept: "text/html,*/*",
		timeoutMs: FETCH_TIMEOUT_MS,
		maxBytes: FETCH_MAX_BYTES,
	}).catch(() => null);
	return page && page.status >= HTTP_OK_FROM && page.status < HTTP_OK_TO ? page.body : null;
};

/** Reads the cited pages (four at a time) and stores the view. */
export async function syncCommunities(
	brandId: string,
	deps: { fetcher?: HtmlFetcher; now?: Date } = {},
): Promise<CommunitySnapshot> {
	const now = deps.now ?? new Date();
	const fetcher = deps.fetcher ?? fetchHtml;
	const context = await brandContext(brandId);
	const rows = (await citedCommunityPages(brandId, new Date(now.getTime() - PERIOD_DAYS * DAY_MS)))
		.map((row) => ({ row, kind: communityKind(row.url, row.pageType, row.category) }))
		.filter((entry): entry is { row: Row; kind: CommunityKind } => entry.kind !== null)
		.slice(0, MAX_SOURCES);
	const judgeOne = async (entry: { row: Row; kind: CommunityKind }): Promise<CommunitySource> => {
		const html = await fetcher(entry.row.url).catch(() => null);
		const page = html
			? judgePage(html, context, context.competitors)
			: { verdict: "unreachable" as const, competitors: [] };
		const answers = {
			runs: entry.row.runs,
			mentioned: entry.row.mentioned,
			positive: entry.row.positive,
			negative: entry.row.negative,
		};
		return {
			url: entry.row.url,
			domain: bareHost(entry.row.domain || entry.row.url),
			title: entry.row.title,
			kind: entry.kind,
			citations: entry.row.citations,
			models: entry.row.models ?? [],
			...page,
			answers,
			action: suggestAction(entry.kind, { ...page, answers }),
		};
	};
	const batches = Array.from({ length: Math.ceil(rows.length / FETCHERS) }, (_, i) =>
		rows.slice(i * FETCHERS, (i + 1) * FETCHERS),
	);
	const judged = await batches.reduce<Promise<CommunitySource[]>>(
		async (previous, batch) => [...(await previous), ...(await Promise.all(batch.map(judgeOne)))],
		Promise.resolve([]),
	);
	judged.sort((a, b) => b.citations - a.citations);
	const snapshot: CommunitySnapshot = { sources: judged, periodDays: PERIOD_DAYS, checkedAt: now.toISOString() };
	await db
		.insert(communitySnapshots)
		.values({ brandId, data: snapshot, checkedAt: now })
		.onConflictDoUpdate({ target: communitySnapshots.brandId, set: { data: snapshot, checkedAt: now } });
	return snapshot;
}

export async function latestCommunities(brandId: string): Promise<CommunitySnapshot | null> {
	const [row] = await db
		.select({ data: communitySnapshots.data })
		.from(communitySnapshots)
		.where(sql`${communitySnapshots.brandId} = ${brandId}`)
		.limit(1);
	return (row?.data as CommunitySnapshot | undefined) ?? null;
}
