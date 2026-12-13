/** Number, money, size and label formats shared by the AI traffic tabs. */

import { getLocale, tl } from "@workspace/i18n";
import type { CrawlerKind, ValueRow } from "@workspace/lib/ai-bots";

const lang = () => (getLocale() === "en" ? "en-GB" : "fr-FR");
const PERCENT = 100;

export function formatNumber(value: number): string {
	return value.toLocaleString(lang(), { maximumFractionDigits: 1 });
}

export function formatValues(values: ValueRow[]): string {
	if (values.length === 0) return "—";
	return values
		.map((v) => v.amount.toLocaleString(lang(), { style: "currency", currency: v.currency, maximumFractionDigits: 0 }))
		.join(" + ");
}

const KILOBYTE = 1_024;

export function formatBytes(bytes: number | null): string {
	if (!bytes) return "—";
	return bytes < KILOBYTE
		? tl(`${formatNumber(bytes)} o`, `${formatNumber(bytes)} B`)
		: tl(`${formatNumber(bytes / KILOBYTE)} Ko`, `${formatNumber(bytes / KILOBYTE)} KB`);
}

export function kindLabel(kind: CrawlerKind): string {
	const labels: Record<CrawlerKind, () => string> = {
		live: () => tl("Réponse en direct", "Live Answers"),
		index: () => tl("Indexation recherche IA", "AI Search Indexing"),
		training: () => tl("Entraînement", "Training"),
		agent: () => tl("Agent navigateur", "Browser Agent"),
	};
	return labels[kind]();
}

/** "+12 %" against the previous period, "—" when there is nothing to compare with. */
export function changeLabel(current: number, previous: number): string {
	if (!previous) return "—";
	const change = Math.round(((current - previous) / previous) * PERCENT);
	return `${change > 0 ? "+" : ""}${change} %`;
}
