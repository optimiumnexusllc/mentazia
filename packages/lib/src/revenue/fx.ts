/**
 * Currency conversion with dated rates and a named source. An amount is only converted when a rate is known for
 * its day: the legal fixed parities of the CFA francs and the other euro-pegged currencies, a reference rate
 * (the ECB's daily rates, when the operator turns that source on) or a rate the brand entered. Otherwise it stays
 * in its own currency and is never added to another one.
 */

const CFA_PER_EUR = 655.957;
const KMF_PER_EUR = 491.96775;
const CVE_PER_EUR = 110.265;

export const FIXED_PARITIES: Record<string, { perEur: number; source: string }> = {
	XOF: { perEur: CFA_PER_EUR, source: "fixed:BCEAO" },
	XAF: { perEur: CFA_PER_EUR, source: "fixed:BEAC" },
	KMF: { perEur: KMF_PER_EUR, source: "fixed:BCC" },
	CVE: { perEur: CVE_PER_EUR, source: "fixed:BCV" },
};

export const ECB_SOURCE = "ecb";
export const MANUAL_SOURCE = "manual";
/** The ECB publishes on working days only; a rate older than this is not used. */
export const REFERENCE_MAX_AGE_DAYS = 7;
/** A rate the brand typed stays valid this long, so a forgotten one does not convert next year's orders. */
export const MANUAL_MAX_AGE_DAYS = 92;

const DAY_MS = 86_400_000;
const ECB_TIMEOUT_MS = 20_000;
const CODE_LENGTH = 3;
const UPPER_A = 65;
const UPPER_Z = 90;

/** Three capital letters, as ISO 4217 writes them. */
export function isCurrencyCode(value: string): boolean {
	return (
		value.length === CODE_LENGTH && [...value].every((ch) => ch.charCodeAt(0) >= UPPER_A && ch.charCodeAt(0) <= UPPER_Z)
	);
}

export interface ReferenceRate {
	day: string;
	currency: string;
	perEur: number;
	source: string;
}

export interface ManualRate {
	day: string;
	base: string;
	quote: string;
	rate: number;
}

export interface RateUse {
	pair: string;
	rate: number;
	day: string | null;
	source: string;
}

const ageInDays = (from: string, to: string) =>
	(Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;

function latestOnOrBefore<T extends { day: string }>(
	rows: readonly T[] | undefined,
	day: string,
	maxAge: number,
): T | null {
	return (rows ?? [])
		.filter((row) => row.day <= day && ageInDays(row.day, day) <= maxAge)
		.reduce<T | null>((best, row) => (!best || row.day > best.day ? row : best), null);
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
	return rows.reduce((map, row) => map.set(key(row), [...(map.get(key(row)) ?? []), row]), new Map<string, T[]>());
}

export class RateBook {
	private readonly reference: Map<string, ReferenceRate[]>;
	private readonly manual: Map<string, ManualRate[]>;

	constructor(reference: readonly ReferenceRate[] = [], manual: readonly ManualRate[] = []) {
		this.reference = groupBy(
			reference.filter((rate) => rate.perEur > 0),
			(rate) => rate.currency,
		);
		this.manual = groupBy(
			manual.filter((rate) => rate.rate > 0),
			(rate) => `${rate.base}>${rate.quote}`,
		);
	}

	private manualPair(from: string, to: string, day: string): RateUse | null {
		const direct = latestOnOrBefore(this.manual.get(`${from}>${to}`), day, MANUAL_MAX_AGE_DAYS);
		const inverse = latestOnOrBefore(this.manual.get(`${to}>${from}`), day, MANUAL_MAX_AGE_DAYS);
		const useDirect = direct !== null && (inverse === null || direct.day >= inverse.day);
		if (useDirect) return { pair: `${from}>${to}`, rate: direct.rate, day: direct.day, source: MANUAL_SOURCE };
		if (!inverse) return null;
		return { pair: `${from}>${to}`, rate: 1 / inverse.rate, day: inverse.day, source: MANUAL_SOURCE };
	}

	/** Units of `currency` for one euro on `day`, and where that figure comes from. */
	perEur(currency: string, day: string): RateUse | null {
		if (currency === "EUR") return { pair: "EUR>EUR", rate: 1, day: null, source: "identity" };
		const fixed = FIXED_PARITIES[currency];
		if (fixed) return { pair: `EUR>${currency}`, rate: fixed.perEur, day: null, source: fixed.source };
		const manual = this.manualPair("EUR", currency, day);
		const reference = latestOnOrBefore(this.reference.get(currency), day, REFERENCE_MAX_AGE_DAYS);
		if (manual && (!reference || (manual.day ?? "") >= reference.day)) return manual;
		return reference
			? { pair: `EUR>${currency}`, rate: reference.perEur, day: reference.day, source: reference.source }
			: null;
	}

	/** `amount` of `from` in `to` on `day`, with the rates used; null when no rate is known. */
	convert(amount: number, from: string, to: string, day: string): { amount: number; rates: RateUse[] } | null {
		if (from === to) return { amount, rates: [] };
		const manual = this.manualPair(from, to, day);
		if (manual) return { amount: amount * manual.rate, rates: [manual] };
		const fromRate = this.perEur(from, day);
		const toRate = this.perEur(to, day);
		if (!fromRate || !toRate) return null;
		const rates = [fromRate, toRate].filter((rate) => rate.source !== "identity");
		return { amount: (amount / fromRate.rate) * toRate.rate, rates };
	}
}

const EQUALS = "=";

function attribute(tag: string, name: string): string | null {
	const start = tag.indexOf(`${name}${EQUALS}`);
	if (start < 0 || start + name.length + EQUALS.length >= tag.length) return null;
	const quote = tag[start + name.length + EQUALS.length];
	const valueStart = start + name.length + EQUALS.length + quote.length;
	const end = tag.indexOf(quote, valueStart);
	return end > valueStart ? tag.slice(valueStart, end) : null;
}

function dayRates(chunk: string): ReferenceRate[] {
	const [head, ...cubes] = chunk.split("<Cube ");
	const day = attribute(`time=${head}`, "time");
	if (!day) return [];
	return cubes.flatMap((cube) => {
		const currency = attribute(cube, "currency") ?? "";
		const perEur = Number(attribute(cube, "rate"));
		return isCurrencyCode(currency) && perEur > 0 ? [{ day, currency, perEur, source: ECB_SOURCE }] : [];
	});
}

/** The ECB's euro foreign exchange reference rates (eurofxref-daily.xml or eurofxref-hist-90d.xml). */
export function parseEcbXml(xml: string): ReferenceRate[] {
	return xml.split("<Cube time=").slice(1).flatMap(dayRates);
}

export const ECB_RATES_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml";

export async function fetchEcbRates(fetcher: typeof fetch = fetch): Promise<ReferenceRate[]> {
	const response = await fetcher(ECB_RATES_URL, { signal: AbortSignal.timeout(ECB_TIMEOUT_MS) });
	if (!response.ok) throw new Error(`ECB HTTP ${response.status}`);
	return parseEcbXml(await response.text());
}

/** A human description of a rate's origin, for the page and the report. */
export function rateSourceLabel(source: string, locale: "fr" | "en"): string {
	const fr = locale === "fr";
	if (source.startsWith("fixed:")) {
		const bank = source.slice("fixed:".length);
		return fr ? `Parité fixe avec l’euro (${bank})` : `Fixed parity with the euro (${bank})`;
	}
	if (source === ECB_SOURCE) return fr ? "Taux de référence BCE" : "ECB reference rate";
	if (source === MANUAL_SOURCE) return fr ? "Taux saisi par la marque" : "Rate entered by the brand";
	return source;
}
