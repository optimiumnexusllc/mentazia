/**
 * Reads the few fields the follow-up page needs from a Stripe event, whatever API version rendered it: an event
 * from the webhook uses the endpoint's version, one from `events.list` the version current when it was created.
 * Card details, names, e-mail and postal addresses are never read.
 */

import type { BillingDiscount, BillingEventDetails, BillingPriceLine } from "../db/schema-billing";

type Obj = Record<string, unknown>;

/** The shape shared by `Stripe.Event` and the events this module is tested with. */
export interface StripeEventLike {
	id: string;
	type: string;
	created: number;
	livemode: boolean;
	api_version?: string | null;
	data: { object: object; previous_attributes?: object | null };
}

/** Events the page reads; also the `types` filter of the catch-up (Stripe accepts up to 20). */
export const TRACKED_EVENT_TYPES = [
	"checkout.session.completed",
	"customer.subscription.created",
	"customer.subscription.updated",
	"customer.subscription.deleted",
	"customer.subscription.paused",
	"customer.subscription.resumed",
	"customer.subscription.trial_will_end",
	"invoice.paid",
	"invoice.payment_failed",
	"invoice.payment_action_required",
	"invoice.upcoming",
	"invoice.finalization_failed",
	"charge.refunded",
	"charge.dispute.created",
	"charge.dispute.updated",
	"charge.dispute.closed",
	"charge.dispute.funds_withdrawn",
	"radar.early_fraud_warning.created",
] as const;

const TRACKED: ReadonlySet<string> = new Set(TRACKED_EVENT_TYPES);

export function isTrackedEventType(type: string): boolean {
	return TRACKED.has(type);
}

export interface ExtractedEvent {
	stripeEventId: string;
	type: string;
	livemode: boolean;
	apiVersion: string | null;
	objectType: string | null;
	objectId: string | null;
	stripeCustomerId: string | null;
	stripeSubscriptionId: string | null;
	amount: number | null;
	currency: string | null;
	details: BillingEventDetails;
	stripeCreatedAt: Date;
}

const MS_PER_SECOND = 1000;

const asObj = (value: unknown): Obj | null =>
	value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : null;

const str = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

const int = (value: unknown): number | null =>
	typeof value === "number" && Number.isSafeInteger(value) ? value : null;

/** An id, whether Stripe sent the id or the expanded object. */
export const idOf = (value: unknown): string | null => str(value) ?? str(asObj(value)?.id);

export const isoFromUnix = (value: unknown): string | null => {
	const seconds = int(value);
	return seconds === null ? null : new Date(seconds * MS_PER_SECOND).toISOString();
};

function invoiceSubscription(invoice: Obj): string | null {
	const details = asObj(asObj(invoice.parent)?.subscription_details);
	return idOf(details?.subscription) ?? idOf(invoice.subscription);
}

function invoiceAmount(type: string, invoice: Obj): number | null {
	if (type === "invoice.paid") return int(invoice.amount_paid);
	return int(invoice.amount_due);
}

function fromInvoice(type: string, invoice: Obj): Partial<ExtractedEvent> {
	return {
		stripeCustomerId: idOf(invoice.customer),
		stripeSubscriptionId: invoiceSubscription(invoice),
		amount: invoiceAmount(type, invoice),
		details: {
			status: str(invoice.status),
			invoiceNumber: str(invoice.number),
			billingReason: str(invoice.billing_reason),
			attemptCount: int(invoice.attempt_count),
			nextPaymentAttempt: isoFromUnix(invoice.next_payment_attempt),
			periodEnd: isoFromUnix(invoice.period_end),
			invoiceId: str(invoice.id),
		},
	};
}

/** Stripe moved `current_period_end` from the subscription to its items in 2025-03-31.basil. */
export function subscriptionPeriodEnd(subscription: Obj): string | null {
	const legacy = isoFromUnix(subscription.current_period_end);
	if (legacy) return legacy;
	const items = asObj(subscription.items)?.data;
	const ends = (Array.isArray(items) ? items : [])
		.map((item) => int(asObj(item)?.current_period_end))
		.filter((value): value is number => value !== null);
	return ends.length > 0 ? isoFromUnix(Math.min(...ends)) : null;
}

function fromSubscription(subscription: Obj, previous: Obj | null): Partial<ExtractedEvent> {
	return {
		stripeCustomerId: idOf(subscription.customer),
		stripeSubscriptionId: str(subscription.id),
		details: {
			status: str(subscription.status),
			previousStatus: str(previous?.status),
			trialEnd: isoFromUnix(subscription.trial_end),
			periodEnd: subscriptionPeriodEnd(subscription),
			cancelAtPeriodEnd:
				typeof subscription.cancel_at_period_end === "boolean" ? subscription.cancel_at_period_end : null,
		},
	};
}

function fromCharge(type: string, charge: Obj): Partial<ExtractedEvent> {
	const refunded = int(charge.amount_refunded);
	return {
		stripeCustomerId: idOf(charge.customer),
		amount: type === "charge.refunded" ? refunded : int(charge.amount),
		details: {
			status: str(charge.status),
			chargeId: str(charge.id),
			invoiceId: idOf(charge.invoice),
			amountRefunded: refunded,
		},
	};
}

function fromDispute(dispute: Obj): Partial<ExtractedEvent> {
	const charge = asObj(dispute.charge);
	return {
		stripeCustomerId: idOf(charge?.customer),
		amount: int(dispute.amount),
		details: {
			status: str(dispute.status),
			disputeReason: str(dispute.reason),
			dueBy: isoFromUnix(asObj(dispute.evidence_details)?.due_by),
			chargeId: idOf(dispute.charge),
		},
	};
}

function fromCheckout(session: Obj): Partial<ExtractedEvent> {
	return {
		stripeCustomerId: idOf(session.customer),
		stripeSubscriptionId: idOf(session.subscription),
		amount: int(session.amount_total),
		details: { status: str(session.payment_status) },
	};
}

function fromFraudWarning(warning: Obj): Partial<ExtractedEvent> {
	return { details: { chargeId: idOf(warning.charge), status: str(warning.fraud_type) } };
}

type ObjectReader = (type: string, object: Obj, previous: Obj | null) => Partial<ExtractedEvent>;

const READERS: Record<string, ObjectReader> = {
	invoice: (type, object) => fromInvoice(type, object),
	subscription: (_type, object, previous) => fromSubscription(object, previous),
	charge: (type, object) => fromCharge(type, object),
	dispute: (_type, object) => fromDispute(object),
	"checkout.session": (_type, object) => fromCheckout(object),
	"radar.early_fraud_warning": (_type, object) => fromFraudWarning(object),
};

function byObjectType(type: string, object: Obj, previous: Obj | null): Partial<ExtractedEvent> {
	const reader = READERS[str(object.object) ?? ""];
	return reader ? reader(type, object, previous) : { stripeCustomerId: idOf(object.customer) };
}

const compact = (details: BillingEventDetails | undefined): BillingEventDetails =>
	Object.fromEntries(Object.entries(details ?? {}).filter(([, value]) => value !== null && value !== undefined));

export function extractEvent(event: StripeEventLike): ExtractedEvent {
	const object = event.data.object as Obj;
	const parts = byObjectType(event.type, object, asObj(event.data.previous_attributes));
	return {
		stripeEventId: event.id,
		type: event.type,
		livemode: event.livemode,
		apiVersion: event.api_version ?? null,
		objectType: str(object.object),
		objectId: str(object.id),
		stripeCustomerId: parts.stripeCustomerId ?? null,
		stripeSubscriptionId: parts.stripeSubscriptionId ?? null,
		amount: parts.amount ?? null,
		currency: str(object.currency)?.toLowerCase() ?? null,
		details: compact(parts.details),
		stripeCreatedAt: new Date(event.created * MS_PER_SECOND),
	};
}

const INTERVALS = new Set(["day", "week", "month", "year"]);

/**
 * An amount in `currency`: the object's own when that is its currency, else its `currency_options` entry (which
 * Stripe sends only when expanded). Undefined when unknown; a price priced in USD and billed in XOF must never be
 * read as its USD figure.
 */
function amountIn(
	source: Obj | null,
	field: "unit_amount" | "amount_off",
	currency: string,
): number | null | undefined {
	if (!source) return undefined;
	if (str(source.currency)?.toLowerCase() === currency) return int(source[field]);
	const option = asObj(asObj(source.currency_options)?.[currency]);
	return option ? int(option[field]) : undefined;
}

type LineRead = { line: BillingPriceLine | null; incomplete: boolean };

function priceLine(item: unknown, currency: string): LineRead {
	const price = asObj(asObj(item)?.price);
	const recurring = asObj(price?.recurring);
	const interval = str(recurring?.interval);
	if (!interval || !INTERVALS.has(interval)) return { line: null, incomplete: false };
	const unitAmount = amountIn(price, "unit_amount", currency);
	if (unitAmount === undefined || unitAmount === null) return { line: null, incomplete: true };
	return {
		line: {
			unitAmount,
			quantity: int(asObj(item)?.quantity) ?? 1,
			interval: interval as BillingPriceLine["interval"],
			intervalCount: int(recurring?.interval_count) ?? 1,
			lookupKey: str(price?.lookup_key),
		},
		incomplete: false,
	};
}

type DiscountRead = { discount: BillingDiscount | null; incomplete: boolean };

/** A discount whose coupon Stripe sent expanded; a bare id, or an amount off in another currency, needs a read. */
function discountOf(value: unknown, currency: string): DiscountRead {
	const discount = asObj(value);
	const coupon = asObj(discount?.coupon) ?? asObj(asObj(discount?.source)?.coupon);
	if (!coupon) return { discount: null, incomplete: true };
	const duration = str(coupon.duration);
	if (duration !== "forever" && duration !== "once" && duration !== "repeating") {
		return { discount: null, incomplete: false };
	}
	const percentOff = typeof coupon.percent_off === "number" ? coupon.percent_off : null;
	const amountOff = percentOff === null ? amountIn(coupon, "amount_off", currency) : null;
	if (amountOff === undefined) return { discount: null, incomplete: true };
	return { discount: { percentOff, amountOff, duration, end: isoFromUnix(discount?.end) }, incomplete: false };
}

export interface SubscriptionFacts {
	stripeSubscriptionId: string;
	stripeCustomerId: string | null;
	status: string;
	currency: string;
	/** In the subscription's currency; empty when any line's amount in it is unknown, so no partial figure counts. */
	lines: BillingPriceLine[];
	discounts: BillingDiscount[];
	/**
	 * Whether a price or coupon came without its amount in the subscription's currency (Stripe sends currency
	 * options and coupons only when expanded): the subscription should be read again.
	 */
	incomplete: boolean;
	startedAt: Date | null;
	trialEnd: Date | null;
	currentPeriodEnd: Date | null;
	cancelAtPeriodEnd: boolean;
	endedAt: Date | null;
	livemode: boolean;
}

const dateOrNull = (iso: string | null) => (iso ? new Date(iso) : null);

function discountsOf(subscription: Obj, currency: string): { discounts: BillingDiscount[]; incomplete: boolean } {
	const raw = [
		...(Array.isArray(subscription.discounts) ? subscription.discounts : []),
		...(subscription.discount ? [subscription.discount] : []),
	];
	const reads = raw.map((value) => discountOf(value, currency));
	return {
		discounts: reads.flatMap((read) => (read.discount ? [read.discount] : [])),
		incomplete: reads.some((read) => read.incomplete),
	};
}

function linesOf(subscription: Obj, currency: string): { lines: BillingPriceLine[]; incomplete: boolean } {
	const items = asObj(subscription.items)?.data;
	const reads = (Array.isArray(items) ? items : []).map((item) => priceLine(item, currency));
	const incomplete = reads.some((read) => read.incomplete);
	return { lines: incomplete ? [] : reads.flatMap((read) => (read.line ? [read.line] : [])), incomplete };
}

/** What a subscription object says it costs; null when it is not a subscription. */
export function subscriptionFacts(object: object): SubscriptionFacts | null {
	const subscription = object as Obj;
	const id = str(subscription.id);
	if (str(subscription.object) !== "subscription" || !id) return null;
	const currency = (str(subscription.currency) ?? "usd").toLowerCase();
	const lines = linesOf(subscription, currency);
	const discounts = discountsOf(subscription, currency);
	return {
		stripeSubscriptionId: id,
		stripeCustomerId: idOf(subscription.customer),
		status: str(subscription.status) ?? "unknown",
		currency,
		lines: discounts.incomplete ? [] : lines.lines,
		discounts: discounts.discounts,
		incomplete: lines.incomplete || discounts.incomplete,
		startedAt: dateOrNull(isoFromUnix(subscription.start_date)),
		trialEnd: dateOrNull(isoFromUnix(subscription.trial_end)),
		currentPeriodEnd: dateOrNull(subscriptionPeriodEnd(subscription)),
		cancelAtPeriodEnd: subscription.cancel_at_period_end === true,
		endedAt: dateOrNull(isoFromUnix(subscription.ended_at)),
		livemode: subscription.livemode === true,
	};
}

/** What `retrieveSubscription` expands so a subscription's cost can be read in its own currency. */
export const SUBSCRIPTION_COST_EXPAND = [
	"items.data.price.currency_options",
	"discounts.source.coupon.currency_options",
];
