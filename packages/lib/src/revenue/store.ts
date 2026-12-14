/** Reads and writes of the revenue tables. */

import { randomBytes } from "node:crypto";
import { and, eq, gt, gte, inArray, lt, or, sql } from "drizzle-orm";
import { db } from "../db/db";
import {
	revenueCosts,
	revenueFxManual,
	revenueFxRates,
	revenueOrders,
	revenueRefunds,
	revenueSettings,
} from "../db/schema-roi";
import { SEALED } from "../sealed-contexts";
import { openSecret, sealSecret } from "../secret-box";
import type { StoredOrder } from "./dedupe";
import { isCurrencyCode, type ManualRate, type ReferenceRate } from "./fx";
import type { OrderRecord, OrderSource, RefundDraft } from "./orders";

export type RevenueSettings = typeof revenueSettings.$inferSelect;

const TOKEN_BYTES = 24;
const HINT_CHARS = 4;
const MIN_SECRET_FOR_HINT = 16;
const INSERT_CHUNK = 500;

export const generateWebhookToken = () => `mzr_${randomBytes(TOKEN_BYTES).toString("base64url")}`;

export async function revenueSettingsFor(brandId: string): Promise<RevenueSettings> {
	await db.insert(revenueSettings).values({ brandId, webhookToken: generateWebhookToken() }).onConflictDoNothing();
	const [row] = await db.select().from(revenueSettings).where(eq(revenueSettings.brandId, brandId)).limit(1);
	if (!row) throw new Error("brand");
	return row;
}

/** The brand a webhook address belongs to: its current address, or the one before it while its grace lasts. */
export async function settingsForToken(token: string, now = new Date()): Promise<RevenueSettings | null> {
	if (!token.startsWith("mzr_")) return null;
	const [row] = await db
		.select()
		.from(revenueSettings)
		.where(
			or(
				eq(revenueSettings.webhookToken, token),
				and(eq(revenueSettings.previousWebhookToken, token), gt(revenueSettings.previousTokenUntil, now)),
			),
		)
		.limit(1);
	return row ?? null;
}

export function secretHint(secret: string): string {
	return secret.length > MIN_SECRET_FOR_HINT ? `…${secret.slice(-HINT_CHARS)}` : "…";
}

/** After a key is replaced, Shopify keeps posting to the old address until the merchant updates it. */
export const PREVIOUS_ADDRESS_GRACE_MS = 72 * 60 * 60 * 1_000;

/**
 * Saving the first secret keeps the address the merchant already gave Shopify. Replacing a secret starts a new
 * address and keeps the old one working (signed with the new secret) for PREVIOUS_ADDRESS_GRACE_MS; clearing it
 * retires both. Either way the store it was pinned to is forgotten.
 */
export async function setShopifySecret(brandId: string, secret: string | null, now = new Date()): Promise<void> {
	const current = await revenueSettingsFor(brandId);
	const replacing = Boolean(current.shopifySecret) && secret !== null;
	const keepAddress = !current.shopifySecret && secret !== null;
	await db
		.update(revenueSettings)
		.set({
			shopifySecret: secret ? sealSecret(secret, SEALED.shopifySecret) : null,
			shopifySecretHint: secret ? secretHint(secret) : null,
			shopifyShop: null,
			shopifyError: null,
			webhookToken: keepAddress ? current.webhookToken : generateWebhookToken(),
			previousWebhookToken: replacing ? current.webhookToken : null,
			previousTokenUntil: replacing ? new Date(now.getTime() + PREVIOUS_ADDRESS_GRACE_MS) : null,
		})
		.where(eq(revenueSettings.brandId, brandId));
}

export function openShopifySecret(settings: RevenueSettings): string | null {
	return settings.shopifySecret ? openSecret(settings.shopifySecret, SEALED.shopifySecret) : null;
}

export async function updateRevenueSettings(
	brandId: string,
	values: Partial<
		Pick<
			RevenueSettings,
			| "reportingCurrency"
			| "grossMarginPct"
			| "reportRecipients"
			| "reportLocale"
			| "reportLastMonth"
			| "shopifyShop"
			| "shopifyLastAt"
			| "shopifyError"
			| "wooLastAt"
			| "ga4LastAt"
			| "ga4Status"
			| "ga4Error"
			| "ga4Currency"
		>
	>,
): Promise<void> {
	await revenueSettingsFor(brandId);
	await db.update(revenueSettings).set(values).where(eq(revenueSettings.brandId, brandId));
}

type OrderRow = typeof revenueOrders.$inferInsert;

function orderRow(brandId: string, record: OrderRecord): OrderRow {
	return {
		brandId,
		source: record.source,
		orderKey: record.orderKey,
		matchKeys: record.matchKeys,
		occurredAt: record.occurredAt,
		currency: record.currency,
		amount: record.amount,
		status: record.status,
		lastAssistant: record.last.assistant,
		firstAssistant: record.first?.assistant ?? null,
		landingPath: record.last.landingPath,
		evidence: record.last.evidence ?? record.first?.evidence ?? null,
		sourceUpdatedAt: record.sourceUpdatedAt,
	};
}

/**
 * Inserts or updates one order and its refunds. A delivery older than the stored state (Shopify can deliver
 * out of order) leaves the order as it is; its refunds are still recorded, each once.
 */
export async function upsertOrder(brandId: string, record: OrderRecord): Promise<void> {
	const row = orderRow(brandId, record);
	const { brandId: _b, source: _s, orderKey: _k, ...changes } = row;
	await db.transaction(async (tx) => {
		await tx
			.insert(revenueOrders)
			.values(row)
			.onConflictDoUpdate({
				target: [revenueOrders.brandId, revenueOrders.source, revenueOrders.orderKey],
				set: {
					...changes,
					// A first contact once known is kept when a later update no longer carries it.
					firstAssistant: sql`coalesce(excluded.first_assistant, ${revenueOrders.firstAssistant})`,
					updatedAt: new Date(),
				},
				setWhere: sql`${revenueOrders.sourceUpdatedAt} IS NULL OR excluded.source_updated_at IS NULL OR excluded.source_updated_at >= ${revenueOrders.sourceUpdatedAt}`,
			});
		await writeRefunds(tx, brandId, record.source, record.orderKey, record.refunds, record.source === "woocommerce");
	});
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function writeRefunds(
	tx: Tx | typeof db,
	brandId: string,
	source: OrderSource,
	orderKey: string,
	refunds: RefundDraft[],
	replace: boolean,
): Promise<void> {
	if (replace) {
		await tx
			.delete(revenueRefunds)
			.where(
				and(
					eq(revenueRefunds.brandId, brandId),
					eq(revenueRefunds.source, source),
					eq(revenueRefunds.orderKey, orderKey),
				),
			);
	}
	if (refunds.length === 0) return;
	await tx
		.insert(revenueRefunds)
		.values(refunds.map((refund) => ({ brandId, source, orderKey, ...refund })))
		.onConflictDoNothing();
}

export async function recordRefunds(
	brandId: string,
	source: OrderSource,
	orderKey: string,
	refunds: RefundDraft[],
): Promise<void> {
	await writeRefunds(db, brandId, source, orderKey, refunds, false);
}

/** Replaces the GA4 orders of the window: GA4 revises recent days. */
export async function replaceGa4Orders(brandId: string, since: Date, records: OrderRecord[]): Promise<void> {
	await db.transaction(async (tx) => {
		await tx
			.delete(revenueOrders)
			.where(
				and(eq(revenueOrders.brandId, brandId), eq(revenueOrders.source, "ga4"), gte(revenueOrders.occurredAt, since)),
			);
		const rows = records.map((record) => orderRow(brandId, record));
		const chunks = Array.from({ length: Math.ceil(rows.length / INSERT_CHUNK) }, (_, i) =>
			rows.slice(i * INSERT_CHUNK, (i + 1) * INSERT_CHUNK),
		);
		await chunks.reduce(
			(previous, chunk) =>
				previous.then(() =>
					tx
						.insert(revenueOrders)
						.values(chunk)
						.onConflictDoNothing()
						.then(() => undefined),
				),
			Promise.resolve(),
		);
	});
}

/** The orders of every source between two dates, with their refunds. */
export async function loadOrders(brandId: string, from: Date, to: Date): Promise<StoredOrder[]> {
	const rows = await db
		.select()
		.from(revenueOrders)
		.where(
			and(eq(revenueOrders.brandId, brandId), gte(revenueOrders.occurredAt, from), lt(revenueOrders.occurredAt, to)),
		);
	const keys = [...new Set(rows.filter((row) => row.source !== "ga4").map((row) => row.orderKey))];
	const refunds =
		keys.length === 0
			? []
			: await db
					.select()
					.from(revenueRefunds)
					.where(and(eq(revenueRefunds.brandId, brandId), inArray(revenueRefunds.orderKey, keys)));
	const byOrder = refunds.reduce((map, refund) => {
		const key = `${refund.source}|${refund.orderKey}`;
		return map.set(key, [...(map.get(key) ?? []), { amount: refund.amount, currency: refund.currency }]);
	}, new Map<string, { amount: number; currency: string | null }[]>());
	return rows.map((row) => ({
		id: row.id,
		source: row.source as OrderSource,
		orderKey: row.orderKey,
		matchKeys: row.matchKeys,
		occurredAt: row.occurredAt,
		currency: row.currency,
		amount: row.amount,
		status: row.status,
		lastAssistant: row.lastAssistant,
		firstAssistant: row.firstAssistant,
		landingPath: row.landingPath,
		evidence: row.evidence,
		refunds: byOrder.get(`${row.source}|${row.orderKey}`) ?? [],
	}));
}

/** Whether a store (Shopify or WooCommerce) has ever sent an order for the brand. */
export async function storeConnected(brandId: string): Promise<boolean> {
	const [row] = await db
		.select({ id: revenueOrders.id })
		.from(revenueOrders)
		.where(and(eq(revenueOrders.brandId, brandId), inArray(revenueOrders.source, ["shopify", "woocommerce"])))
		.limit(1);
	return Boolean(row);
}

// ── Costs ──────────────────────────────────────────────────────────────────

export type CostRow = typeof revenueCosts.$inferSelect;

export async function listCosts(brandId: string): Promise<CostRow[]> {
	return db.select().from(revenueCosts).where(eq(revenueCosts.brandId, brandId)).orderBy(revenueCosts.month);
}

export async function saveCost(brandId: string, cost: Omit<CostRow, "brandId">): Promise<void> {
	const { month: _m, ...values } = cost;
	await db
		.insert(revenueCosts)
		.values({ brandId, ...cost })
		.onConflictDoUpdate({ target: [revenueCosts.brandId, revenueCosts.month], set: values });
}

export async function deleteCost(brandId: string, month: string): Promise<void> {
	await db.delete(revenueCosts).where(and(eq(revenueCosts.brandId, brandId), eq(revenueCosts.month, month)));
}

// ── Exchange rates ─────────────────────────────────────────────────────────

export async function saveReferenceRates(rates: ReferenceRate[]): Promise<number> {
	const valid = rates.filter((rate) => isCurrencyCode(rate.currency) && rate.perEur > 0);
	const chunks = Array.from({ length: Math.ceil(valid.length / INSERT_CHUNK) }, (_, i) =>
		valid.slice(i * INSERT_CHUNK, (i + 1) * INSERT_CHUNK),
	);
	await chunks.reduce(
		(previous, chunk) =>
			previous.then(() =>
				db
					.insert(revenueFxRates)
					.values(chunk)
					.onConflictDoUpdate({
						target: [revenueFxRates.day, revenueFxRates.currency, revenueFxRates.source],
						set: { perEur: sql`excluded.per_eur` },
					})
					.then(() => undefined),
			),
		Promise.resolve(),
	);
	return valid.length;
}

export async function loadReferenceRates(fromDay: string, toDay: string): Promise<ReferenceRate[]> {
	return db
		.select()
		.from(revenueFxRates)
		.where(and(gte(revenueFxRates.day, fromDay), lt(revenueFxRates.day, toDay)));
}

export async function listManualRates(brandId: string): Promise<ManualRate[]> {
	return db
		.select({
			day: revenueFxManual.day,
			base: revenueFxManual.base,
			quote: revenueFxManual.quote,
			rate: revenueFxManual.rate,
		})
		.from(revenueFxManual)
		.where(eq(revenueFxManual.brandId, brandId))
		.orderBy(revenueFxManual.day);
}

export async function saveManualRate(brandId: string, rate: ManualRate): Promise<void> {
	await db
		.insert(revenueFxManual)
		.values({ brandId, ...rate })
		.onConflictDoUpdate({
			target: [revenueFxManual.brandId, revenueFxManual.day, revenueFxManual.base, revenueFxManual.quote],
			set: { rate: rate.rate },
		});
}

export async function deleteManualRate(brandId: string, rate: Omit<ManualRate, "rate">): Promise<void> {
	await db
		.delete(revenueFxManual)
		.where(
			and(
				eq(revenueFxManual.brandId, brandId),
				eq(revenueFxManual.day, rate.day),
				eq(revenueFxManual.base, rate.base),
				eq(revenueFxManual.quote, rate.quote),
			),
		);
}
