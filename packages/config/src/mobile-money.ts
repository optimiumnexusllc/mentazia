/**
 * Mobile money sells prepaid periods, not subscriptions: the aggregators that
 * collect Orange Money, Wave, MTN MoMo or Moov in CFA francs cannot debit a
 * wallet again without the customer approving each payment on their phone.
 * Prices come from currency.ts, in whole francs (XOF and XAF have no decimals).
 */

import { currencyForCountry, planPrice } from "./currency";
import { type PaidPlanKey, PLAN_KEYS } from "./plans";

export type MobileMoneyProviderId = "flutterwave" | "cinetpay";

export const MOBILE_MONEY_PROVIDERS: readonly MobileMoneyProviderId[] = ["cinetpay", "flutterwave"];

export const MOBILE_MONEY_PROVIDER_LABELS: Record<MobileMoneyProviderId, string> = {
	flutterwave: "Flutterwave",
	cinetpay: "CinetPay",
};

export function isMobileMoneyProviderId(value: unknown): value is MobileMoneyProviderId {
	return typeof value === "string" && (MOBILE_MONEY_PROVIDERS as readonly string[]).includes(value);
}

export type MobileMoneyCurrency = "XOF" | "XAF";

/**
 * Countries and wallets each provider documents for XOF and XAF collection. The
 * administrator narrows this per provider in the console to what the merchant
 * account actually has switched on.
 */
export const PROVIDER_COUNTRIES: Record<MobileMoneyProviderId, Record<string, readonly string[]>> = {
	// https://developer.flutterwave.com/docs/francophone
	flutterwave: {
		CI: ["Orange Money", "MTN MoMo", "Moov Money", "Wave"],
		SN: ["Orange Money", "Wave"],
		BF: ["Orange Money", "MobiCash"],
		CM: ["MTN MoMo", "Orange Money"],
	},
	// CinetPay shows the wallets of the country chosen on its page; the list per country is confirmed in its dashboard.
	cinetpay: {
		CI: ["Orange Money", "MTN MoMo", "Moov Money", "Wave"],
		SN: ["Orange Money", "Wave", "Free Money"],
		BF: ["Orange Money", "Moov Money"],
		BJ: ["MTN MoMo", "Moov Money"],
		TG: ["T-Money", "Moov Money"],
		ML: ["Orange Money", "Moov Money"],
		NE: ["Airtel Money", "Moov Money"],
		CM: ["MTN MoMo", "Orange Money"],
	},
};

export const COUNTRY_NAMES: Record<string, { fr: string; en: string }> = {
	BF: { fr: "Burkina Faso", en: "Burkina Faso" },
	BJ: { fr: "Bénin", en: "Benin" },
	CI: { fr: "Côte d’Ivoire", en: "Côte d’Ivoire" },
	CM: { fr: "Cameroun", en: "Cameroon" },
	ML: { fr: "Mali", en: "Mali" },
	NE: { fr: "Niger", en: "Niger" },
	SN: { fr: "Sénégal", en: "Senegal" },
	TG: { fr: "Togo", en: "Togo" },
};

export function mobileMoneyCurrency(country: string): MobileMoneyCurrency | null {
	const currency = currencyForCountry(country);
	if (currency === "xof") return "XOF";
	if (currency === "xaf") return "XAF";
	return null;
}

const ONE_MONTH = 1;
const QUARTER = 3;
const HALF_YEAR = 6;
const FULL_YEAR = 12;

export const PREPAID_MONTHS = [ONE_MONTH, QUARTER, HALF_YEAR, FULL_YEAR] as const;
export type PrepaidMonths = (typeof PREPAID_MONTHS)[number];

export function isPrepaidMonths(value: unknown): value is PrepaidMonths {
	return typeof value === "number" && (PREPAID_MONTHS as readonly number[]).includes(value);
}

/** After the paid period ends, tracking goes on this long before the organization falls back to the free plan. */
export const PREPAID_GRACE_DAYS = 3;

/** Reminders before the end of a paid period, in days. */
const WEEK_BEFORE = 7;
const DAY_BEFORE = 1;
export const PREPAID_REMINDER_DAYS = [WEEK_BEFORE, DAY_BEFORE] as const;

/**
 * Twelve months cost the annual price (ten months), as with a card; shorter
 * periods are the monthly price times the months.
 */
export function prepaidAmount(plan: PaidPlanKey, months: PrepaidMonths, currency: MobileMoneyCurrency): number {
	const price = planPrice(plan, currency === "XOF" ? "xof" : "xaf");
	return months === FULL_YEAR ? price.annual : price.monthly * months;
}

export interface PrepaidOffer {
	plan: PaidPlanKey;
	months: PrepaidMonths;
	amount: number;
	currency: MobileMoneyCurrency;
}

export function prepaidOffers(currency: MobileMoneyCurrency): PrepaidOffer[] {
	return PLAN_KEYS.flatMap((plan) =>
		PREPAID_MONTHS.map((months) => ({ plan, months, amount: prepaidAmount(plan, months, currency), currency })),
	);
}

/** Calendar months in UTC; the 31st plus one month lands on the last day of a shorter month. */
export function addMonths(date: Date, months: number): Date {
	const result = new Date(date.getTime());
	const day = result.getUTCDate();
	result.setUTCDate(1);
	result.setUTCMonth(result.getUTCMonth() + months);
	const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
	result.setUTCDate(Math.min(day, lastDay));
	return result;
}

const HOURS_PER_DAY = 24;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_MINUTE = 60;
const MS_PER_SECOND = 1000;
const DAY_MS = HOURS_PER_DAY * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MS_PER_SECOND;

export type PrepaidStanding = "active" | "grace" | "expired";

export function prepaidGraceEndsAt(periodEnd: Date): Date {
	return new Date(periodEnd.getTime() + PREPAID_GRACE_DAYS * DAY_MS);
}

export function derivePrepaidStanding(periodEnd: Date, now: Date): PrepaidStanding {
	if (now.getTime() <= periodEnd.getTime()) return "active";
	return now.getTime() <= prepaidGraceEndsAt(periodEnd).getTime() ? "grace" : "expired";
}

export interface PrepaidPeriod {
	plan: PaidPlanKey;
	periodStart: Date;
	periodEnd: Date;
}

/**
 * The period after a purchase. A renewal of the same plan adds months to the
 * end of the running period; a change of plan starts now, and the days left are
 * converted at the two plans' monthly prices so nothing paid is lost. A card
 * subscription set to end pushes the start back to its end, never overlapping.
 */
export function extendPrepaid(input: {
	current: PrepaidPeriod | null;
	plan: PaidPlanKey;
	months: PrepaidMonths;
	now: Date;
	notBefore?: Date | null;
}): PrepaidPeriod {
	const base = new Date(Math.max(input.now.getTime(), input.notBefore?.getTime() ?? 0));
	const current = input.current;
	if (!current || current.periodEnd.getTime() <= base.getTime()) {
		return { plan: input.plan, periodStart: base, periodEnd: addMonths(base, input.months) };
	}
	if (current.plan === input.plan) {
		return {
			plan: input.plan,
			periodStart: current.periodStart,
			periodEnd: addMonths(current.periodEnd, input.months),
		};
	}
	const remainingMs = current.periodEnd.getTime() - base.getTime();
	const oldMonthly = planPrice(current.plan, "xof").monthly;
	const newMonthly = planPrice(input.plan, "xof").monthly;
	const creditMs = Math.floor((remainingMs * oldMonthly) / newMonthly);
	return {
		plan: input.plan,
		periodStart: base,
		periodEnd: addMonths(new Date(base.getTime() + creditMs), input.months),
	};
}

/** "•••• 45": enough for a customer to recognise their number on a receipt, not enough to call it. */
const MIN_PHONE_DIGITS = 4;
const SHOWN_DIGITS = 2;

export function maskPhone(phone: string | null | undefined): string | null {
	// Every non-digit: "+225 07-12" keeps "2250712"; digits alone are left as they are.
	const digits = (phone ?? "").replace(/\D/g, "");
	if (digits.length < MIN_PHONE_DIGITS) return null;
	return `•••• ${digits.slice(-SHOWN_DIGITS)}`;
}
