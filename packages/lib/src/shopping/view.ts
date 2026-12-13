/**
 * The "AI shopping" page: how often tracked answers recommend products, whose
 * products they are, which ones come back, where they are sold and at what price.
 * The figures are computed from the stored rows by `summarizeShopping`, a pure function.
 */

import { and, eq, gte, inArray } from "drizzle-orm";
import { db } from "../db/db";
import type { DbConnection } from "../db/db-connection";
import { brands, competitors, prompts } from "../db/schema";
import { runProducts, runShopping } from "../db/schema-shopping";
import { type MentionConfig, mentionConfigFrom } from "../mentions";
import { merchantOwner } from "./attribute";
import type { ProductOwner, ProductSource } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_UP_TO_DAYS = 31;
const TOP_PRODUCTS = 20;
const TOP_MERCHANTS = 12;
const TOP_PROMPTS = 10;
const MAX_PRODUCT_ROWS = 20_000;
const MERCHANTS_PER_PRODUCT = 5;

export interface ShoppingRunRow {
	runId: string;
	promptId: string;
	model: string;
	runAt: Date;
	productCount: number;
}

export interface ShoppingProductRow {
	runId: string;
	model: string;
	runAt: Date;
	position: number;
	name: string;
	productBrand: string | null;
	price: number | null;
	currency: string | null;
	merchant: string | null;
	url: string | null;
	owner: string;
	competitorName: string | null;
	source: string;
}

export interface OwnerShare {
	owner: ProductOwner;
	/** The brand's or competitor's name; empty for products of neither. */
	name: string;
	count: number;
	share: number;
}

export interface TopProduct {
	name: string;
	productBrand: string | null;
	owner: ProductOwner;
	competitorName: string | null;
	/** Answers that recommended it. */
	answers: number;
	avgPosition: number;
	minPrice: number | null;
	maxPrice: number | null;
	currency: string | null;
	merchants: string[];
	url: string | null;
	lastSeen: string;
	/** Read from the answer's text rather than the provider's product cards. */
	fromText: boolean;
}

export interface MerchantRow {
	name: string;
	count: number;
	owner: ProductOwner;
}

export interface TrendPoint {
	start: string;
	runs: number;
	withProducts: number;
	brandProducts: number;
	competitorProducts: number;
}

export interface GroupRow {
	key: string;
	label: string;
	runs: number;
	withProducts: number;
	brandProducts: number;
}

export interface ShoppingView {
	days: number;
	analysedRuns: number;
	runsWithProducts: number;
	recommendationRate: number | null;
	runsWithBrandProduct: number;
	productMentions: number;
	textShare: number | null;
	owners: OwnerShare[];
	topProducts: TopProduct[];
	merchants: MerchantRow[];
	trend: TrendPoint[];
	models: GroupRow[];
	prompts: GroupRow[];
}

const nameKey = (name: string) =>
	name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim();

function ownerOf(value: string): ProductOwner {
	return value === "brand" || value === "competitor" ? value : "other";
}

function bucketStart(date: Date, daily: boolean): string {
	const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
	if (!daily) day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
	return day.toISOString().slice(0, 10);
}

function mostCommon<T>(values: T[]): T | null {
	const counts = new Map<T, number>();
	for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
	return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function ownerShares(products: ShoppingProductRow[], config: MentionConfig): OwnerShare[] {
	const total = products.length;
	const count = (owner: ProductOwner, name?: string) =>
		products.filter((row) => ownerOf(row.owner) === owner && (name === undefined || row.competitorName === name))
			.length;
	const rows: OwnerShare[] = [
		{ owner: "brand", name: config.brand.name, count: count("brand"), share: 0 },
		...config.competitors.map((competitor) => ({
			owner: "competitor" as const,
			name: competitor.name,
			count: count("competitor", competitor.name),
			share: 0,
		})),
		{ owner: "other", name: "", count: count("other"), share: 0 },
	];
	return rows
		.filter((row) => row.count > 0 || row.owner === "brand")
		.map((row) => ({ ...row, share: total > 0 ? row.count / total : 0 }))
		.sort((a, b) => Number(a.owner !== "brand") - Number(b.owner !== "brand") || b.count - a.count);
}

function topProducts(products: ShoppingProductRow[]): TopProduct[] {
	const groups = new Map<string, ShoppingProductRow[]>();
	for (const row of products) groups.set(nameKey(row.name), [...(groups.get(nameKey(row.name)) ?? []), row]);
	return [...groups.values()]
		.map((rows) => {
			const latest = rows.reduce((a, b) => (a.runAt > b.runAt ? a : b));
			const currency = mostCommon(rows.flatMap((row) => (row.price !== null ? [row.currency] : [])));
			const prices = rows.filter((row) => row.price !== null && row.currency === currency).map((row) => row.price ?? 0);
			return {
				name: latest.name,
				productBrand: mostCommon(rows.flatMap((row) => (row.productBrand ? [row.productBrand] : []))),
				owner: ownerOf(latest.owner),
				competitorName: latest.competitorName,
				answers: new Set(rows.map((row) => row.runId)).size,
				avgPosition: rows.reduce((sum, row) => sum + row.position, 0) / rows.length,
				minPrice: prices.length > 0 ? Math.min(...prices) : null,
				maxPrice: prices.length > 0 ? Math.max(...prices) : null,
				currency: prices.length > 0 ? currency : null,
				merchants: [...new Set(rows.flatMap((row) => (row.merchant ? [row.merchant] : [])))].slice(
					0,
					MERCHANTS_PER_PRODUCT,
				),
				url: rows.find((row) => row.url)?.url ?? null,
				lastSeen: latest.runAt.toISOString(),
				fromText: rows.every((row) => row.source === "text"),
			};
		})
		.sort((a, b) => b.answers - a.answers || a.avgPosition - b.avgPosition)
		.slice(0, TOP_PRODUCTS);
}

function merchants(products: ShoppingProductRow[], config: MentionConfig): MerchantRow[] {
	const counts = new Map<string, { name: string; count: number }>();
	for (const row of products) {
		if (!row.merchant) continue;
		const key = nameKey(row.merchant);
		const entry = counts.get(key) ?? { name: row.merchant, count: 0 };
		counts.set(key, { ...entry, count: entry.count + 1 });
	}
	return [...counts.values()]
		.sort((a, b) => b.count - a.count)
		.slice(0, TOP_MERCHANTS)
		.map((entry) => ({ ...entry, owner: merchantOwner(entry.name, config).owner }));
}

function trend(runs: ShoppingRunRow[], products: ShoppingProductRow[], days: number, now: Date): TrendPoint[] {
	const daily = days <= DAILY_UP_TO_DAYS;
	const points = new Map<string, TrendPoint>();
	const point = (date: Date) => {
		const start = bucketStart(date, daily);
		const existing = points.get(start) ?? { start, runs: 0, withProducts: 0, brandProducts: 0, competitorProducts: 0 };
		points.set(start, existing);
		return existing;
	};
	for (let time = now.getTime() - days * DAY_MS; time <= now.getTime(); time += DAY_MS) point(new Date(time));
	for (const run of runs) {
		const entry = point(run.runAt);
		entry.runs += 1;
		if (run.productCount > 0) entry.withProducts += 1;
	}
	for (const row of products) {
		const entry = point(row.runAt);
		if (row.owner === "brand") entry.brandProducts += 1;
		if (row.owner === "competitor") entry.competitorProducts += 1;
	}
	return [...points.values()].sort((a, b) => a.start.localeCompare(b.start));
}

function groupBy(
	runs: ShoppingRunRow[],
	brandRuns: Set<string>,
	keyOf: (run: ShoppingRunRow) => string,
	labelOf: (key: string) => string,
	limit: number,
): GroupRow[] {
	const groups = new Map<string, GroupRow>();
	for (const run of runs) {
		const key = keyOf(run);
		const row = groups.get(key) ?? { key, label: labelOf(key), runs: 0, withProducts: 0, brandProducts: 0 };
		row.runs += 1;
		if (run.productCount > 0) row.withProducts += 1;
		if (brandRuns.has(run.runId)) row.brandProducts += 1;
		groups.set(key, row);
	}
	return [...groups.values()].sort((a, b) => b.withProducts - a.withProducts || b.runs - a.runs).slice(0, limit);
}

export function summarizeShopping(input: {
	runs: ShoppingRunRow[];
	products: ShoppingProductRow[];
	config: MentionConfig;
	promptLabels: Map<string, string>;
	days: number;
	now: Date;
}): ShoppingView {
	const { runs, products, config, promptLabels, days, now } = input;
	const withProducts = runs.filter((run) => run.productCount > 0).length;
	const brandRuns = new Set(products.filter((row) => row.owner === "brand").map((row) => row.runId));
	return {
		days,
		analysedRuns: runs.length,
		runsWithProducts: withProducts,
		recommendationRate: runs.length > 0 ? withProducts / runs.length : null,
		runsWithBrandProduct: brandRuns.size,
		productMentions: products.length,
		textShare: products.length > 0 ? products.filter((row) => row.source === "text").length / products.length : null,
		owners: ownerShares(products, config),
		topProducts: topProducts(products),
		merchants: merchants(products, config),
		trend: trend(runs, products, days, now),
		models: groupBy(
			runs,
			brandRuns,
			(run) => run.model,
			(key) => key,
			Number.POSITIVE_INFINITY,
		),
		prompts: groupBy(
			runs.filter((run) => run.productCount > 0),
			brandRuns,
			(run) => run.promptId,
			(key) => promptLabels.get(key) ?? "",
			TOP_PROMPTS,
		),
	};
}

export async function shoppingView(
	brandId: string,
	{ days, now = new Date() }: { days: number; now?: Date },
	conn: DbConnection = db,
): Promise<ShoppingView> {
	const since = new Date(now.getTime() - days * DAY_MS);
	const [brand] = await conn.select().from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!brand) throw new Error("Brand not found");
	const rivals = await conn.select().from(competitors).where(eq(competitors.brandId, brandId));
	const runs = await conn
		.select({
			runId: runShopping.runId,
			promptId: runShopping.promptId,
			model: runShopping.model,
			runAt: runShopping.runAt,
			productCount: runShopping.productCount,
		})
		.from(runShopping)
		.where(and(eq(runShopping.brandId, brandId), gte(runShopping.runAt, since)));
	const products = await conn
		.select({
			runId: runProducts.runId,
			model: runProducts.model,
			runAt: runProducts.runAt,
			position: runProducts.position,
			name: runProducts.name,
			productBrand: runProducts.productBrand,
			price: runProducts.price,
			currency: runProducts.currency,
			merchant: runProducts.merchant,
			url: runProducts.url,
			owner: runProducts.owner,
			competitorName: runProducts.competitorName,
			source: runProducts.source,
		})
		.from(runProducts)
		.where(and(eq(runProducts.brandId, brandId), gte(runProducts.runAt, since)))
		.limit(MAX_PRODUCT_ROWS);
	const promptIds = [...new Set(runs.filter((run) => run.productCount > 0).map((run) => run.promptId))];
	const labels =
		promptIds.length > 0
			? await conn
					.select({ id: prompts.id, value: prompts.value })
					.from(prompts)
					.where(and(eq(prompts.brandId, brandId), inArray(prompts.id, promptIds)))
			: [];
	return summarizeShopping({
		runs,
		products,
		config: mentionConfigFrom(brand, rivals),
		promptLabels: new Map(labels.map((row) => [row.id, row.value])),
		days,
		now,
	});
}

export type { ProductOwner, ProductSource };
