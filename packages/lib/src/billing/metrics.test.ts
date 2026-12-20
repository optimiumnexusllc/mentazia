import { describe, expect, it } from "vitest";
import type { BillingPriceLine } from "../db/schema-billing";
import { RateBook } from "../revenue/fx";
import {
	eurEquivalent,
	firstInvoiceAmount,
	formatMinor,
	isOpenDispute,
	minorToDecimalString,
	minorToMajor,
	monthMovement,
	mrrByCurrency,
	refundsBetween,
	stripeCustomerUrl,
} from "./metrics";

const NOW = new Date("2026-12-14T12:00:00Z");

const line = (unitAmount: number, interval: BillingPriceLine["interval"], quantity = 1): BillingPriceLine => ({
	unitAmount,
	quantity,
	interval,
	intervalCount: 1,
	lookupKey: null,
});

const sub = (currency: string, lines: BillingPriceLine[], status = "active", discounts = [] as never[]) => ({
	status,
	currency,
	lines,
	discounts,
});

describe("mrrByCurrency", () => {
	it("spreads an annual price over twelve months and keeps currencies apart", () => {
		const mrr = mrrByCurrency(
			[sub("usd", [line(2900, "month")]), sub("usd", [line(29_000, "year")]), sub("eur", [line(9900, "month")])],
			NOW,
		);
		expect(mrr).toEqual({ usd: 2900 + 2417, eur: 9900 });
	});

	it("counts zero-decimal CFA francs in whole francs", () => {
		const mrr = mrrByCurrency([sub("xof", [line(15_000, "month")]), sub("xof", [line(150_000, "year")])], NOW);
		expect(mrr).toEqual({ xof: 15_000 + 12_500 });
		expect(formatMinor(27_500, "xof", "fr").replace(/\s/g, " ")).toBe("27 500 FCFA");
		expect(minorToDecimalString(27_500, "xof")).toBe("27500");
		expect(minorToDecimalString(2417, "usd")).toBe("24.17");
		expect(minorToDecimalString(-5, "eur")).toBe("-0.05");
	});

	it("adds add-on quantities and leaves trials, cancelled and incomplete subscriptions out", () => {
		const mrr = mrrByCurrency(
			[
				sub("usd", [line(29_900, "month"), line(500, "month", 3)]),
				sub("usd", [line(9900, "month")], "past_due"),
				sub("usd", [line(9900, "month")], "trialing"),
				sub("usd", [line(9900, "month")], "canceled"),
				sub("usd", [line(9900, "month")], "incomplete"),
			],
			NOW,
		);
		expect(mrr).toEqual({ usd: 29_900 + 1500 + 9900 });
	});

	it("applies forever and running repeating discounts, not one-off or expired ones", () => {
		const base = [line(10_000, "month")];
		const mrr = mrrByCurrency(
			[
				{ ...sub("eur", base), discounts: [{ percentOff: 20, amountOff: null, duration: "forever", end: null }] },
				{
					...sub("eur", base),
					discounts: [{ percentOff: null, amountOff: 1000, duration: "repeating", end: "2027-03-01T00:00:00Z" }],
				},
				{ ...sub("eur", base), discounts: [{ percentOff: 50, amountOff: null, duration: "once", end: null }] },
				{
					...sub("eur", base),
					discounts: [{ percentOff: 50, amountOff: null, duration: "repeating", end: "2026-11-01T00:00:00Z" }],
				},
			],
			NOW,
		);
		expect(mrr).toEqual({ eur: 8000 + 9000 + 10_000 + 10_000 });
	});

	it("spreads a fixed discount on an annual plan over its twelve months", () => {
		const mrr = mrrByCurrency(
			[
				{
					...sub("usd", [line(120_000, "year")]),
					discounts: [{ percentOff: null, amountOff: 12_000, duration: "forever", end: null }],
				},
			],
			NOW,
		);
		expect(mrr).toEqual({ usd: 9000 });
	});
});

describe("eurEquivalent", () => {
	it("converts CFA francs at the fixed parity and names currencies without a dated rate", () => {
		const result = eurEquivalent({ xof: 655_957, eur: 1000, usd: 5000 }, new RateBook(), "2026-12-14");
		expect(result.amount).toBe(100_000 + 1000);
		expect(result.missing).toEqual(["USD"]);
		expect(result.rates.map((rate) => rate.source)).toEqual(["fixed:BCEAO"]);
	});

	it("uses a dated ECB rate for dollars when one is stored", () => {
		const book = new RateBook([{ day: "2026-12-12", currency: "USD", perEur: 1.25, source: "ecb" }]);
		const result = eurEquivalent({ usd: 12_500 }, book, "2026-12-14");
		expect(result).toMatchObject({ amount: 10_000, missing: [] });
		expect(result.rates[0]).toMatchObject({ day: "2026-12-12", source: "ecb" });
	});
});

describe("monthMovement", () => {
	const from = new Date("2026-12-01T00:00:00Z");
	const to = new Date("2027-01-01T00:00:00Z");
	const at = (iso: string) => new Date(iso);

	it("divides the subscriptions that ended by those paying on the first of the month", () => {
		const movement = monthMovement(
			[
				{ status: "active", startedAt: at("2026-06-01T00:00:00Z"), endedAt: null, trialEnd: null },
				{ status: "active", startedAt: at("2026-06-01T00:00:00Z"), endedAt: null, trialEnd: null },
				{ status: "active", startedAt: at("2026-06-01T00:00:00Z"), endedAt: null, trialEnd: null },
				{
					status: "active",
					startedAt: at("2026-09-01T00:00:00Z"),
					endedAt: at("2026-12-10T00:00:00Z"),
					trialEnd: null,
				},
				// Ended last month: neither paying at the start nor churned now.
				{
					status: "active",
					startedAt: at("2026-01-01T00:00:00Z"),
					endedAt: at("2026-11-20T00:00:00Z"),
					trialEnd: null,
				},
				// Started this month.
				{ status: "active", startedAt: at("2026-12-05T00:00:00Z"), endedAt: null, trialEnd: null },
			],
			from,
			to,
		);
		expect(movement).toEqual({ payingAtStart: 4, churned: 1, churnRate: 0.25, started: 1 });
	});

	it("does not count a trial that was never converted as churn", () => {
		const movement = monthMovement(
			[
				{
					status: "canceled",
					startedAt: at("2026-11-25T00:00:00Z"),
					endedAt: at("2026-12-09T00:00:00Z"),
					trialEnd: at("2026-12-09T00:00:00Z"),
				},
			],
			from,
			to,
		);
		expect(movement).toEqual({ payingAtStart: 0, churned: 0, churnRate: null, started: 0 });
	});

	it("leaves out subscriptions whose first payment never went through", () => {
		const movement = monthMovement(
			[
				{ status: "active", startedAt: at("2026-10-01T00:00:00Z"), endedAt: null, trialEnd: null },
				{
					status: "incomplete_expired",
					startedAt: at("2026-11-02T00:00:00Z"),
					endedAt: at("2026-12-03T00:00:00Z"),
					trialEnd: null,
				},
				{ status: "incomplete", startedAt: at("2026-12-04T00:00:00Z"), endedAt: null, trialEnd: null },
			],
			from,
			to,
		);
		expect(movement).toEqual({ payingAtStart: 1, churned: 0, churnRate: 0, started: 0 });
	});
});

describe("refundsBetween", () => {
	it("counts only what was refunded in the window from Stripe's running totals", () => {
		const from = new Date("2026-12-01T00:00:00Z");
		const to = new Date("2027-01-01T00:00:00Z");
		const refunds = refundsBetween(
			[
				{ chargeId: "ch_1", currency: "eur", cumulative: 1000, at: new Date("2026-11-20T00:00:00Z") },
				{ chargeId: "ch_1", currency: "eur", cumulative: 2500, at: new Date("2026-12-03T00:00:00Z") },
				{ chargeId: "ch_1", currency: "eur", cumulative: 4000, at: new Date("2026-12-04T00:00:00Z") },
				{ chargeId: "ch_2", currency: "xof", cumulative: 15_000, at: new Date("2026-12-10T00:00:00Z") },
			],
			from,
			to,
		);
		expect(refunds).toEqual({ eur: 3000, xof: 15_000 });
	});
});

describe("disputes and links", () => {
	it("knows which dispute statuses still need attention", () => {
		expect(isOpenDispute("needs_response")).toBe(true);
		expect(isOpenDispute("under_review")).toBe(true);
		expect(isOpenDispute("won")).toBe(false);
		expect(isOpenDispute("lost")).toBe(false);
	});

	it("links to the customer in the dashboard of the right mode", () => {
		expect(stripeCustomerUrl("cus_1", false)).toBe("https://dashboard.stripe.com/test/customers/cus_1");
		expect(stripeCustomerUrl("cus_1", true)).toBe("https://dashboard.stripe.com/customers/cus_1");
	});
});

describe("first invoice of a checkout", () => {
	it("charges the period's lines, in the subscription's own currency, after every discount", () => {
		expect(firstInvoiceAmount({ lines: [line(149_000, "month"), line(3000, "month", 2)], discounts: [] })).toBe(
			155_000,
		);
		expect(
			firstInvoiceAmount({
				lines: [line(29_000, "year")],
				discounts: [{ percentOff: 50, amountOff: null, duration: "once", end: null }],
			}),
		).toBe(14_500);
		expect(minorToMajor(155_000, "xof")).toBe(155_000);
		expect(minorToMajor(2900, "eur")).toBe(29);
	});
});
