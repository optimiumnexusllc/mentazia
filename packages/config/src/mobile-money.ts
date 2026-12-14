/**
 * Mobile money sells prepaid periods, not subscriptions: the aggregators that
 * collect Orange Money, Wave, MTN MoMo or Moov in CFA francs cannot debit a
 * wallet again without the customer approving each payment on their phone.
 * Prices come from currency.ts, in whole francs (XOF and XAF have no decimals).
 */

import { currencyForCountry, planPrice } from "./currency";
import { type PaidPlanKey, PLAN_KEYS } from "./plans";

export type MobileMoneyProviderId = "pawapay" | "flutterwave" | "cinetpay";

/** In order of preference: where two providers collect in a country, the first one is used. */
export const MOBILE_MONEY_PROVIDERS: readonly MobileMoneyProviderId[] = ["pawapay", "flutterwave", "cinetpay"];

/**
 * Providers that can be set up and switched on. CinetPay was retired: its payments
 * made before stay readable, reconciled and refundable by hand, but it is never offered again.
 */
export const ACTIVATABLE_PROVIDERS: readonly MobileMoneyProviderId[] = ["pawapay", "flutterwave"];

export function isActivatableProvider(value: unknown): value is MobileMoneyProviderId {
	return typeof value === "string" && (ACTIVATABLE_PROVIDERS as readonly string[]).includes(value);
}

export const MOBILE_MONEY_PROVIDER_LABELS: Record<MobileMoneyProviderId, string> = {
	pawapay: "pawaPay",
	flutterwave: "Flutterwave",
	cinetpay: "CinetPay",
};

export function isMobileMoneyProviderId(value: unknown): value is MobileMoneyProviderId {
	return typeof value === "string" && (MOBILE_MONEY_PROVIDERS as readonly string[]).includes(value);
}

/** The only domains a customer is sent to for paying: each provider's own payment pages. */
export const CHECKOUT_DOMAINS: Record<MobileMoneyProviderId, string> = {
	pawapay: "pawapay.io",
	flutterwave: "flutterwave.com",
	cinetpay: "cinetpay.com",
};

/** Whether `url` is an HTTPS page of this provider's domain (or of any provider's, without one). */
export function isCheckoutUrl(url: string, provider?: MobileMoneyProviderId): boolean {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return false;
	}
	if (parsed.protocol !== "https:" || parsed.username || parsed.password) return false;
	const host = parsed.hostname.toLowerCase();
	const domains = provider ? [CHECKOUT_DOMAINS[provider]] : Object.values(CHECKOUT_DOMAINS);
	return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export type MobileMoneyCurrency = "XOF" | "XAF";

/**
 * Countries and wallets each provider documents for XOF and XAF collection. The
 * administrator narrows this per provider in the console to what the merchant
 * account actually has switched on. pawaPay has none here: its countries and
 * wallets are read from the account's active configuration.
 */
export const PROVIDER_COUNTRIES: Record<MobileMoneyProviderId, Record<string, readonly string[]>> = {
	pawapay: {},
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
	CD: { fr: "RD Congo", en: "DR Congo" },
	CF: { fr: "Centrafrique", en: "Central African Republic" },
	CG: { fr: "Congo", en: "Congo" },
	CI: { fr: "Côte d’Ivoire", en: "Côte d’Ivoire" },
	CM: { fr: "Cameroun", en: "Cameroon" },
	ET: { fr: "Éthiopie", en: "Ethiopia" },
	GA: { fr: "Gabon", en: "Gabon" },
	GH: { fr: "Ghana", en: "Ghana" },
	GN: { fr: "Guinée", en: "Guinea" },
	GQ: { fr: "Guinée équatoriale", en: "Equatorial Guinea" },
	GW: { fr: "Guinée-Bissau", en: "Guinea-Bissau" },
	KE: { fr: "Kenya", en: "Kenya" },
	LR: { fr: "Liberia", en: "Liberia" },
	ML: { fr: "Mali", en: "Mali" },
	MW: { fr: "Malawi", en: "Malawi" },
	MZ: { fr: "Mozambique", en: "Mozambique" },
	NE: { fr: "Niger", en: "Niger" },
	NG: { fr: "Nigeria", en: "Nigeria" },
	RW: { fr: "Rwanda", en: "Rwanda" },
	SL: { fr: "Sierra Leone", en: "Sierra Leone" },
	SN: { fr: "Sénégal", en: "Senegal" },
	TD: { fr: "Tchad", en: "Chad" },
	TG: { fr: "Togo", en: "Togo" },
	TZ: { fr: "Tanzanie", en: "Tanzania" },
	UG: { fr: "Ouganda", en: "Uganda" },
	ZM: { fr: "Zambie", en: "Zambia" },
};

/** pawaPay names countries in ISO 3166-1 alpha-3; Mentazia uses alpha-2. */
const ALPHA3_TO_ALPHA2: Record<string, string> = {
	BEN: "BJ",
	BFA: "BF",
	CAF: "CF",
	CIV: "CI",
	CMR: "CM",
	COD: "CD",
	COG: "CG",
	ETH: "ET",
	GAB: "GA",
	GHA: "GH",
	GIN: "GN",
	GNB: "GW",
	GNQ: "GQ",
	KEN: "KE",
	LBR: "LR",
	MLI: "ML",
	MOZ: "MZ",
	MWI: "MW",
	NER: "NE",
	NGA: "NG",
	RWA: "RW",
	SEN: "SN",
	SLE: "SL",
	TCD: "TD",
	TGO: "TG",
	TZA: "TZ",
	UGA: "UG",
	ZMB: "ZM",
};

export function alpha2FromAlpha3(code: string): string | null {
	return ALPHA3_TO_ALPHA2[code.toUpperCase()] ?? null;
}

export function alpha3FromAlpha2(code: string): string | null {
	const upper = code.toUpperCase();
	return Object.entries(ALPHA3_TO_ALPHA2).find(([, alpha2]) => alpha2 === upper)?.[0] ?? null;
}

/** Whether Mentazia has prices in this currency: only these are ever offered to customers. */
export function isMobileMoneyCurrency(value: unknown): value is MobileMoneyCurrency {
	return value === "XOF" || value === "XAF";
}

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
	return addMonthsAnchored(date, months, date.getUTCDate());
}

/**
 * Calendar months landing on `anchorDay`, or on the last day of a shorter month:
 * a period bought on the 31st ends on the 28th of February, then on the 31st of
 * March, rather than drifting to the 28th for good.
 */
export function addMonthsAnchored(date: Date, months: number, anchorDay: number): Date {
	const result = new Date(date.getTime());
	result.setUTCDate(1);
	result.setUTCMonth(result.getUTCMonth() + months);
	const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
	result.setUTCDate(Math.min(anchorDay, lastDay));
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
	/** The day of the month renewals land on; null for periods stored before it was kept. */
	anchorDay?: number | null;
}

export interface ExtendedPeriod extends PrepaidPeriod {
	anchorDay: number;
	/** What this purchase added, in time on its own plan: what a refund takes back. */
	grantedMs: number;
}

function anchorOf(period: PrepaidPeriod): number {
	return period.anchorDay ?? period.periodEnd.getUTCDate();
}

/** A stretch of time on one plan, expressed on another at the two plans' monthly prices. */
export function convertDuration(ms: number, from: PaidPlanKey, to: PaidPlanKey): number {
	if (from === to) return ms;
	const fromMonthly = planPrice(from, "xof").monthly;
	const toMonthly = planPrice(to, "xof").monthly;
	return toMonthly > 0 ? Math.floor((ms * fromMonthly) / toMonthly) : 0;
}

function freshPeriod(plan: PaidPlanKey, months: PrepaidMonths, startMs: number, anchorDay: number): ExtendedPeriod {
	const periodStart = new Date(startMs);
	const periodEnd = addMonthsAnchored(periodStart, months, anchorDay);
	return { plan, periodStart, periodEnd, anchorDay, grantedMs: periodEnd.getTime() - startMs };
}

/**
 * The period after a purchase. A renewal of the same plan adds months to the end
 * of the running period, on the same day of the month; a change of plan starts
 * now, and the days left are converted at the two plans' monthly prices so
 * nothing paid is lost and nothing is gained. During the grace days a purchase
 * starts at the end of the old period: those days were used, not given. A card
 * subscription set to end pushes the start back to its end, never overlapping.
 */
export function extendPrepaid(input: {
	current: PrepaidPeriod | null;
	plan: PaidPlanKey;
	months: PrepaidMonths;
	now: Date;
	notBefore?: Date | null;
}): ExtendedPeriod {
	const { current, plan, months } = input;
	const now = input.now.getTime();
	const endMs = current?.periodEnd.getTime() ?? null;
	const inGrace =
		current !== null &&
		endMs !== null &&
		endMs <= now &&
		derivePrepaidStanding(current.periodEnd, input.now) === "grace";
	const base = Math.max(inGrace && endMs !== null ? endMs : now, input.notBefore?.getTime() ?? 0);
	if (!current || endMs === null || endMs <= base) {
		const continues = current?.plan === plan && endMs === base;
		return freshPeriod(plan, months, base, continues && current ? anchorOf(current) : new Date(base).getUTCDate());
	}
	if (current.plan === plan) {
		const anchorDay = anchorOf(current);
		const periodEnd = addMonthsAnchored(current.periodEnd, months, anchorDay);
		return { plan, periodStart: current.periodStart, periodEnd, anchorDay, grantedMs: periodEnd.getTime() - endMs };
	}
	const startMs = base + convertDuration(endMs - base, current.plan, plan);
	const converted = freshPeriod(plan, months, startMs, new Date(startMs).getUTCDate());
	return { ...converted, periodStart: new Date(base) };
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

const NO_MOBILE_MONEY = {
	fr: "Carte bancaire via Stripe ; virement ou mobile money sur demande.",
	en: "Card through Stripe; bank transfer or mobile money on request.",
};

/**
 * The public sentence on how to pay, from the countries really open (live
 * providers only): each country under the one provider customers use there.
 * With none open it is the "on request" wording the site uses today.
 */
export function paymentMethodsSentence(covered: Record<string, readonly MobileMoneyProviderId[]>): {
	fr: string;
	en: string;
} {
	const byProvider = MOBILE_MONEY_PROVIDERS.map((provider) => ({
		provider,
		countries: Object.entries(covered)
			.filter(([, providers]) => providers[0] === provider)
			.map(([code]) => COUNTRY_NAMES[code] ?? { fr: code, en: code }),
	})).filter((entry) => entry.countries.length > 0);
	if (byProvider.length === 0) return NO_MOBILE_MONEY;
	const list = (locale: "fr" | "en") =>
		byProvider
			.map(({ provider, countries }) => {
				const names = countries.map((name) => name[locale]).sort((a, b) => a.localeCompare(b, locale));
				return `${MOBILE_MONEY_PROVIDER_LABELS[provider]} (${names.join(", ")})`;
			})
			.join(locale === "fr" ? " et " : " and ");
	return {
		fr: `Carte bancaire via Stripe ; mobile money via ${list("fr")}, payé d’avance pour 1 à 12 mois ; virement sur demande.`,
		en: `Card through Stripe; mobile money through ${list("en")}, prepaid for 1 to 12 months; bank transfer on request.`,
	};
}
