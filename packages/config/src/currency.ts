/**
 * The currencies Mentazia sells in, and the price of each plan in each one.
 * Prices are fixed price points per currency, not live conversions: a customer
 * sees round numbers and pays exactly what was shown, whatever the exchange rate.
 *
 * The CFA franc prices are set for local purchasing power, not converted from
 * euros. Change them here; `bootstrap-stripe.ts` pushes them to Stripe.
 */

import {
	type BillingInterval,
	PLANS,
	type PlanKey,
	PREMIUM_ADDON_ANNUAL_USD,
	PREMIUM_ADDON_MONTHLY_USD,
} from "./plans";

export type Currency = "usd" | "eur" | "xof" | "xaf";

export const CURRENCIES: readonly Currency[] = ["usd", "eur", "xof", "xaf"];

export const CURRENCY_LABELS: Record<Currency, string> = {
	usd: "USD ($)",
	eur: "EUR (€)",
	xof: "FCFA (BCEAO)",
	xaf: "FCFA (BEAC)",
};

/** Zero-decimal currencies are sent to Stripe in whole units. */
export const ZERO_DECIMAL: ReadonlySet<Currency> = new Set(["xof", "xaf"]);

export function isCurrency(value: unknown): value is Currency {
	return typeof value === "string" && (CURRENCIES as readonly string[]).includes(value);
}

export interface PricePoint {
	monthly: number;
	annual: number;
}

/** CFA franc monthly prices; annual is ten months, as in every currency. */
const CFA_MONTHLY: Record<PlanKey, number> = {
	free: 0,
	starter: 15_000,
	basic: 49_000,
	pro: 149_000,
	business: 325_000,
	agency: 499_000,
};

export function planPrice(plan: PlanKey, currency: Currency): PricePoint {
	const definition = PLANS[plan];
	switch (currency) {
		case "usd":
			return { monthly: definition.monthlyPriceUsd, annual: definition.annualPriceUsd };
		// Same figures as dollars: the usual practice for software sold in both.
		case "eur":
			return { monthly: definition.monthlyPriceUsd, annual: definition.annualPriceUsd };
		case "xof":
		case "xaf":
			return { monthly: CFA_MONTHLY[plan], annual: CFA_MONTHLY[plan] * 10 };
	}
}

export function premiumAddonPrice(currency: Currency): PricePoint {
	if (currency === "xof" || currency === "xaf") return { monthly: 3_000, annual: 30_000 };
	return { monthly: PREMIUM_ADDON_MONTHLY_USD, annual: PREMIUM_ADDON_ANNUAL_USD };
}

export function priceFor(point: PricePoint, interval: BillingInterval): number {
	return interval === "annual" ? point.annual : point.monthly;
}

/** The amount in the unit Stripe expects (cents, or whole francs for zero-decimal currencies). */
export function stripeUnitAmount(amount: number, currency: Currency): number {
	return ZERO_DECIMAL.has(currency) ? Math.round(amount) : Math.round(amount * 100);
}

// West African (UEMOA) and Central African (CEMAC) CFA franc zones.
const XOF_COUNTRIES = new Set(["BJ", "BF", "CI", "GW", "ML", "NE", "SN", "TG"]);
const XAF_COUNTRIES = new Set(["CM", "CF", "TD", "CG", "GQ", "GA"]);
/** Euro area, its outermost regions and euro users, plus French-speaking North Africa, where euro cards are common. */
const EUR_COUNTRIES = new Set([
	"AT",
	"BE",
	"CY",
	"DE",
	"EE",
	"ES",
	"FI",
	"FR",
	"GR",
	"HR",
	"IE",
	"IT",
	"LT",
	"LU",
	"LV",
	"MT",
	"NL",
	"PT",
	"SI",
	"SK",
	"MC",
	"AD",
	"SM",
	"VA",
	"ME",
	"XK",
	"RE",
	"GP",
	"MQ",
	"GF",
	"YT",
	"PM",
	"BL",
	"MF",
	"MA",
	"TN",
	"DZ",
]);

export function currencyForCountry(country: string | null | undefined): Currency | null {
	if (!country) return null;
	const code = country.trim().toUpperCase();
	if (XOF_COUNTRIES.has(code)) return "xof";
	if (XAF_COUNTRIES.has(code)) return "xaf";
	if (EUR_COUNTRIES.has(code)) return "eur";
	if (/^[A-Z]{2}$/.test(code)) return "usd";
	return null;
}

/** The first region named in Accept-Language: "fr-CI,fr;q=0.9" → "CI". */
export function countryFromAcceptLanguage(header: string | null | undefined): string | null {
	if (!header) return null;
	for (const part of header.split(",")) {
		const match = /^\s*[a-z]{2,3}-([a-z]{2})\b/i.exec(part);
		if (match) return match[1].toUpperCase();
	}
	return null;
}

const TIMEZONE_COUNTRIES: Record<string, string> = {
	"Africa/Abidjan": "CI",
	"Africa/Dakar": "SN",
	"Africa/Bamako": "ML",
	"Africa/Ouagadougou": "BF",
	"Africa/Niamey": "NE",
	"Africa/Lome": "TG",
	"Africa/Porto-Novo": "BJ",
	"Africa/Bissau": "GW",
	"Africa/Douala": "CM",
	"Africa/Libreville": "GA",
	"Africa/Brazzaville": "CG",
	"Africa/Ndjamena": "TD",
	"Africa/Bangui": "CF",
	"Africa/Malabo": "GQ",
	"Africa/Casablanca": "MA",
	"Africa/Tunis": "TN",
	"Africa/Algiers": "DZ",
	"America/New_York": "US",
	"America/Montreal": "CA",
	"America/Toronto": "CA",
};

/** A best guess from the browser's time zone, used when nothing better is known. */
export function currencyForTimezone(timezone: string | null | undefined): Currency | null {
	if (!timezone) return null;
	const country = TIMEZONE_COUNTRIES[timezone];
	if (country) return currencyForCountry(country);
	if (timezone.startsWith("Europe/") && timezone !== "Europe/London") return "eur";
	return null;
}

export interface CurrencyHints {
	cookie: string;
	currencies: readonly Currency[];
	/** Time zones with a known answer; null where the zone says nothing (London). */
	zones: Record<string, Currency | null>;
	/** Zones by prefix, when not listed above. */
	zonePrefixes: Record<string, Currency>;
	/** Countries with their own currency; every other two-letter country pays in `otherCountry`. */
	countries: Record<string, Currency>;
	otherCountry: Currency;
}

/** The rules above as data, for a page that picks the currency in the browser without the app's code. */
export function currencyHints(): CurrencyHints {
	const countries = [...XOF_COUNTRIES, ...XAF_COUNTRIES, ...EUR_COUNTRIES].map(
		(code) => [code, currencyForCountry(code) ?? "usd"] as const,
	);
	return {
		cookie: CURRENCY_COOKIE,
		currencies: CURRENCIES,
		zones: {
			...Object.fromEntries(Object.keys(TIMEZONE_COUNTRIES).map((zone) => [zone, currencyForTimezone(zone)])),
			"Europe/London": null,
		},
		zonePrefixes: { "Europe/": "eur" },
		countries: Object.fromEntries(countries),
		otherCountry: "usd",
	};
}

export interface CurrencySignals {
	/** The visitor's own choice, from the currency cookie. */
	chosen?: string | null;
	/** A country from the edge (Cloudflare's CF-IPCountry), when there is one. */
	ipCountry?: string | null;
	acceptLanguage?: string | null;
	locale?: "fr" | "en";
}

/** Choice first, then location, then language. French speakers default to euros, everyone else to dollars. */
export function resolveCurrency(signals: CurrencySignals): Currency {
	if (isCurrency(signals.chosen)) return signals.chosen;
	return (
		currencyForCountry(signals.ipCountry === "XX" ? null : signals.ipCountry) ??
		currencyForCountry(countryFromAcceptLanguage(signals.acceptLanguage)) ??
		(signals.locale === "fr" ? "eur" : "usd")
	);
}

export const CURRENCY_COOKIE = "mentazia_currency";

export function formatMoney(amount: number, currency: Currency, locale: "fr" | "en"): string {
	const formatted = new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-US", {
		style: "currency",
		currency: currency.toUpperCase(),
		maximumFractionDigits: 0,
	}).format(amount);
	// Intl writes "F CFA" for XOF and "FCFA" for XAF; one spelling reads better side by side.
	return formatted.replace("F CFA", "FCFA").replace("F CFA", "FCFA").replace("F CFA", "FCFA");
}

export interface LocalCostLine {
	kind: "plan" | "addon";
	quantity: number;
	amount: number;
}

/** The subscription's cost in `currency`, line by line, the way `summarizeSubscriptionCost` gives it in dollars. */
export function subscriptionCostIn(
	input: { plan: PlanKey; interval: BillingInterval; addonQuantity: number },
	currency: Currency,
): { lines: LocalCostLine[]; total: number } {
	const quantity = Math.max(0, Math.floor(input.addonQuantity));
	const lines: LocalCostLine[] = [
		{ kind: "plan", quantity: 1, amount: priceFor(planPrice(input.plan, currency), input.interval) },
	];
	if (quantity > 0) {
		lines.push({ kind: "addon", quantity, amount: quantity * priceFor(premiumAddonPrice(currency), input.interval) });
	}
	return { lines, total: lines.reduce((sum, line) => sum + line.amount, 0) };
}
