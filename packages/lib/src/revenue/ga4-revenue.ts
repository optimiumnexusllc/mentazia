/**
 * GA4 e-commerce revenue of the sessions AI assistants sent, read through the service account the brand already
 * gave access to its property (page "AI traffic"). Three runReport calls per sync:
 * - last click: purchaseRevenue and transactions by date, transactionId, sessionSource and landingPage, for
 *   sessions whose source is an assistant;
 * - first contact: purchaseRevenue by date, transactionId and firstUserSource, for users first acquired by one;
 * - channels: purchaseRevenue and sessions of the Direct and Organic Search channels, for the influence estimate.
 * purchaseRevenue is already net of refunds. The amounts are in the currency GA4 reports (metadata.currencyCode).
 */

import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { AI_SOURCE_PATTERN, GA4_SCOPE, ga4ErrorCode } from "../ai-bots/ga4";
import { ga4WebStreamHosts } from "../ai-bots/ga4-admin";
import { db } from "../db/db";
import { aiCollectSettings } from "../db/schema-ai-bots";
import { revenueChannelDaily } from "../db/schema-roi";
import { accessToken, GoogleError, type ServiceAccount } from "../search-engines/google";
import { ga4Refusal } from "../search-engines/site-ownership";
import { UNMATCHABLE_PREFIX } from "./dedupe";
import { isCurrencyCode } from "./fx";
import { normalizeOrderId, type OrderRecord, orderHash, touchFrom } from "./orders";
import { replaceGa4Orders, updateRevenueSettings } from "./store";

const API = "https://analyticsdata.googleapis.com/v1beta";
/** Seventeen weeks: the influence estimate's sixteen full weeks, whatever day of the week the sync runs. */
export const GA4_REVENUE_LOOKBACK_DAYS = 119;
const ROW_LIMIT = 100_000;
const TIMEOUT_MS = 30_000;
const DAY_MS = 86_400_000;
const DAY_LENGTH = 10;
const GA4_DATE_LENGTH = 8;
const YEAR_END = 4;
const MONTH_END = 6;
const NOT_SET = "(not set)";
const KEY_CHARS = 32;
export const INFLUENCE_CHANNELS: Record<string, "direct" | "organic"> = {
	Direct: "direct",
	"Organic Search": "organic",
};

function startDay(now: Date): string {
	return new Date(now.getTime() - GA4_REVENUE_LOOKBACK_DAYS * DAY_MS).toISOString().slice(0, DAY_LENGTH);
}

const aiFilter = (field: string) => ({
	filter: {
		fieldName: field,
		stringFilter: { matchType: "PARTIAL_REGEXP", value: AI_SOURCE_PATTERN, caseSensitive: false },
	},
});

export function ga4RevenueBodies(now: Date) {
	const dateRanges = [{ startDate: startDay(now), endDate: "yesterday" }];
	const limit = String(ROW_LIMIT);
	return {
		lastClick: {
			dateRanges,
			dimensions: [{ name: "date" }, { name: "transactionId" }, { name: "sessionSource" }, { name: "landingPage" }],
			metrics: [{ name: "purchaseRevenue" }, { name: "transactions" }],
			dimensionFilter: aiFilter("sessionSource"),
			metricFilter: {
				filter: {
					fieldName: "purchaseRevenue",
					numericFilter: { operation: "GREATER_THAN", value: { doubleValue: 0 } },
				},
			},
			limit,
		},
		firstTouch: {
			dateRanges,
			dimensions: [{ name: "date" }, { name: "transactionId" }, { name: "firstUserSource" }],
			metrics: [{ name: "purchaseRevenue" }, { name: "transactions" }],
			dimensionFilter: aiFilter("firstUserSource"),
			metricFilter: {
				filter: {
					fieldName: "purchaseRevenue",
					numericFilter: { operation: "GREATER_THAN", value: { doubleValue: 0 } },
				},
			},
			limit,
		},
		channels: {
			dateRanges,
			dimensions: [{ name: "date" }, { name: "sessionDefaultChannelGroup" }],
			metrics: [{ name: "purchaseRevenue" }, { name: "sessions" }],
			dimensionFilter: {
				filter: { fieldName: "sessionDefaultChannelGroup", inListFilter: { values: Object.keys(INFLUENCE_CHANNELS) } },
			},
			limit,
		},
	};
}

export interface ReportRow {
	dimensionValues?: Array<{ value?: string }>;
	metricValues?: Array<{ value?: string }>;
}

export interface Ga4Report {
	rows?: ReportRow[];
	metadata?: { currencyCode?: string };
}

function isoDay(yyyymmdd: string): string | null {
	if (yyyymmdd.length !== GA4_DATE_LENGTH || Number.isNaN(Number(yyyymmdd))) return null;
	return `${yyyymmdd.slice(0, YEAR_END)}-${yyyymmdd.slice(YEAR_END, MONTH_END)}-${yyyymmdd.slice(MONTH_END)}`;
}

const sourceAssistant = (source: string) => touchFrom({ utmSource: source }).assistant;

interface Cells {
	dims: string[];
	metrics: number[];
}

const cells = (row: ReportRow): Cells => ({
	dims: (row.dimensionValues ?? []).map((v) => v.value ?? ""),
	metrics: (row.metricValues ?? []).map((v) => Number(v.value) || 0),
});

const realId = (id: string) => (id && id !== NOT_SET ? id : null);
/** Transaction ids are matched as the store's are ("#1001" and "1001" alike); two that only differ so are one sale. */
const saleKey = (id: string) => normalizeOrderId(id);
const noon = (day: string) => new Date(`${day}T12:00:00Z`);

export interface Ga4Sale {
	id: string;
	day: string;
	amount: number;
	last: string | null;
	first: string | null;
	landing: string | null;
	/** GA4 gave no transaction id: it can't be matched with a store's order. */
	aggregate: boolean;
}

function lastClickSales(report: Ga4Report): { byId: Map<string, Ga4Sale>; aggregates: Ga4Sale[] } {
	const byId = new Map<string, Ga4Sale>();
	const aggregates: Ga4Sale[] = [];
	(report.rows ?? [])
		.map(cells)
		.forEach(({ dims: [date = "", txId = "", source = "", landing = ""], metrics: [revenue = 0, count = 0] }) => {
			const day = isoDay(date);
			const assistant = sourceAssistant(source);
			if (!day || !assistant || revenue <= 0) return;
			const landingPath = landing && landing !== NOT_SET ? landing : null;
			const id = realId(txId);
			if (id) {
				const existing = byId.get(saleKey(id));
				byId.set(saleKey(id), {
					id: existing?.id ?? id,
					day,
					amount: (existing?.amount ?? 0) + revenue,
					last: assistant,
					first: null,
					landing: landingPath,
					aggregate: false,
				});
				return;
			}
			// Without a transaction id, the row's revenue is shared evenly among its transactions so order counts hold.
			const pieces = Math.max(1, Math.round(count));
			const base = `${day}|${source}|${landingPath ?? ""}`;
			aggregates.push(
				...Array.from({ length: pieces }, (_, i) => ({
					id: `${base}|${i}`,
					day,
					amount: revenue / pieces,
					last: assistant,
					first: null,
					landing: landingPath,
					aggregate: true,
				})),
			);
		});
	return { byId, aggregates };
}

/** Sales by transaction (last click and first contact merged), and sales GA4 gave no transaction id. */
export function ga4Sales(lastClick: Ga4Report, firstTouch: Ga4Report): Ga4Sale[] {
	const { byId, aggregates } = lastClickSales(lastClick);
	(firstTouch.rows ?? [])
		.map(cells)
		.forEach(({ dims: [date = "", txId = "", source = ""], metrics: [revenue = 0] }) => {
			const day = isoDay(date);
			const id = realId(txId);
			const assistant = sourceAssistant(source);
			if (!day || !id || !assistant) return;
			const existing = byId.get(saleKey(id));
			byId.set(
				saleKey(id),
				existing
					? { ...existing, first: assistant }
					: { id, day, amount: revenue, last: null, first: assistant, landing: null, aggregate: false },
			);
		});
	return [...byId.values(), ...aggregates];
}

/** A row without a transaction id is keyed by its exact dimensions: "ChatGPT.com" and "chatgpt.com" stay two rows. */
function aggregateKey(brandId: string, id: string): string {
	return `${UNMATCHABLE_PREFIX}${createHash("sha256").update(`${brandId}:ga4-row:${id}`).digest("base64url").slice(0, KEY_CHARS)}`;
}

export function saleRecord(brandId: string, sale: Ga4Sale, currency: string): OrderRecord {
	const key = sale.aggregate ? aggregateKey(brandId, sale.id) : orderHash(brandId, sale.id);
	return {
		source: "ga4",
		orderKey: key,
		matchKeys: [key],
		occurredAt: noon(sale.day),
		currency,
		amount: sale.amount,
		status: "paid",
		last: {
			assistant: sale.last,
			evidence: sale.last ? "ga4-session" : null,
			landingPath: sale.landing ? touchFrom({ landing: sale.landing }).landingPath : null,
		},
		first: sale.first ? { assistant: sale.first, evidence: "ga4-first-user", landingPath: null } : null,
		sourceUpdatedAt: null,
		refunds: [],
	};
}

export function channelRows(report: Ga4Report) {
	return (report.rows ?? [])
		.map(cells)
		.flatMap(({ dims: [date = "", group = ""], metrics: [revenue = 0, sessions = 0] }) => {
			const day = isoDay(date);
			const channel = INFLUENCE_CHANNELS[group];
			return day && channel ? [{ day, channel, revenue, sessions }] : [];
		});
}

async function runReport(
	account: ServiceAccount,
	property: string,
	body: unknown,
	fetcher: typeof fetch,
): Promise<Ga4Report> {
	const token = await accessToken(account, fetcher, GA4_SCOPE);
	const response = await fetcher(`${API}/properties/${property}:runReport`, {
		method: "POST",
		headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	const json = (await response.json().catch(() => ({}))) as Ga4Report & { error?: { message?: string } };
	if (!response.ok) throw new GoogleError(response.status, json.error?.message ?? `HTTP ${response.status}`);
	return json;
}

export type Ga4RevenueResult = { ok: true; sales: number; currency: string } | { ok: false; code: string };

async function replaceChannels(brandId: string, since: string, currency: string, rows: ReturnType<typeof channelRows>) {
	await db.transaction(async (tx) => {
		await tx.delete(revenueChannelDaily).where(eq(revenueChannelDaily.brandId, brandId));
		if (rows.length > 0) {
			await tx
				.insert(revenueChannelDaily)
				.values(rows.filter((row) => row.day >= since).map((row) => ({ brandId, currency, ...row })));
		}
	});
}

export async function syncGa4Revenue(
	brandId: string,
	account: ServiceAccount | null,
	options: { fetcher?: typeof fetch; now?: Date } = {},
): Promise<Ga4RevenueResult> {
	const now = options.now ?? new Date();
	const fetcher = options.fetcher ?? fetch;
	const [settings] = await db.select().from(aiCollectSettings).where(eq(aiCollectSettings.brandId, brandId)).limit(1);
	if (!account) return { ok: false, code: "not-configured" };
	const property = settings?.ga4Property;
	if (!property) return { ok: false, code: "no-property" };
	try {
		const refusal = await ga4Refusal(brandId, property, () => ga4WebStreamHosts(account, property, fetcher));
		if (refusal) {
			await updateRevenueSettings(brandId, { ga4Status: "error", ga4Error: refusal });
			return { ok: false, code: refusal };
		}
		const bodies = ga4RevenueBodies(now);
		const [lastClick, firstTouch, channels] = await Promise.all([
			runReport(account, property, bodies.lastClick, fetcher),
			runReport(account, property, bodies.firstTouch, fetcher),
			runReport(account, property, bodies.channels, fetcher),
		]);
		const currency = (lastClick.metadata?.currencyCode ?? channels.metadata?.currencyCode ?? "").toUpperCase();
		if (!isCurrencyCode(currency)) throw new GoogleError(0, "currency");
		const since = startDay(now);
		const records = ga4Sales(lastClick, firstTouch).map((sale) => saleRecord(brandId, sale, currency));
		await replaceGa4Orders(brandId, noon(since), records);
		await replaceChannels(brandId, since, currency, channelRows(channels));
		await updateRevenueSettings(brandId, { ga4Status: "ok", ga4Error: null, ga4LastAt: now, ga4Currency: currency });
		return { ok: true, sales: records.length, currency };
	} catch (error) {
		const code = error instanceof GoogleError && error.message === "currency" ? "currency" : ga4ErrorCode(error);
		await updateRevenueSettings(brandId, { ga4Status: "error", ga4Error: code });
		return { ok: false, code };
	}
}
