/**
 * What happens before an order, read from the other features' tables: visibility in tracked AI answers (per
 * assistant), visits from AI (collection or GA4), conversions, and which tracked questions cite a landing page.
 * Branded prompts are left out of visibility, as everywhere else.
 */

import { and, gte, lt, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { db } from "../db/db";
import { SYSTEM_TAGS } from "../db/schema";
import { aiConversionDaily, aiGa4Daily, aiReferralDaily } from "../db/schema-ai-bots";
import { revenueChannelDaily } from "../db/schema-roi";

const DAY_LENGTH = 10;
const dayOf = (date: Date) => date.toISOString().slice(0, DAY_LENGTH);

export interface AssistantActivity {
	assistant: string;
	runs: number;
	mentioned: number;
	visits: number;
	conversions: number;
}

export interface Activity {
	byAssistant: AssistantActivity[];
	/** Where visits and conversions come from: the collection (plugin, script, logs) or GA4, never both summed. */
	visitsSource: "collect" | "ga4" | null;
	byLanding: Map<string, number>;
	runs: number;
	mentioned: number;
}

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
	return (await db.execute(query)).rows as T[];
}

function visibilityRows(brandId: string, from: Date, to: Date) {
	return rows<{ model: string; runs: number; mentioned: number }>(sql`
		SELECT r.model, sum(r.runs)::int AS "runs", sum(r.brand_mentioned_runs)::int AS "mentioned"
		FROM rollup_prompt_runs r
		WHERE r.brand_id = ${brandId}
			AND r.bucket >= ${from.toISOString()}::timestamptz AND r.bucket < ${to.toISOString()}::timestamptz
			AND r.prompt_id IN (
				SELECT id FROM prompts
				WHERE brand_id = ${brandId} AND enabled AND NOT (${SYSTEM_TAGS.BRANDED} = ANY(system_tags))
			)
		GROUP BY r.model
	`);
}

function collectRows(brandId: string, from: Date, to: Date) {
	const range = (day: AnyPgColumn) => and(gte(day, dayOf(from)), lt(day, dayOf(to)));
	return Promise.all([
		db
			.select({
				assistant: aiReferralDaily.assistant,
				path: aiReferralDaily.path,
				visits: sql<number>`sum(${aiReferralDaily.visits})::int`,
			})
			.from(aiReferralDaily)
			.where(and(sql`${aiReferralDaily.brandId} = ${brandId}`, range(aiReferralDaily.day)))
			.groupBy(aiReferralDaily.assistant, aiReferralDaily.path),
		db
			.select({
				assistant: aiConversionDaily.assistant,
				conversions: sql<number>`sum(${aiConversionDaily.conversions})::int`,
			})
			.from(aiConversionDaily)
			.where(and(sql`${aiConversionDaily.brandId} = ${brandId}`, range(aiConversionDaily.day)))
			.groupBy(aiConversionDaily.assistant),
		db
			.select({
				assistant: aiGa4Daily.assistant,
				sessions: sql<number>`sum(${aiGa4Daily.sessions})::int`,
				keyEvents: sql<number>`sum(${aiGa4Daily.keyEvents})::float`,
			})
			.from(aiGa4Daily)
			.where(and(sql`${aiGa4Daily.brandId} = ${brandId}`, range(aiGa4Daily.day)))
			.groupBy(aiGa4Daily.assistant),
	]);
}

const add = (map: Map<string, number>, key: string, value: number) => map.set(key, (map.get(key) ?? 0) + value);

function visitsSourceOf(collected: boolean, fromGa4: boolean): Activity["visitsSource"] {
	if (collected) return "collect";
	return fromGa4 ? "ga4" : null;
}

const bareHost = (host: string) => (host.startsWith("www.") ? host.slice("www.".length) : host);
const withoutTrailingSlash = (path: string) => (path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path);

export async function loadActivity(brandId: string, from: Date, to: Date): Promise<Activity> {
	const [visibility, [referrals, conversions, ga4]] = await Promise.all([
		visibilityRows(brandId, from, to),
		collectRows(brandId, from, to),
	]);
	const collected = referrals.length > 0;
	const visitsSource = visitsSourceOf(collected, ga4.length > 0);
	const visits = collected
		? referrals.reduce((map, row) => add(map, row.assistant, row.visits), new Map<string, number>())
		: ga4.reduce((map, row) => add(map, row.assistant, row.sessions), new Map<string, number>());
	const converted = collected
		? conversions.reduce((map, row) => add(map, row.assistant, row.conversions), new Map<string, number>())
		: ga4.reduce((map, row) => add(map, row.assistant, Math.round(row.keyEvents)), new Map<string, number>());
	const runsByModel = new Map(visibility.map((row) => [row.model, row]));
	const assistants = new Set([...runsByModel.keys(), ...visits.keys(), ...converted.keys()].filter(Boolean));
	return {
		byAssistant: [...assistants].map((assistant) => ({
			assistant,
			runs: runsByModel.get(assistant)?.runs ?? 0,
			mentioned: runsByModel.get(assistant)?.mentioned ?? 0,
			visits: visits.get(assistant) ?? 0,
			conversions: converted.get(assistant) ?? 0,
		})),
		visitsSource,
		byLanding: referrals.reduce((map, row) => add(map, row.path, row.visits), new Map<string, number>()),
		runs: visibility.reduce((sum, row) => sum + row.runs, 0),
		mentioned: visibility.reduce((sum, row) => sum + row.mentioned, 0),
	};
}

/** The tracked questions whose AI answers cited each page of the brand's site, most citations first. */
export async function promptsCitingPaths(
	brandId: string,
	website: string,
	paths: string[],
	from: Date,
	to: Date,
): Promise<Map<string, { promptId: string; value: string; citations: number }[]>> {
	if (paths.length === 0) return new Map();
	let host: string;
	try {
		host = bareHost(new URL(website).hostname.toLowerCase());
	} catch {
		return new Map();
	}
	const found = await rows<{ url: string; promptId: string; value: string; citations: number }>(sql`
		SELECT p.url, u.prompt_id AS "promptId", pr.value, sum(u.citations)::int AS "citations"
		FROM rollup_citation_urls u
		JOIN rollup_citation_pages p ON p.brand_id = u.brand_id AND p.page_id = u.page_id
		JOIN prompts pr ON pr.id = u.prompt_id
		WHERE u.brand_id = ${brandId}
			AND u.bucket >= ${from.toISOString()}::timestamptz AND u.bucket < ${to.toISOString()}::timestamptz
			AND (p.domain = ${host} OR p.domain = ${`www.${host}`})
		GROUP BY p.url, u.prompt_id, pr.value
	`);
	const wanted = new Set(paths);
	return found.reduce((map, row) => {
		let path: string;
		try {
			path = new URL(row.url).pathname || "/";
		} catch {
			return map;
		}
		const key = [path, withoutTrailingSlash(path)].find((candidate) => wanted.has(candidate));
		if (!key) return map;
		const list = [...(map.get(key) ?? []), { promptId: row.promptId, value: row.value, citations: row.citations }];
		return map.set(
			key,
			list.sort((a, b) => b.citations - a.citations),
		);
	}, new Map<string, { promptId: string; value: string; citations: number }[]>());
}

/**
 * Weekly visibility (all assistants) and weekly direct + organic GA4 revenue, oldest first, with the first and last
 * day the channel data covers.
 */
export async function influenceSeries(brandId: string, from: Date, to: Date) {
	const [visibility, channels, [coverage]] = await Promise.all([
		rows<{ week: string; runs: number; mentioned: number }>(sql`
			SELECT to_char(date_trunc('week', r.bucket), 'YYYY-MM-DD') AS "week",
				sum(r.runs)::int AS "runs", sum(r.brand_mentioned_runs)::int AS "mentioned"
			FROM rollup_prompt_runs r
			WHERE r.brand_id = ${brandId}
				AND r.bucket >= ${from.toISOString()}::timestamptz AND r.bucket < ${to.toISOString()}::timestamptz
				AND r.prompt_id IN (
					SELECT id FROM prompts
					WHERE brand_id = ${brandId} AND enabled AND NOT (${SYSTEM_TAGS.BRANDED} = ANY(system_tags))
				)
			GROUP BY 1
		`),
		db
			.select({
				week: sql<string>`to_char(date_trunc('week', ${revenueChannelDaily.day}::timestamp), 'YYYY-MM-DD')`,
				currency: revenueChannelDaily.currency,
				revenue: sql<number>`sum(${revenueChannelDaily.revenue})::float`,
			})
			.from(revenueChannelDaily)
			.where(
				and(
					sql`${revenueChannelDaily.brandId} = ${brandId}`,
					gte(revenueChannelDaily.day, dayOf(from)),
					lt(revenueChannelDaily.day, dayOf(to)),
				),
			)
			.groupBy(sql`1`, revenueChannelDaily.currency),
		db
			.select({
				first: sql<string | null>`min(${revenueChannelDaily.day})::text`,
				last: sql<string | null>`max(${revenueChannelDaily.day})::text`,
			})
			.from(revenueChannelDaily)
			.where(sql`${revenueChannelDaily.brandId} = ${brandId}`),
	]);
	return { visibility, channels, coverage: { first: coverage?.first ?? null, last: coverage?.last ?? null } };
}
