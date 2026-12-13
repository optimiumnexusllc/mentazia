/**
 * Reads the products each tracked answer recommended and stores them. Runs are
 * taken once their text is extracted, newest first; a run whose stamp no longer
 * matches (new extractor, or the brand's competitors changed) is read again.
 */

import { and, desc, eq, gte, inArray, isNull, ne, or } from "drizzle-orm";
import { db } from "../db/db";
import type { DbConnection } from "../db/db-connection";
import { loadRawOutputs } from "../db/runs";
import { brands, competitors, promptRuns, runExtractions } from "../db/schema";
import { type NewRunProduct, runProducts, runShopping } from "../db/schema-shopping";
import { mentionConfigFrom } from "../mentions";
import { extractorFor } from "../text-extraction";
import { extractShopping } from ".";
import { shoppingStamp } from "./attribute";

const DAY_MS = 24 * 60 * 60 * 1000;
const INSERT_CHUNK = 500;
const DEFAULT_DAYS = 90;
const DEFAULT_LIMIT = 500;

export interface DeriveShoppingOptions {
	/** How far back answers are read. */
	days?: number;
	/** Most runs read in one pass. */
	limit?: number;
	now?: Date;
}

export interface DeriveShoppingResult {
	runs: number;
	withProducts: number;
}

export async function deriveShopping(
	brandId: string,
	{ days = DEFAULT_DAYS, limit = DEFAULT_LIMIT, now = new Date() }: DeriveShoppingOptions = {},
	conn: DbConnection = db,
): Promise<DeriveShoppingResult> {
	const [brand] = await conn.select().from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!brand) return { runs: 0, withProducts: 0 };
	const rivals = await conn.select().from(competitors).where(eq(competitors.brandId, brandId));
	const config = mentionConfigFrom(brand, rivals);
	const stamp = shoppingStamp(config);

	const runs = await conn
		.select({
			id: promptRuns.id,
			promptId: promptRuns.promptId,
			model: promptRuns.model,
			provider: promptRuns.provider,
			createdAt: promptRuns.createdAt,
			textContent: runExtractions.textContent,
		})
		.from(promptRuns)
		.innerJoin(runExtractions, eq(runExtractions.runId, promptRuns.id))
		.leftJoin(runShopping, eq(runShopping.runId, promptRuns.id))
		.where(
			and(
				eq(promptRuns.brandId, brandId),
				gte(promptRuns.createdAt, new Date(now.getTime() - days * DAY_MS)),
				or(isNull(runShopping.runId), ne(runShopping.stamp, stamp)),
			),
		)
		.orderBy(desc(promptRuns.createdAt))
		.limit(limit);
	if (runs.length === 0) return { runs: 0, withProducts: 0 };

	const raw = await loadRawOutputs(
		conn,
		runs.map((run) => run.id),
	);
	const derived = runs.map((run) => ({
		run,
		result: extractShopping(raw.get(run.id), extractorFor(run), run.textContent, config, run.model),
	}));
	const products: NewRunProduct[] = derived.flatMap(({ run, result }) =>
		result.products.map((product) => ({
			runId: run.id,
			brandId,
			promptId: run.promptId,
			model: run.model,
			runAt: run.createdAt,
			position: product.position,
			name: product.name,
			productBrand: product.productBrand,
			price: product.price,
			currency: product.currency,
			priceText: product.priceText,
			merchant: product.merchant,
			url: product.url,
			rating: product.rating,
			owner: product.owner,
			competitorName: product.competitorName,
			source: product.source,
			confidence: product.confidence,
		})),
	);

	await conn.transaction(async (tx) => {
		await tx.delete(runShopping).where(
			inArray(
				runShopping.runId,
				runs.map((run) => run.id),
			),
		);
		await tx.insert(runShopping).values(
			derived.map(({ run, result }) => ({
				runId: run.id,
				brandId,
				promptId: run.promptId,
				model: run.model,
				runAt: run.createdAt,
				productCount: result.products.length,
				source: result.source,
				stamp,
			})),
		);
		for (let index = 0; index < products.length; index += INSERT_CHUNK) {
			await tx.insert(runProducts).values(products.slice(index, index + INSERT_CHUNK));
		}
	});
	return { runs: runs.length, withProducts: derived.filter(({ result }) => result.products.length > 0).length };
}

/** Every enabled brand, one after the other; a brand that fails doesn't stop the others. */
export async function deriveShoppingForAllBrands(
	options: DeriveShoppingOptions = {},
	conn: DbConnection = db,
): Promise<DeriveShoppingResult> {
	const enabled = await conn.select({ id: brands.id }).from(brands).where(eq(brands.enabled, true));
	const total = { runs: 0, withProducts: 0 };
	for (const { id } of enabled) {
		try {
			const result = await deriveShopping(id, options, conn);
			total.runs += result.runs;
			total.withProducts += result.withProducts;
		} catch (error) {
			console.error(`[shopping] brand ${id} failed:`, error);
		}
	}
	return total;
}
