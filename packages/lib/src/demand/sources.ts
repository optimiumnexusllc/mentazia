/**
 * Questions people and assistants really asked, for the brand's market:
 * Search Console (question-like queries over 90 days, read live; the last sync's
 * top queries otherwise), Bing's last sync, the searches assistants ran while
 * answering tracked prompts, and Google's "People also ask".
 */

import { contentWords } from "../content/keywords";
import { fanoutQueries } from "../content/signals";
import { questionQueries } from "../search-engines/google";
import { searchConsoleRefusal } from "../search-engines/site-ownership";
import {
	type BingSnapshot,
	type GoogleSnapshot,
	googleServiceAccount,
	latestSnapshot,
	searchSettings,
} from "../search-engines/sync";
import { monthlyFrom } from "./estimate";
import { peopleAlsoAsk } from "./serp";

const DAY_MS = 86_400_000;
const FANOUT_DAYS = 60;
const LIVE_DAYS = 90;
const SNAPSHOT_DAYS = 28;
/** Below this many meaningful words, a query is a keyword, not a question. */
const MIN_WORDS = 2;

export interface RealQuery {
	query: string;
	/** Monthly impressions (Search Console, Bing), times searched by assistants (fan-out), 0 for PAA. */
	monthly: number;
	origin: "search-console" | "bing" | "fanout" | "people-also-ask";
}

export interface RealQueries {
	queries: RealQuery[];
	/** Which sources answered. */
	sources: RealQuery["origin"][];
}

async function searchConsoleQueries(
	brandId: string,
	now: Date,
	fetcher: typeof fetch | undefined,
): Promise<RealQuery[]> {
	const account = googleServiceAccount();
	const settings = await searchSettings(brandId);
	const property = settings?.googleProperty;
	if (account && property && !(await searchConsoleRefusal(brandId, property))) {
		try {
			const rows = await questionQueries(account, property, now, fetcher);
			return rows.map((row) => ({
				query: row.key,
				monthly: monthlyFrom(row.impressions, LIVE_DAYS),
				origin: "search-console" as const,
			}));
		} catch {
			// The last sync's queries are still worth reading when the live call fails.
		}
	}
	const snapshot = await latestSnapshot<GoogleSnapshot>(brandId, "google");
	return (snapshot?.data.performance.queries ?? []).map((row) => ({
		query: row.key,
		monthly: monthlyFrom(row.impressions, SNAPSHOT_DAYS),
		origin: "search-console" as const,
	}));
}

async function bingRows(brandId: string): Promise<RealQuery[]> {
	const snapshot = await latestSnapshot<BingSnapshot>(brandId, "bing");
	return (snapshot?.data.queries ?? []).map((row) => ({
		query: row.query,
		monthly: monthlyFrom(row.impressions, SNAPSHOT_DAYS),
		origin: "bing" as const,
	}));
}

export async function realQueries(
	brandId: string,
	options: { now?: Date; fetcher?: typeof fetch } = {},
): Promise<RealQueries> {
	const now = options.now ?? new Date();
	const [google, bing, fanout, paa] = await Promise.all([
		searchConsoleQueries(brandId, now, options.fetcher),
		bingRows(brandId),
		fanoutQueries(brandId, new Date(now.getTime() - FANOUT_DAYS * DAY_MS)),
		peopleAlsoAsk(brandId),
	]);
	const queries: RealQuery[] = [
		...google,
		...bing,
		...fanout.map((row) => ({ query: row.query, monthly: row.runs, origin: "fanout" as const })),
		...paa.map((row) => ({ query: row.question, monthly: 0, origin: "people-also-ask" as const })),
	].filter((row) => contentWords(row.query).length >= MIN_WORDS);
	const sources = [...new Set(queries.map((row) => row.origin))];
	return { queries, sources };
}
