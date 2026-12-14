import { describe, expect, it } from "vitest";
import { extractEvent, subscriptionFacts } from "./extract";

const event = (type: string, object: object, previous?: object) => ({
	id: "evt_1",
	type,
	created: 1_765_000_000,
	livemode: false,
	api_version: "2026-11-18.endive",
	data: { object, ...(previous ? { previous_attributes: previous } : {}) },
});

describe("extractEvent", () => {
	it("reads a failed invoice on the current API, without the customer's personal data", () => {
		const extracted = extractEvent(
			event("invoice.payment_failed", {
				object: "invoice",
				id: "in_1",
				customer: "cus_1",
				customer_email: "someone@example.com",
				customer_name: "Someone",
				amount_due: 14_900,
				amount_paid: 0,
				currency: "XOF",
				attempt_count: 2,
				next_payment_attempt: 1_765_100_000,
				number: "ABC-0001",
				parent: { type: "subscription_details", subscription_details: { subscription: "sub_1" } },
			}),
		);
		expect(extracted).toMatchObject({
			objectId: "in_1",
			stripeCustomerId: "cus_1",
			stripeSubscriptionId: "sub_1",
			amount: 14_900,
			currency: "xof",
			details: { attemptCount: 2, invoiceNumber: "ABC-0001", nextPaymentAttempt: "2025-12-07T09:33:20.000Z" },
		});
		expect(JSON.stringify(extracted)).not.toContain("someone@example.com");
	});

	it("reads the subscription of an invoice on an API older than 2025-03-31", () => {
		const extracted = extractEvent(
			event("invoice.paid", {
				object: "invoice",
				id: "in_2",
				subscription: "sub_2",
				amount_paid: 2900,
				currency: "usd",
			}),
		);
		expect(extracted).toMatchObject({ stripeSubscriptionId: "sub_2", amount: 2900 });
	});

	it("reads a dispute's response deadline and its charge", () => {
		const extracted = extractEvent(
			event("charge.dispute.created", {
				object: "dispute",
				id: "dp_1",
				charge: "ch_1",
				amount: 9900,
				currency: "eur",
				status: "needs_response",
				reason: "fraudulent",
				evidence_details: { due_by: 1_766_000_000 },
			}),
		);
		expect(extracted).toMatchObject({
			objectId: "dp_1",
			amount: 9900,
			details: { status: "needs_response", chargeId: "ch_1", dueBy: "2025-12-17T19:33:20.000Z" },
		});
	});

	it("keeps the running refunded total of a charge, never its card", () => {
		const extracted = extractEvent(
			event("charge.refunded", {
				object: "charge",
				id: "ch_1",
				customer: "cus_1",
				amount: 9900,
				amount_refunded: 4000,
				currency: "eur",
				payment_method_details: { card: { last4: "4242", brand: "visa" } },
				billing_details: { email: "someone@example.com" },
			}),
		);
		expect(extracted.amount).toBe(4000);
		expect(JSON.stringify(extracted)).not.toContain("4242");
		expect(JSON.stringify(extracted)).not.toContain("someone@example.com");
	});

	it("records the previous status of a subscription update", () => {
		const extracted = extractEvent(
			event(
				"customer.subscription.updated",
				{ object: "subscription", id: "sub_1", customer: "cus_1", status: "past_due" },
				{ status: "active" },
			),
		);
		expect(extracted.details).toMatchObject({ status: "past_due", previousStatus: "active" });
	});
});

describe("subscriptionFacts", () => {
	it("reads prices, quantities, period end on items and expanded discounts", () => {
		const facts = subscriptionFacts({
			object: "subscription",
			id: "sub_1",
			customer: { id: "cus_1" },
			status: "active",
			currency: "usd",
			livemode: true,
			start_date: 1_760_000_000,
			items: {
				data: [
					{
						quantity: 1,
						current_period_end: 1_767_000_000,
						price: {
							currency: "usd",
							unit_amount: 299_000,
							lookup_key: "elmo_cloud_pro_annual",
							recurring: { interval: "year" },
						},
					},
					{
						quantity: 2,
						current_period_end: 1_767_000_000,
						price: { currency: "usd", unit_amount: 5000, recurring: { interval: "year", interval_count: 1 } },
					},
				],
			},
			discounts: [{ id: "di_1", source: { coupon: { duration: "forever", percent_off: 10 } }, end: null }],
		});
		expect(facts).toMatchObject({
			stripeCustomerId: "cus_1",
			currentPeriodEnd: new Date(1_767_000_000_000),
			lines: [
				{ unitAmount: 299_000, quantity: 1, interval: "year", lookupKey: "elmo_cloud_pro_annual" },
				{ unitAmount: 5000, quantity: 2, interval: "year" },
			],
			discounts: [{ percentOff: 10, duration: "forever" }],
			incomplete: false,
		});
	});

	it("flags discounts sent as bare ids, whose amount must be read again", () => {
		const facts = subscriptionFacts({ object: "subscription", id: "sub_1", status: "active", discounts: ["di_1"] });
		expect(facts?.incomplete).toBe(true);
		const couponAsId = subscriptionFacts({
			object: "subscription",
			id: "sub_1",
			status: "active",
			discounts: [{ id: "di_1", source: { coupon: "co_1" } }],
		});
		expect(couponAsId?.incomplete).toBe(true);
	});
});

describe("subscriptionFacts in the subscription's currency", () => {
	const STARTER_USD = 2900;
	const STARTER_XOF = 15_000;
	const COUPON_USD = 500;
	const COUPON_XOF = 3000;
	const starter = {
		id: "price_starter",
		currency: "usd",
		unit_amount: STARTER_USD,
		recurring: { interval: "month" },
		currency_options: { usd: { unit_amount: STARTER_USD }, xof: { unit_amount: STARTER_XOF } },
	};
	const subscription = (price: object, discounts: unknown[] = []) => ({
		object: "subscription",
		id: "sub_xof",
		status: "active",
		currency: "xof",
		items: { data: [{ quantity: 1, price }] },
		discounts,
	});

	it("reads a CFA subscription's price from the price's XOF option, never its USD amount", () => {
		const facts = subscriptionFacts(subscription(starter));
		expect(facts).toMatchObject({ currency: "xof", incomplete: false, lines: [{ unitAmount: STARTER_XOF }] });
	});

	it("knows no amount when the options were not sent, and asks for a read rather than guess", () => {
		const { currency_options: _omitted, ...bare } = starter;
		const facts = subscriptionFacts(subscription(bare));
		expect(facts).toMatchObject({ incomplete: true, lines: [] });
	});

	it("takes an amount-off coupon in the subscription's currency", () => {
		const coupon = {
			duration: "forever",
			percent_off: null,
			amount_off: COUPON_USD,
			currency: "usd",
			currency_options: { xof: { amount_off: COUPON_XOF } },
		};
		const facts = subscriptionFacts(subscription(starter, [{ id: "di_1", source: { coupon }, end: null }]));
		expect(facts?.discounts).toEqual([{ percentOff: null, amountOff: COUPON_XOF, duration: "forever", end: null }]);
		const { currency_options: _none, ...usdOnly } = coupon;
		const unknown = subscriptionFacts(subscription(starter, [{ id: "di_1", source: { coupon: usdOnly } }]));
		expect(unknown).toMatchObject({ incomplete: true, lines: [] });
	});
});
