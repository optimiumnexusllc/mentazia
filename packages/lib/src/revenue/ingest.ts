/** Orders arriving from Shopify (signed webhooks) and WooCommerce (the plugin, with the collection key). */

import { z } from "zod";
import { type OrderDraft, orderHash, withKeys, wooOrderDraft } from "./orders";
import { parseShopifyDelivery, shopDomain, verifyShopifyHmac } from "./shopify";
import {
	openShopifySecret,
	type RevenueSettings,
	recordRefunds,
	revenueSettingsFor,
	updateRevenueSettings,
	upsertOrder,
} from "./store";

export interface ShopifyRequest {
	/** The brand the address belongs to (`settingsForToken`). */
	settings: RevenueSettings;
	topic: string | null;
	hmac: string | null;
	shop: string | null;
	rawBody: Uint8Array;
	now?: Date;
}

export type ShopifyError = "no_secret" | "invalid_signature" | "other_store" | "invalid_json";

export type ShopifyOutcome = { ok: true; result: "stored" | "refund" | "ignored" } | { ok: false; error: ShopifyError };

async function storeDraft(brandId: string, draft: OrderDraft): Promise<void> {
	await upsertOrder(brandId, withKeys(brandId, draft));
}

/** Signed deliveries this recent show the key is right: an unsigned request then is someone else's, not news. */
export const SIGNATURE_ERROR_QUIET_MS = 60 * 60 * 1_000;

/**
 * Anyone who knows the address can post a bad signature: it is reported on the page only when no valid
 * delivery came in the last hour (a key pasted wrong), and written once, not on every request.
 */
function reportsBadSignature(settings: RevenueSettings, now: Date): boolean {
	if (settings.shopifyError === "signature") return false;
	const last = settings.shopifyLastAt?.getTime();
	return last === undefined || now.getTime() - last > SIGNATURE_ERROR_QUIET_MS;
}

/**
 * Checks and stores one Shopify webhook delivery. A delivery is accepted only with a valid signature from the
 * secret the brand saved, and only from the store that sent the first valid one.
 */
export async function receiveShopify(request: ShopifyRequest): Promise<ShopifyOutcome> {
	const { settings } = request;
	const secret = openShopifySecret(settings);
	if (!secret) return { ok: false, error: "no_secret" };
	const now = request.now ?? new Date();
	if (!verifyShopifyHmac(request.rawBody, request.hmac, secret)) {
		if (reportsBadSignature(settings, now)) {
			await updateRevenueSettings(settings.brandId, { shopifyError: "signature" });
		}
		return { ok: false, error: "invalid_signature" };
	}
	const shop = shopDomain(request.shop);
	if (settings.shopifyShop && shop !== settings.shopifyShop) return { ok: false, error: "other_store" };
	let body: unknown;
	try {
		body = JSON.parse(Buffer.from(request.rawBody).toString("utf8"));
	} catch {
		return { ok: false, error: "invalid_json" };
	}
	const delivery = parseShopifyDelivery(request.topic, body, now);
	const mark = { shopifyLastAt: now, shopifyError: null, shopifyShop: settings.shopifyShop ?? shop };
	if (delivery.kind === "ignored") {
		await updateRevenueSettings(settings.brandId, mark);
		return { ok: true, result: "ignored" };
	}
	if (delivery.kind === "refund") {
		await recordRefunds(settings.brandId, "shopify", orderHash(settings.brandId, delivery.orderId), delivery.refunds);
		await updateRevenueSettings(settings.brandId, mark);
		return { ok: true, result: "refund" };
	}
	await storeDraft(settings.brandId, delivery.draft);
	await updateRevenueSettings(settings.brandId, mark);
	return { ok: true, result: "stored" };
}

const MAX_ID = 128;
const MAX_URL = 2_048;
const MAX_UTM = 100;
const MAX_STATUS = 40;
const MAX_AMOUNT = 1e12;
export const MAX_ORDERS_PER_BATCH = 200;
const CURRENCY_LENGTH = 3;

const touchSchema = z
	.object({
		referrer: z.string().max(MAX_URL).optional(),
		utm: z.string().max(MAX_UTM).optional(),
		landing: z.string().max(MAX_URL).optional(),
	})
	.optional();

export const wooOrderSchema = z.object({
	id: z.union([z.string().trim().min(1).max(MAX_ID), z.number().int().nonnegative()]).transform(String),
	number: z
		.union([z.string().trim().max(MAX_ID), z.number().int().nonnegative()])
		.transform(String)
		.optional(),
	created: z.string().max(MAX_ID),
	updated: z.string().max(MAX_ID).optional(),
	total: z.number().min(0).max(MAX_AMOUNT),
	refunded: z.number().min(0).max(MAX_AMOUNT).optional(),
	currency: z.string().trim().length(CURRENCY_LENGTH),
	status: z.string().trim().min(1).max(MAX_STATUS),
	last: touchSchema,
	first: touchSchema,
});

export interface WooBatchResult {
	accepted: number;
	rejected: number;
}

/** `{ orders: [...] }` from the WordPress plugin; each order is an upsert, so a batch sent twice changes nothing. */
export async function receiveWooOrders(
	brandId: string,
	body: unknown,
	now = new Date(),
): Promise<WooBatchResult | null> {
	const list = (body as { orders?: unknown })?.orders;
	if (!Array.isArray(list) || list.length > MAX_ORDERS_PER_BATCH) return null;
	const drafts = list.map((item) => {
		const parsed = wooOrderSchema.safeParse(item);
		return parsed.success ? wooOrderDraft(parsed.data) : null;
	});
	const valid = drafts.filter((draft): draft is OrderDraft => draft !== null);
	await revenueSettingsFor(brandId);
	await valid.reduce((previous, draft) => previous.then(() => storeDraft(brandId, draft)), Promise.resolve());
	if (valid.length > 0) await updateRevenueSettings(brandId, { wooLastAt: now });
	return { accepted: valid.length, rejected: drafts.length - valid.length };
}
