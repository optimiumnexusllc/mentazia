import { describe, expect, it } from "vitest";
import { resolveEntitlements, type SubscriptionSnapshot } from "./entitlements";
import {
	addMonths,
	convertDuration,
	derivePrepaidStanding,
	extendPrepaid,
	isCheckoutUrl,
	maskPhone,
	mobileMoneyCurrency,
	PREPAID_GRACE_DAYS,
	paymentMethodsSentence,
	prepaidAmount,
	prepaidOffers,
} from "./mobile-money";

const NOW = new Date("2026-12-14T10:00:00Z");
const DAY = 86_400_000;
const days = (count: number) => count * DAY;
const CINETPAY_AMOUNT_STEP = 5;

const QUARTER = 3;
const HALF_YEAR = 6;
const YEAR = 12;
const STARTER_MONTH = 15_000;
const PRO_MONTH = 149_000;
const ANNUAL_MONTHS_CHARGED = 10;
const PRICE_CASES = [
	{ plan: "starter", months: 1, currency: "XOF", amount: STARTER_MONTH },
	{ plan: "starter", months: QUARTER, currency: "XAF", amount: STARTER_MONTH * QUARTER },
	{ plan: "pro", months: HALF_YEAR, currency: "XOF", amount: PRO_MONTH * HALF_YEAR },
	{ plan: "pro", months: YEAR, currency: "XOF", amount: PRO_MONTH * ANNUAL_MONTHS_CHARGED },
] as const;

describe("prepaid prices", () => {
	it("charges whole CFA francs from the plan catalog, twelve months at the annual price", () => {
		expect(PRICE_CASES.map((c) => prepaidAmount(c.plan, c.months, c.currency))).toEqual(
			PRICE_CASES.map((c) => c.amount),
		);
		const offers = prepaidOffers("XOF");
		expect(offers.every((offer) => Number.isInteger(offer.amount))).toBe(true);
		// CinetPay refuses amounts that are not a multiple of 5.
		expect(offers.every((offer) => offer.amount % CINETPAY_AMOUNT_STEP === 0)).toBe(true);
	});

	it("knows which countries pay in which CFA franc", () => {
		expect(mobileMoneyCurrency("CI")).toBe("XOF");
		expect(mobileMoneyCurrency("cm")).toBe("XAF");
		expect(mobileMoneyCurrency("FR")).toBeNull();
	});
});

describe("prepaid periods", () => {
	it("adds calendar months and clamps to the end of shorter months", () => {
		expect(addMonths(new Date("2026-01-31T12:00:00Z"), 1).toISOString()).toBe("2026-02-28T12:00:00.000Z");
		expect(addMonths(new Date("2026-11-15T00:00:00Z"), PRICE_CASES[1].months).toISOString()).toBe(
			"2027-02-15T00:00:00.000Z",
		);
	});

	it("starts a first purchase now", () => {
		const period = extendPrepaid({ current: null, plan: "pro", months: 1, now: NOW });
		expect(period.periodStart).toEqual(NOW);
		expect(period.periodEnd.toISOString()).toBe("2027-01-14T10:00:00.000Z");
	});

	it("adds a renewal of the same plan to the end of the running period", () => {
		const current = {
			plan: "pro" as const,
			periodStart: new Date("2026-12-01T00:00:00Z"),
			periodEnd: new Date("2027-01-01T00:00:00Z"),
		};
		const period = extendPrepaid({ current, plan: "pro", months: QUARTER, now: NOW });
		expect(period.periodStart).toEqual(current.periodStart);
		expect(period.periodEnd.toISOString()).toBe("2027-04-01T00:00:00.000Z");
	});

	it("starts again from now once the period and its grace have ended", () => {
		const current = {
			plan: "pro" as const,
			periodStart: new Date("2026-11-01T00:00:00Z"),
			periodEnd: new Date("2026-12-05T00:00:00Z"),
		};
		expect(extendPrepaid({ current, plan: "pro", months: 1, now: NOW }).periodStart).toEqual(NOW);
	});

	it("converts the days left when the plan changes, so nothing paid is lost", () => {
		const daysLeft = 10;
		const current = { plan: "pro" as const, periodStart: NOW, periodEnd: new Date(NOW.getTime() + days(daysLeft)) };
		const period = extendPrepaid({ current, plan: "basic", months: 1, now: NOW });
		// Ten days of Pro are worth about thirty days of Basic, at their monthly prices.
		const plainMonth = addMonths(NOW, 1);
		expect(period.periodStart).toEqual(NOW);
		expect(period.periodEnd.getTime() - plainMonth.getTime()).toBeGreaterThan(days(daysLeft + daysLeft));
	});

	it("renews during the grace days from the end of the period, not from the payment", () => {
		const end = new Date(NOW.getTime() - days(2));
		const current = { plan: "pro" as const, periodStart: new Date("2026-11-12T10:00:00Z"), periodEnd: end };
		const renewal = extendPrepaid({ current, plan: "pro", months: 1, now: NOW });
		expect(renewal.periodEnd.toISOString()).toBe(addMonths(end, 1).toISOString());
		// Changing plan in the grace days gives no credit for them either.
		const change = extendPrepaid({ current, plan: "basic", months: 1, now: NOW });
		expect(change.periodStart).toEqual(end);
		expect(change.periodEnd.toISOString()).toBe(addMonths(end, 1).toISOString());
	});

	it("keeps the day of the month across renewals from the 31st", () => {
		const first = extendPrepaid({ current: null, plan: "pro", months: 1, now: new Date("2027-01-31T08:00:00Z") });
		expect(first.periodEnd.toISOString()).toBe("2027-02-28T08:00:00.000Z");
		const second = extendPrepaid({ current: first, plan: "pro", months: 1, now: new Date("2027-02-20T08:00:00Z") });
		expect(second.periodEnd.toISOString()).toBe("2027-03-31T08:00:00.000Z");
	});

	it("records what each purchase is worth, so a refund can take back exactly that", () => {
		const first = extendPrepaid({ current: null, plan: "pro", months: 1, now: NOW });
		expect(first.grantedMs).toBe(first.periodEnd.getTime() - NOW.getTime());
		const renewal = extendPrepaid({ current: first, plan: "pro", months: QUARTER, now: NOW });
		expect(renewal.grantedMs).toBe(renewal.periodEnd.getTime() - first.periodEnd.getTime());
		const change = extendPrepaid({ current: renewal, plan: "basic", months: 1, now: NOW });
		const credit = convertDuration(renewal.periodEnd.getTime() - NOW.getTime(), "pro", "basic");
		expect(change.grantedMs).toBe(change.periodEnd.getTime() - (NOW.getTime() + credit));
	});

	it("converts time between plans at their monthly prices, both ways", () => {
		const month = days(30);
		const agencyAsStarter = convertDuration(month, "agency", "starter");
		expect(agencyAsStarter).toBeGreaterThan(month);
		expect(Math.abs(convertDuration(agencyAsStarter, "starter", "agency") - month)).toBeLessThan(DAY / 1000);
	});

	it("never overlaps a card subscription that is set to end", () => {
		const stripeEnds = new Date("2027-01-05T00:00:00Z");
		const period = extendPrepaid({ current: null, plan: "basic", months: 1, now: NOW, notBefore: stripeEnds });
		expect(period.periodStart).toEqual(stripeEnds);
	});

	it("runs a short, explicit grace before expiring", () => {
		const end = new Date("2026-12-10T00:00:00Z");
		const at = (offset: number) => new Date(end.getTime() + days(offset));
		expect(derivePrepaidStanding(end, at(-1))).toBe("active");
		expect(derivePrepaidStanding(end, at(PREPAID_GRACE_DAYS - 1))).toBe("grace");
		expect(derivePrepaidStanding(end, at(PREPAID_GRACE_DAYS + 1))).toBe("expired");
	});
});

describe("prepaid entitlements", () => {
	const ends = (offsetDays: number) => new Date(NOW.getTime() + days(offsetDays));
	const resolve = (
		prepaid: { plan: string; periodStart?: Date; periodEnd: Date } | null,
		subscription: SubscriptionSnapshot | null = null,
		extra: { premiumAddonQuantity?: number; freePlan?: boolean } = {},
	) =>
		resolveEntitlements({
			mode: "cloud",
			subscription,
			prepaid,
			premiumAddonQuantity: extra.premiumAddonQuantity ?? 0,
			freePlan: extra.freePlan,
			overrides: null,
			now: NOW,
		});

	it("grants the plan like an active subscription", () => {
		expect(resolve({ plan: "pro", periodEnd: ends(1) })).toMatchObject({
			planKey: "pro",
			standing: "active",
			trackingActive: true,
		});
	});

	it("keeps tracking during the grace days", () => {
		expect(resolve({ plan: "pro", periodEnd: ends(-1) })).toMatchObject({
			planKey: "pro",
			standing: "grace",
			trackingActive: true,
		});
	});

	it("meets the paywall once the grace is over, rather than a free plan nobody chose", () => {
		const over = { plan: "pro", periodEnd: ends(-(PREPAID_GRACE_DAYS + 1)) };
		expect(resolve(over)).toMatchObject({ planKey: null, standing: "none", trackingActive: false });
		// The free plan, taken under its one-per-person rule, still applies.
		expect(resolve(over, null, { freePlan: true })).toMatchObject({ planKey: "free", standing: "active" });
	});

	it("grants nothing before a scheduled period starts", () => {
		const scheduled = { plan: "pro", periodStart: ends(5), periodEnd: ends(35) };
		expect(resolve(scheduled)).toMatchObject({ planKey: null, standing: "none" });
		expect(resolve({ ...scheduled, periodStart: ends(-1) }).planKey).toBe("pro");
	});

	it("does not count a card add-on left over from an old subscription during a prepaid period", () => {
		const ADDON = 5;
		const prepaid = resolve({ plan: "business", periodEnd: ends(10) }, null, { premiumAddonQuantity: ADDON });
		const card = resolve(
			null,
			{ status: "active", plan: "business", periodEnd: ends(10) },
			{ premiumAddonQuantity: ADDON },
		);
		expect(card.premiumPool - prepaid.premiumPool).toBe(ADDON);
	});

	it("lets a live card subscription win", () => {
		const card = { status: "active", plan: "business", periodEnd: ends(1) };
		expect(resolve({ plan: "starter", periodEnd: ends(1) }, card).planKey).toBe("business");
	});

	it("takes over from a card subscription paused for non-payment", () => {
		const paused = {
			status: "past_due",
			plan: "business",
			periodEnd: ends(-(PREPAID_GRACE_DAYS * PREPAID_GRACE_DAYS)),
		};
		expect(resolve({ plan: "basic", periodEnd: ends(1) }, paused)).toMatchObject({
			planKey: "basic",
			standing: "active",
		});
	});

	it("ignores an unknown plan", () => {
		expect(resolve({ plan: "gold", periodEnd: ends(1) }).standing).toBe("none");
	});
});

describe("phone numbers", () => {
	it("keeps only the last two digits", () => {
		expect(maskPhone("+225 07 12 34 56 78")).toBe("•••• 78");
		expect(maskPhone("12")).toBeNull();
		expect(maskPhone(null)).toBeNull();
	});
});

describe("public payment sentence", () => {
	it("names only the countries really open, each under the provider customers use there", () => {
		expect(paymentMethodsSentence({}).fr).toBe("Carte bancaire via Stripe ; virement ou mobile money sur demande.");
		const sentence = paymentMethodsSentence({ CI: ["pawapay", "flutterwave"], CM: ["pawapay"], SN: ["flutterwave"] });
		expect(sentence.fr).toBe(
			"Carte bancaire via Stripe ; mobile money via pawaPay (Cameroun, Côte d’Ivoire) et Flutterwave (Sénégal), payé d’avance pour 1 à 12 mois ; virement sur demande.",
		);
		expect(sentence.en).toContain("pawaPay (Cameroon, Côte d’Ivoire) and Flutterwave (Senegal)");
	});
});

describe("payment pages", () => {
	it("are HTTPS pages of the provider's own domain, nothing else", () => {
		expect(isCheckoutUrl("https://paywith.pawapay.io/?token=a", "pawapay")).toBe(true);
		expect(isCheckoutUrl("https://sandbox.paywith.pawapay.io/?token=a", "pawapay")).toBe(true);
		expect(isCheckoutUrl("https://checkout.flutterwave.com/v3/hosted/pay/x", "flutterwave")).toBe(true);
		expect(isCheckoutUrl("https://checkout.flutterwave.com/v3/hosted/pay/x", "pawapay")).toBe(false);
		expect(isCheckoutUrl("http://paywith.pawapay.io/", "pawapay")).toBe(false);
		expect(isCheckoutUrl("https://paywith.pawapay.io.example.com/", "pawapay")).toBe(false);
		expect(isCheckoutUrl("https://user:pass@paywith.pawapay.io/", "pawapay")).toBe(false);
		expect(isCheckoutUrl("javascript:alert(1)")).toBe(false);
		expect(isCheckoutUrl("https://checkout.flutterwave.com/x")).toBe(true);
	});
});
