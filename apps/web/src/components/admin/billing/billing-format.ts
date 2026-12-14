import { getLocale, tl } from "@workspace/i18n";

const ZERO_DECIMAL = new Set(["xof", "xaf"]);
const CENTS = 100;
const CENT_DIGITS = 2;

/** A Stripe minor-unit amount as money, with its cents shown, since a one-cent gap is a real difference. */
export function minorMoney(amount: number, currency: string): string {
	const whole = ZERO_DECIMAL.has(currency);
	return new Intl.NumberFormat(getLocale() === "en" ? "en-US" : "fr-FR", {
		style: "currency",
		currency: currency.toUpperCase(),
		minimumFractionDigits: whole ? 0 : CENT_DIGITS,
		maximumFractionDigits: whole ? 0 : CENT_DIGITS,
	}).format(whole ? amount : amount / CENTS);
}

export function dateTime(value: string | Date): string {
	return new Date(value).toLocaleString(getLocale() === "en" ? "en-GB" : "fr-FR", {
		dateStyle: "short",
		timeStyle: "short",
	});
}

export function localized(text: { fr: string; en: string }): string {
	return getLocale() === "en" ? text.en : text.fr;
}

export function modeLabel(mode: "test" | "live"): string {
	return mode === "live" ? tl("Mode live", "Live Mode") : tl("Mode test", "Test Mode");
}
