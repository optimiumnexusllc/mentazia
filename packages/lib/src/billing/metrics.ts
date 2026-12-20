/**
 * Subscription metrics from stored facts, kept pure so the page, the exports and the tests agree. Money stays in
 * integer minor units of its own currency; amounts in different currencies are never added together here.
 */

import type { BillingDiscount, BillingPriceLine } from "../db/schema-billing";
import type { RateBook, RateUse } from "../revenue/fx";

/** Stripe's zero-decimal currencies: their minor unit is the whole unit (https://docs.stripe.com/currencies). */
const ZERO_DECIMAL_CURRENCIES: ReadonlySet<string> = new Set([
	"bif",
	"clp",
	"djf",
	"gnf",
	"jpy",
	"kmf",
	"krw",
	"mga",
	"pyg",
	"rwf",
	"ugx",
	"vnd",
	"vuv",
	"xaf",
	"xof",
	"xpf",
]);

const CENTS_DIGITS = 2;
const DECIMAL_BASE = 10;
const MONTHS_PER_YEAR = 12;
const WEEKS_PER_YEAR = 52;
const DAYS_PER_YEAR = 365;
const PERCENT = 100;

export function minorDigits(currency: string): number {
	return ZERO_DECIMAL_CURRENCIES.has(currency.toLowerCase()) ? 0 : CENTS_DIGITS;
}

/** "1234" cents → "12.34"; "15000" francs → "15000". Integer arithmetic only, for accounting exports. */
export function minorToDecimalString(amount: number, currency: string): string {
	const digits = minorDigits(currency);
	if (digits === 0) return String(amount);
	const sign = amount < 0 ? "-" : "";
	const absolute = Math.abs(amount);
	const base = DECIMAL_BASE ** digits;
	return `${sign}${Math.floor(absolute / base)}.${String(absolute % base).padStart(digits, "0")}`;
}

export function formatMinor(amount: number, currency: string, locale: "fr" | "en"): string {
	const digits = minorDigits(currency);
	return new Intl.NumberFormat(locale === "en" ? "en-US" : "fr-FR", {
		style: "currency",
		currency: currency.toUpperCase(),
		minimumFractionDigits: digits === 0 ? 0 : undefined,
		maximumFractionDigits: digits,
	})
		.format(amount / DECIMAL_BASE ** digits)
		.replace("F\u00a0CFA", "FCFA")
		.replace("F\u202fCFA", "FCFA")
		.replace("F CFA", "FCFA");
}

/** Statuses that bring in recurring revenue: a past-due subscription still counts until Stripe gives up on it. */
export const REVENUE_STATUSES: ReadonlySet<string> = new Set(["active", "past_due"]);

const MONTHS_PER_INTERVAL: Record<BillingPriceLine["interval"], number> = {
	day: MONTHS_PER_YEAR / DAYS_PER_YEAR,
	week: MONTHS_PER_YEAR / WEEKS_PER_YEAR,
	month: 1,
	year: MONTHS_PER_YEAR,
};

function lineMonthly(line: BillingPriceLine): number {
	return (line.unitAmount * line.quantity) / (MONTHS_PER_INTERVAL[line.interval] * Math.max(1, line.intervalCount));
}

function intervalMonths(lines: readonly BillingPriceLine[]): number {
	const first = lines[0];
	return first ? MONTHS_PER_INTERVAL[first.interval] * Math.max(1, first.intervalCount) : 1;
}

/** Forever and still-running repeating discounts lower recurring revenue; a one-off discount does not. */
export function discountApplies(discount: BillingDiscount, at: Date): boolean {
	if (discount.duration === "once") return false;
	if (discount.duration === "repeating" && discount.end) return new Date(discount.end) > at;
	return true;
}

export interface MrrSubscription {
	status: string;
	currency: string;
	lines: readonly BillingPriceLine[];
	discounts: readonly BillingDiscount[];
}

/** One subscription's recurring revenue per month, in minor units, unrounded. */
export function subscriptionMonthly(subscription: MrrSubscription, at: Date): number {
	const gross = subscription.lines.reduce((sum, line) => sum + lineMonthly(line), 0);
	const months = intervalMonths(subscription.lines);
	const net = subscription.discounts
		.filter((discount) => discountApplies(discount, at))
		.reduce((amount, discount) => {
			if (discount.percentOff !== null) return amount * (1 - discount.percentOff / PERCENT);
			return amount - (discount.amountOff ?? 0) / months;
		}, gross);
	return Math.max(0, net);
}

/** What a subscription's first invoice charges, in integer minor units: every discount counts, a one-off one too. */
export function firstInvoiceAmount(subscription: Pick<MrrSubscription, "lines" | "discounts">): number {
	const gross = subscription.lines.reduce((sum, line) => sum + line.unitAmount * line.quantity, 0);
	const net = subscription.discounts.reduce((amount, discount) => {
		if (discount.percentOff !== null) return amount * (1 - discount.percentOff / PERCENT);
		return amount - (discount.amountOff ?? 0);
	}, gross);
	return Math.max(0, Math.round(net));
}

/** Minor units to the decimal amount ad platforms expect (12.34 for 1234 cents, 15000 for 15000 francs). */
export function minorToMajor(amount: number, currency: string): number {
	return amount / DECIMAL_BASE ** minorDigits(currency);
}

/** Monthly recurring revenue per currency, in integer minor units, rounded once per currency. */
export function mrrByCurrency(subscriptions: readonly MrrSubscription[], at: Date): Record<string, number> {
	const totals = subscriptions
		.filter((subscription) => REVENUE_STATUSES.has(subscription.status))
		.reduce((map, subscription) => {
			const currency = subscription.currency.toLowerCase();
			return map.set(currency, (map.get(currency) ?? 0) + subscriptionMonthly(subscription, at));
		}, new Map<string, number>());
	return Object.fromEntries([...totals].map(([currency, amount]) => [currency, Math.round(amount)]));
}

export interface ChurnSubscription {
	status: string;
	startedAt: Date | null;
	endedAt: Date | null;
	trialEnd: Date | null;
}

export interface MonthMovement {
	/** Paying subscriptions on the first day of the month (trials excluded). */
	payingAtStart: number;
	/** Of those, how many ended during the month. */
	churned: number;
	/** churned ÷ payingAtStart; null when nobody was paying at the start. */
	churnRate: number | null;
	/** Subscriptions started during the month. */
	started: number;
}

/** A first payment that never succeeded: no customer was won, so none is lost. */
const NEVER_PAID: ReadonlySet<string> = new Set(["incomplete", "incomplete_expired"]);

function payingAt(subscription: ChurnSubscription, at: Date): boolean {
	if (!subscription.startedAt || subscription.startedAt >= at) return false;
	if (subscription.endedAt && subscription.endedAt < at) return false;
	return !(subscription.trialEnd && subscription.trialEnd > at);
}

const within = (date: Date | null, from: Date, to: Date) => date !== null && date >= from && date < to;

/** Customer churn for the month [from, to): a trial that is not converted is not counted as churn. */
export function monthMovement(subscriptions: readonly ChurnSubscription[], from: Date, to: Date): MonthMovement {
	const counted = subscriptions.filter((subscription) => !NEVER_PAID.has(subscription.status));
	const paying = counted.filter((subscription) => payingAt(subscription, from));
	const churned = paying.filter((subscription) => within(subscription.endedAt, from, to)).length;
	return {
		payingAtStart: paying.length,
		churned,
		churnRate: paying.length > 0 ? churned / paying.length : null,
		started: counted.filter((subscription) => within(subscription.startedAt, from, to)).length,
	};
}

export interface RefundEvent {
	chargeId: string;
	currency: string;
	/** Stripe's `amount_refunded`: the running total refunded on the charge so far. */
	cumulative: number;
	at: Date;
}

/** Totals per key, e.g. amounts per currency. */
export function sumByKey(entries: ReadonlyArray<readonly [string, number]>): Record<string, number> {
	const totals = entries.reduce(
		(map, [key, amount]) => map.set(key, (map.get(key) ?? 0) + amount),
		new Map<string, number>(),
	);
	return Object.fromEntries(totals);
}

/** Amount refunded during [from, to) per currency: the growth of each charge's running total over the window. */
export function refundsBetween(events: readonly RefundEvent[], from: Date, to: Date): Record<string, number> {
	const byCharge = events.reduce(
		(map, event) => map.set(event.chargeId, [...(map.get(event.chargeId) ?? []), event]),
		new Map<string, RefundEvent[]>(),
	);
	return sumByKey(
		[...byCharge.values()].flatMap((list): Array<[string, number]> => {
			const before = Math.max(0, ...list.filter((event) => event.at < from).map((event) => event.cumulative));
			const inside = list.filter((event) => event.at >= from && event.at < to);
			const first = inside[0];
			if (!first) return [];
			const after = Math.max(...inside.map((event) => event.cumulative));
			return [[first.currency, Math.max(0, after - before)]];
		}),
	);
}

/** Dispute statuses after which nothing more can be done. */
const CLOSED_DISPUTE_STATUSES: ReadonlySet<string> = new Set(["won", "lost", "warning_closed", "prevented"]);

export function isOpenDispute(status: string | null | undefined): boolean {
	return Boolean(status) && !CLOSED_DISPUTE_STATUSES.has(status as string);
}

export function monthBounds(at: Date): { from: Date; to: Date } {
	const from = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
	const to = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));
	return { from, to };
}

/** The Stripe dashboard page of a customer, in the mode its data lives in. */
export function stripeCustomerUrl(customerId: string, livemode: boolean): string {
	return `https://dashboard.stripe.com/${livemode ? "" : "test/"}customers/${encodeURIComponent(customerId)}`;
}

export interface EurEquivalent {
	/** Euro cents. */
	amount: number;
	rates: RateUse[];
	/** Currencies left out because no dated rate is known for them. */
	missing: string[];
}

/**
 * The per-currency totals expressed in euros with dated rates (fixed CFA parity, ECB reference rates the revenue
 * task stores); a currency without a rate is left out and named, never guessed.
 */
export function eurEquivalent(byCurrency: Record<string, number>, book: RateBook, day: string): EurEquivalent {
	const conversions = Object.entries(byCurrency).map(([currency, minor]) => ({
		code: currency.toUpperCase(),
		converted: book.convert(minor / DECIMAL_BASE ** minorDigits(currency), currency.toUpperCase(), "EUR", day),
	}));
	const done = conversions.flatMap((entry) => (entry.converted ? [entry.converted] : []));
	const rates = new Map(done.flatMap((entry) => entry.rates).map((rate) => [rate.pair, rate]));
	return {
		amount: done.reduce((sum, entry) => sum + Math.round(entry.amount * DECIMAL_BASE ** CENTS_DIGITS), 0),
		rates: [...rates.values()],
		missing: conversions.filter((entry) => !entry.converted).map((entry) => entry.code),
	};
}
