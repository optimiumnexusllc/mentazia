/**
 * Orders as each source reports them, reduced to what the revenue figures need: amount, currency, day, status,
 * the AI assistant of the visit that led to it and its landing page. Pure: parsing and attribution only. No
 * customer data is read, and order ids leave this module only as hashes scoped to the brand.
 */

import { createHash } from "node:crypto";
import { pathOf } from "../ai-bots/batch";
import { assistantFor } from "../ai-bots/classify";
import { isCurrencyCode } from "./fx";

export type OrderSource = "shopify" | "woocommerce" | "ga4";
export type OrderStatus = "paid" | "pending" | "cancelled" | "refunded" | "test";
export type Evidence = "referrer" | "utm" | "source-name" | "journey" | "woo" | "ga4-session" | "ga4-first-user";

export interface Touch {
	assistant: string | null;
	evidence: Evidence | null;
	landingPath: string | null;
}

export interface RefundDraft {
	refundKey: string;
	amount: number;
	currency: string | null;
	occurredAt: Date;
}

/** An order before its ids are hashed with the brand. */
export interface OrderDraft {
	source: OrderSource;
	/** The source's own id, the one the order is stored under. */
	id: string;
	/** Every other id the order may appear under (an order name, a number GA4 receives…). */
	aliases: string[];
	occurredAt: Date;
	currency: string;
	amount: number;
	status: OrderStatus;
	last: Touch;
	first: Touch | null;
	sourceUpdatedAt: Date | null;
	refunds: RefundDraft[];
}

export interface OrderRecord extends Omit<OrderDraft, "id" | "aliases"> {
	orderKey: string;
	matchKeys: string[];
}

const KEY_CHARS = 32;
const MAX_ID = 128;
const MAX_LANDING = 2_048;

/** "#1001", " 1001 " and "1001" are one order everywhere. */
export function normalizeOrderId(raw: string | number): string {
	const value = String(raw).trim().toLowerCase();
	return (value.startsWith("#") ? value.slice(1) : value).trim().slice(0, MAX_ID);
}

export function orderHash(brandId: string, raw: string | number): string {
	return createHash("sha256")
		.update(`${brandId}:order:${normalizeOrderId(raw)}`)
		.digest("base64url")
		.slice(0, KEY_CHARS);
}

export function withKeys(brandId: string, draft: OrderDraft): OrderRecord {
	const { id, aliases, ...rest } = draft;
	const orderKey = orderHash(brandId, id);
	const others = aliases.filter((alias) => normalizeOrderId(alias) !== "").map((alias) => orderHash(brandId, alias));
	return { ...rest, orderKey, matchKeys: [...new Set([orderKey, ...others])] };
}

const NO_TOUCH: Touch = { assistant: null, evidence: null, landingPath: null };

function landingOf(landing: string | null | undefined): string | null {
	if (!landing) return null;
	return pathOf(landing.slice(0, MAX_LANDING));
}

/**
 * The assistant a visit came from: its referrer first, then the utm_source of its landing address, then the
 * name a sales channel gave the order (an order placed inside an assistant).
 */
export function touchFrom(input: {
	referrer?: string | null;
	landing?: string | null;
	utmSource?: string | null;
	sourceName?: string | null;
}): Touch {
	const landingPath = landingOf(input.landing);
	const byReferrer = input.referrer ? assistantFor({ referrer: input.referrer }) : null;
	if (byReferrer) return { assistant: byReferrer, evidence: "referrer", landingPath };
	const utm = input.utmSource ? `/?utm_source=${encodeURIComponent(input.utmSource)}` : "";
	const byUtm = assistantFor({ url: input.landing ?? "" }) ?? (utm ? assistantFor({ url: utm }) : null);
	if (byUtm) return { assistant: byUtm, evidence: "utm", landingPath };
	const bySource = input.sourceName
		? assistantFor({ url: `/?utm_source=${encodeURIComponent(input.sourceName)}` })
		: null;
	if (bySource) return { assistant: bySource, evidence: "source-name", landingPath };
	return { ...NO_TOUCH, landingPath };
}

const money = (value: unknown): number => {
	const n = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
	return Number.isFinite(n) && n >= 0 ? n : 0;
};

const dateOr = (value: unknown, fallback: Date | null): Date | null => {
	const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
	return Number.isFinite(time) ? new Date(time) : fallback;
};

// ── Shopify ────────────────────────────────────────────────────────────────

interface ShopifyTransaction {
	id?: number | string;
	kind?: string;
	status?: string;
	amount?: string | number;
	currency?: string | null;
}

interface ShopifyRefund {
	id?: number | string;
	order_id?: number | string;
	created_at?: string;
	processed_at?: string | null;
	transactions?: ShopifyTransaction[];
}

export interface ShopifyOrder {
	id?: number | string;
	name?: string;
	order_number?: number | string;
	created_at?: string;
	processed_at?: string;
	updated_at?: string;
	cancelled_at?: string | null;
	test?: boolean;
	currency?: string;
	total_price?: string | number;
	financial_status?: string | null;
	landing_site?: string | null;
	referring_site?: string | null;
	source_name?: string | null;
	refunds?: ShopifyRefund[];
}

const PAID = new Set(["paid", "partially_paid", "partially_refunded"]);
const CANCELLED = new Set(["voided"]);

export function shopifyStatus(order: ShopifyOrder): OrderStatus {
	if (order.test) return "test";
	if (order.cancelled_at || CANCELLED.has(order.financial_status ?? "")) return "cancelled";
	if (order.financial_status === "refunded") return "refunded";
	return PAID.has(order.financial_status ?? "") ? "paid" : "pending";
}

/** A refund's successful refund transactions, each kept once by its own id. */
export function shopifyRefunds(refund: ShopifyRefund, fallback: Date): RefundDraft[] {
	const occurredAt = dateOr(refund.processed_at ?? refund.created_at, fallback) ?? fallback;
	return (refund.transactions ?? [])
		.filter((tx) => tx.kind === "refund" && tx.status === "success" && money(tx.amount) > 0)
		.map((tx, index) => ({
			refundKey: `${refund.id ?? "refund"}:${tx.id ?? index}`,
			amount: money(tx.amount),
			currency: tx.currency && isCurrencyCode(tx.currency) ? tx.currency : null,
			occurredAt,
		}));
}

export function shopifyOrderDraft(
	order: ShopifyOrder,
	journey: { first: Touch; last: Touch } | null = null,
): OrderDraft | null {
	const currency = (order.currency ?? "").toUpperCase();
	if (order.id === undefined || !isCurrencyCode(currency)) return null;
	const occurredAt = dateOr(order.processed_at ?? order.created_at, null);
	if (!occurredAt) return null;
	const fromOrder = touchFrom({
		referrer: order.referring_site,
		landing: order.landing_site,
		sourceName: order.source_name,
	});
	const last = journey?.last.assistant ? journey.last : fromOrder;
	return {
		source: "shopify",
		id: String(order.id),
		aliases: [order.name, order.order_number]
			.filter((v): v is string | number => v !== undefined && v !== null)
			.map(String),
		occurredAt,
		currency,
		amount: money(order.total_price),
		status: shopifyStatus(order),
		last: last.landingPath ? last : { ...last, landingPath: fromOrder.landingPath },
		first: journey?.first ?? null,
		sourceUpdatedAt: dateOr(order.updated_at, null),
		refunds: (order.refunds ?? []).flatMap((refund) => shopifyRefunds(refund, occurredAt)),
	};
}

interface JourneyVisit {
	landingPage?: string | null;
	referrerUrl?: string | null;
	source?: string | null;
	utmParameters?: { source?: string | null } | null;
}

export interface CustomerJourneySummary {
	ready?: boolean;
	firstVisit?: JourneyVisit | null;
	lastVisit?: JourneyVisit | null;
}

function journeyTouch(visit: JourneyVisit | null | undefined): Touch {
	if (!visit) return NO_TOUCH;
	const touch = touchFrom({
		referrer: visit.referrerUrl,
		landing: visit.landingPage,
		utmSource: visit.utmParameters?.source ?? null,
		sourceName: visit.source,
	});
	return touch.assistant ? { ...touch, evidence: "journey" } : touch;
}

/** First and last visit of Shopify's `customerJourneySummary` (GraphQL Admin API), once Shopify has built it. */
export function journeyTouches(
	summary: CustomerJourneySummary | null | undefined,
): { first: Touch; last: Touch } | null {
	if (!summary?.ready) return null;
	return { first: journeyTouch(summary.firstVisit), last: journeyTouch(summary.lastVisit) };
}

// ── WooCommerce (sent by the Mentazia GEO plugin) ──────────────────────────

export interface WooTouchInput {
	referrer?: string;
	utm?: string;
	landing?: string;
}

export interface WooOrderInput {
	id: string;
	number?: string;
	created: string;
	updated?: string;
	total: number;
	refunded?: number;
	currency: string;
	status: string;
	last?: WooTouchInput;
	first?: WooTouchInput;
}

/** "on-hold" waits for a payment (bank transfer, cheque): pending until WooCommerce moves it on. */
const WOO_PAID = new Set(["processing", "completed"]);
const WOO_CANCELLED = new Set(["cancelled", "failed", "trash", "checkout-draft"]);

export function wooStatus(status: string, total: number, refunded: number): OrderStatus {
	if (WOO_CANCELLED.has(status)) return "cancelled";
	if (status === "refunded" || (total > 0 && refunded >= total)) return "refunded";
	return WOO_PAID.has(status) ? "paid" : "pending";
}

function wooTouch(input: WooTouchInput | undefined): Touch | null {
	if (!input) return null;
	const touch = touchFrom({ referrer: input.referrer, landing: input.landing, utmSource: input.utm });
	return touch.assistant ? { ...touch, evidence: "woo" } : touch;
}

export function wooOrderDraft(order: WooOrderInput): OrderDraft | null {
	const occurredAt = dateOr(order.created, null);
	const currency = order.currency.toUpperCase();
	if (!occurredAt || !isCurrencyCode(currency)) return null;
	const refunded = money(order.refunded);
	return {
		source: "woocommerce",
		id: order.id,
		aliases: order.number ? [order.number] : [],
		occurredAt,
		currency,
		amount: money(order.total),
		status: wooStatus(order.status, money(order.total), refunded),
		last: wooTouch(order.last) ?? NO_TOUCH,
		first: wooTouch(order.first),
		sourceUpdatedAt: dateOr(order.updated, null),
		// The plugin sends the order's refunded total: one refund line that each delivery replaces.
		refunds: refunded > 0 ? [{ refundKey: "total", amount: refunded, currency, occurredAt }] : [],
	};
}
