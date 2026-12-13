import type { CaseStudyMetric, Localized } from "./build";

export type Locale = "fr" | "en";

export const pick = (text: Localized, locale: Locale) => text[locale];

function number(locale: Locale, value: number, digits: number): string {
	return new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-US", {
		maximumFractionDigits: digits,
		minimumFractionDigits: 0,
	}).format(value);
}

export function formatValue(metric: Pick<CaseStudyMetric, "unit">, value: number, locale: Locale): string {
	switch (metric.unit) {
		case "percent":
			return locale === "fr" ? `${number(locale, value * 100, 1)} %` : `${number(locale, value * 100, 1)}%`;
		case "position":
			return number(locale, value, 1);
		case "per100":
			return number(locale, value, 1);
		default:
			return number(locale, value, 0);
	}
}

/** The change, in points for a rate, in relative terms for a count; rank improves downward. */
export function formatChange(metric: CaseStudyMetric, locale: Locale): string {
	const sign = (value: number) => (value > 0 ? "+" : value < 0 ? "−" : "");
	if (metric.unit === "percent") {
		const delta = (metric.after - metric.before) * 100;
		return `${sign(delta)}${number(locale, Math.abs(delta), 1)} ${locale === "fr" ? "pts" : "pts"}`;
	}
	if (metric.unit === "count") {
		if (metric.before === 0) return locale === "fr" ? "nouveau" : "new";
		const relative = ((metric.after - metric.before) / metric.before) * 100;
		return `${sign(relative)}${number(locale, Math.abs(relative), 0)} %`.replace(" %", locale === "fr" ? " %" : "%");
	}
	const delta = metric.after - metric.before;
	return `${sign(delta)}${number(locale, Math.abs(delta), 1)}`;
}

export function formatInterval(metric: CaseStudyMetric, period: "before" | "after", locale: Locale): string | null {
	const interval = metric.interval?.[period];
	if (!interval) return null;
	return `${formatValue(metric, interval.low, locale)} – ${formatValue(metric, interval.high, locale)}`;
}

export function formatDay(iso: string, locale: Locale): string {
	return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", { dateStyle: "long", timeZone: "UTC" }).format(
		new Date(`${iso}T00:00:00Z`),
	);
}

export const UNIT_NOTE: Record<CaseStudyMetric["unit"], Localized> = {
	percent: { fr: "", en: "" },
	count: { fr: "sur la période", en: "over the period" },
	position: { fr: "plus bas = mieux", en: "lower is better" },
	per100: { fr: "pour 100 réponses", en: "per 100 answers" },
};
