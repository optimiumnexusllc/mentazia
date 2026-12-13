/**
 * Google Analytics 4, read-only, through the same service account as Search
 * Console: the customer adds its address as a Viewer of the GA4 property and
 * enters the property id. One runReport call per sync: sessions, key events and
 * revenue per day and session source, kept only for sources that are AI assistants.
 */

import { and, eq, gte } from "drizzle-orm";
import { db } from "../db/db";
import { aiCollectSettings, aiGa4Daily } from "../db/schema-ai-bots";
import { accessToken, GoogleError, type ServiceAccount } from "../search-engines/google";
import { ga4Refusal, type OwnershipRefusal } from "../search-engines/site-ownership";
import { assistantFor } from "./classify";
import { ga4WebStreamHosts } from "./ga4-admin";

export const GA4_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
const API = "https://analyticsdata.googleapis.com/v1beta";
export const GA4_LOOKBACK_DAYS = 28;
const ROW_LIMIT = 10_000;
const TIMEOUT_MS = 30_000;
const DAY_MS = 86_400_000;
const DAY_LENGTH = 10;
const YEAR_END = 4;
const MONTH_END = 6;

/** Sources that can only be an AI assistant, so the report stays small. */
export const AI_SOURCE_PATTERN =
	"chatgpt|openai|perplexity|claude|gemini|bard|copilot|deepseek|mistral|grok|meta\\.ai|you\\.com|phind|kimi|doubao";

const PROPERTY_PREFIX = "properties/";
const MIN_PROPERTY_DIGITS = 4;
const MAX_PROPERTY_DIGITS = 15;
const GA4_DATE_LENGTH = 8;

const allDigits = (value: string) => value !== "" && [...value].every((c) => c >= "0" && c <= "9");

/** "123456789" or "properties/123456789", as GA4's admin screen shows it. */
export function normalizeGa4Property(input: string): string | null {
	const trimmed = input.trim();
	const value = trimmed.startsWith(PROPERTY_PREFIX) ? trimmed.slice(PROPERTY_PREFIX.length) : trimmed;
	const sized = value.length >= MIN_PROPERTY_DIGITS && value.length <= MAX_PROPERTY_DIGITS;
	return sized && allDigits(value) ? value : null;
}

export function ga4ReportBody(now: Date) {
	const start = new Date(now.getTime() - GA4_LOOKBACK_DAYS * DAY_MS).toISOString().slice(0, DAY_LENGTH);
	return {
		dateRanges: [{ startDate: start, endDate: "yesterday" }],
		dimensions: [{ name: "date" }, { name: "sessionSource" }],
		metrics: [{ name: "sessions" }, { name: "keyEvents" }, { name: "totalRevenue" }],
		dimensionFilter: {
			filter: {
				fieldName: "sessionSource",
				stringFilter: { matchType: "PARTIAL_REGEXP", value: AI_SOURCE_PATTERN, caseSensitive: false },
			},
		},
		limit: String(ROW_LIMIT),
	};
}

interface ReportRow {
	dimensionValues?: Array<{ value?: string }>;
	metricValues?: Array<{ value?: string }>;
}

export interface Ga4Day {
	day: string;
	assistant: string;
	sessions: number;
	keyEvents: number;
	revenue: number;
}

function isoDay(yyyymmdd: string): string | null {
	if (yyyymmdd.length !== GA4_DATE_LENGTH || !allDigits(yyyymmdd)) return null;
	return `${yyyymmdd.slice(0, YEAR_END)}-${yyyymmdd.slice(YEAR_END, MONTH_END)}-${yyyymmdd.slice(MONTH_END)}`;
}

/** Rows of the report, summed per day and assistant (several sources can name one assistant). */
export function parseGa4Report(json: { rows?: ReportRow[] }): Ga4Day[] {
	const totals = (json.rows ?? []).reduce((map, row) => {
		const [date = "", source = ""] = (row.dimensionValues ?? []).map((v) => v.value ?? "");
		const [sessions = 0, keyEvents = 0, revenue = 0] = (row.metricValues ?? []).map((v) => Number(v.value) || 0);
		const day = isoDay(date);
		const assistant = assistantFor({ url: `/?utm_source=${encodeURIComponent(source)}` });
		if (!day || !assistant) return map;
		const k = `${day} ${assistant}`;
		const total = map.get(k) ?? { day, assistant, sessions: 0, keyEvents: 0, revenue: 0 };
		total.sessions += sessions;
		total.keyEvents += keyEvents;
		total.revenue += revenue;
		return map.set(k, total);
	}, new Map<string, Ga4Day>());
	return [...totals.values()].sort((a, b) => a.day.localeCompare(b.day) || a.assistant.localeCompare(b.assistant));
}

export async function runGa4Report(
	account: ServiceAccount,
	property: string,
	options: { fetcher?: typeof fetch; now?: Date } = {},
): Promise<Ga4Day[]> {
	const fetcher = options.fetcher ?? fetch;
	const token = await accessToken(account, fetcher, GA4_SCOPE);
	const response = await fetcher(`${API}/properties/${property}:runReport`, {
		method: "POST",
		headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
		body: JSON.stringify(ga4ReportBody(options.now ?? new Date())),
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	const json = (await response.json().catch(() => ({}))) as { rows?: ReportRow[]; error?: { message?: string } };
	if (!response.ok) throw new GoogleError(response.status, json.error?.message ?? `HTTP ${response.status}`);
	return parseGa4Report(json);
}

const FORBIDDEN = 403;
const NOT_FOUND = 404;
const UNAUTHORIZED = 401;

export function ga4ErrorCode(error: unknown): string {
	if (!(error instanceof GoogleError)) return "network";
	if (error.message === "token" || error.status === UNAUTHORIZED) return "token";
	if (error.status === FORBIDDEN || error.status === NOT_FOUND) return "no-access";
	return "api";
}

export type Ga4SyncResult = { ok: true; days: number } | { ok: false; code: string };

export async function syncGa4(
	brandId: string,
	account: ServiceAccount | null,
	options: { fetcher?: typeof fetch; now?: Date } = {},
): Promise<Ga4SyncResult> {
	const now = options.now ?? new Date();
	const [settings] = await db.select().from(aiCollectSettings).where(eq(aiCollectSettings.brandId, brandId)).limit(1);
	if (!account) return { ok: false, code: "not-configured" };
	if (!settings?.ga4Property) return { ok: false, code: "no-property" };
	const property = settings.ga4Property;
	try {
		const refusal = await ga4Refusal(brandId, property, () => ga4WebStreamHosts(account, property, options.fetcher));
		if (refusal) {
			await markGa4(brandId, refusal, now);
			return { ok: false, code: refusal };
		}
		const days = await runGa4Report(account, property, { ...options, now });
		const since = new Date(now.getTime() - GA4_LOOKBACK_DAYS * DAY_MS).toISOString().slice(0, DAY_LENGTH);
		await db.transaction(async (tx) => {
			// GA4 revises recent days, so the window is replaced rather than added to.
			await tx.delete(aiGa4Daily).where(and(eq(aiGa4Daily.brandId, brandId), gte(aiGa4Daily.day, since)));
			if (days.length > 0) await tx.insert(aiGa4Daily).values(days.map((d) => ({ brandId, ...d })));
			await tx
				.update(aiCollectSettings)
				.set({ ga4Status: "ok", ga4Error: null, ga4CheckedAt: now })
				.where(eq(aiCollectSettings.brandId, brandId));
		});
		return { ok: true, days: days.length };
	} catch (error) {
		const code = ga4ErrorCode(error);
		await markGa4(brandId, code, now);
		return { ok: false, code };
	}
}

async function markGa4(brandId: string, code: OwnershipRefusal | string, now: Date): Promise<void> {
	await db
		.update(aiCollectSettings)
		.set({ ga4Status: "error", ga4Error: code, ga4CheckedAt: now })
		.where(eq(aiCollectSettings.brandId, brandId));
}

/** Whether the brand may link this property: its own verified site, and not another organization's link. */
export async function ga4LinkRefusal(
	brandId: string,
	property: string,
	account: ServiceAccount,
	fetcher?: typeof fetch,
): Promise<OwnershipRefusal | "no-access" | "token" | "api" | "network" | null> {
	try {
		return await ga4Refusal(brandId, property, () => ga4WebStreamHosts(account, property, fetcher), {
			checkElsewhere: true,
		});
	} catch (error) {
		return ga4ErrorCode(error) as "no-access" | "token" | "api" | "network";
	}
}
