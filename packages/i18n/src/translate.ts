import { EN } from "./en";
import { getLocale, type Locale } from "./locale";

const exact = new Map<string, string>(Object.entries(EN));

interface Pattern {
	regex: RegExp;
	template: string;
}

// Keys with {0}, {1}… match text whose numbers vary, like "il y a {0} min".
const patterns: Pattern[] = Object.entries(EN)
	.filter(([key]) => /\{\d\}/.test(key))
	.map(([key, template]) => ({
		regex: new RegExp(
			`^${key
				.split(/\{\d\}/)
				.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
				.join("(-?\\d[\\d\\s.,  ]*)")}$`,
		),
		template,
	}));

function lookup(text: string): string | undefined {
	const hit = exact.get(text);
	if (hit !== undefined) return hit;
	if (!/\d/.test(text)) return undefined;
	for (const { regex, template } of patterns) {
		const match = regex.exec(text);
		if (match) return template.replace(/\{(\d)\}/g, (_, index: string) => (match[Number(index) + 1] ?? "").trim());
	}
	return undefined;
}

/** Source strings are French; other locales look them up and fall back to the French text. */
export function translateTo(locale: Locale, text: string): string {
	if (locale === "fr" || !text) return text;
	const trimmed = text.trim();
	if (!trimmed) return text;
	const hit = lookup(trimmed);
	if (hit === undefined) return text;
	if (trimmed === text) return hit;
	const lead = text.slice(0, text.indexOf(trimmed));
	return lead + hit + text.slice(lead.length + trimmed.length);
}

/** Translates a French source string into the current locale. */
export function t(text: string): string {
	return translateTo(getLocale(), text);
}

/** Picks between two inline versions, for new strings that never needed a dictionary entry. */
export function tl(fr: string, en: string): string {
	return getLocale() === "en" ? en : fr;
}
