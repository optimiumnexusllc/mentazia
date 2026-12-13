/**
 * Prices as AI answers and shopping cards write them: "$348.00", "129,99 €",
 * "15 000 FCFA", "US$ 1,299", "1.299,00 EUR".
 */

export interface ParsedPrice {
	amount: number;
	/** An ISO code when the symbol says it unambiguously, else the label as written ("FCFA"). */
	currency: string | null;
	text: string;
}

const CURRENCIES: Record<string, string> = {
	$: "USD",
	us$: "USD",
	usd: "USD",
	dollar: "USD",
	dollars: "USD",
	"€": "EUR",
	eur: "EUR",
	euro: "EUR",
	euros: "EUR",
	"£": "GBP",
	gbp: "GBP",
	"ca$": "CAD",
	cad: "CAD",
	chf: "CHF",
	"₦": "NGN",
	ngn: "NGN",
	"₵": "GHS",
	ghs: "GHS",
	kes: "KES",
	zar: "ZAR",
	xof: "XOF",
	xaf: "XAF",
	// Written the same in West and Central Africa (XOF and XAF), so kept as written.
	fcfa: "FCFA",
	"f cfa": "FCFA",
	cfa: "FCFA",
	mad: "MAD",
	dh: "MAD",
	dzd: "DZD",
	da: "DZD",
	tnd: "TND",
	dt: "TND",
};

/** A currency's ISO code from its symbol or code ("€", "eur", "$"), or the label as given. */
export function currencyCode(symbol: unknown): string | null {
	if (typeof symbol !== "string" || !symbol.trim()) return null;
	const key = symbol.trim().toLowerCase().replace(/\s+/g, " ");
	return CURRENCIES[key] ?? (/^[a-z]{3}$/.test(key) ? key.toUpperCase() : symbol.trim());
}

const SPACE = "[ \\u00a0\\u202f]";
const NUMBER = `\\d{1,3}(?:(?:${SPACE}|[.,'’])\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?`;
const BEFORE = "US\\$|CA\\$|\\$|€|£|₦|₵|USD|EUR|GBP|CAD|CHF|XOF|XAF|FCFA";
const AFTER = "€|\\$|£|F\\s?CFA|CFA|XOF|XAF|EUR|USD|GBP|CAD|CHF|MAD|DH|DZD|DA|TND|DT|NGN|GHS|KES|ZAR|euros?|dollars?";

/** "$ 12.50", "12,50 €", "15 000 FCFA": a currency next to an amount. Not "2026" or "12 items". */
export const PRICE_PATTERN = new RegExp(
	`(?<![\\p{L}\\d])(?:(${BEFORE})${SPACE}?(${NUMBER})|(${NUMBER})${SPACE}?(${AFTER}))(?![\\p{L}\\d])`,
	"iu",
);

const THOUSANDS_GROUP = 3;

/** "1 299,99" → 1299.99; "1,299" → 1299; "12.5" → 12.5. A lone separator before three digits groups thousands. */
export function parseAmount(raw: string): number | null {
	const compact = raw.replace(/[   '’]/g, "");
	const lastComma = compact.lastIndexOf(",");
	const lastDot = compact.lastIndexOf(".");
	const decimalAt = Math.max(lastComma, lastDot);
	let normalized = compact;
	if (decimalAt >= 0) {
		const decimals = compact.length - decimalAt - 1;
		const bothUsed = lastComma >= 0 && lastDot >= 0;
		const isDecimal = bothUsed || decimals !== THOUSANDS_GROUP;
		const integer = compact.slice(0, decimalAt).replace(/[.,]/g, "");
		normalized = isDecimal ? `${integer}.${compact.slice(decimalAt + 1)}` : compact.replace(/[.,]/g, "");
	}
	const value = Number(normalized);
	return Number.isFinite(value) && value > 0 ? value : null;
}

/** The first price in a piece of text, or null. */
export function parsePrice(text: unknown): ParsedPrice | null {
	if (typeof text !== "string") return null;
	const match = text.match(PRICE_PATTERN);
	if (!match) return null;
	const amount = parseAmount(match[2] ?? match[3] ?? "");
	if (amount === null) return null;
	return { amount, currency: currencyCode(match[1] ?? match[4]), text: match[0].trim() };
}
