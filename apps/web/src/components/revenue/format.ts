/** Money, percentages and names on the AI revenue page. */

import { getLocale, tl } from "@workspace/i18n";
import type { Money } from "@workspace/lib/revenue/model";

const PERCENT = 100;
const lang = () => (getLocale() === "en" ? "en-GB" : "fr-FR");

export const ASSISTANT_NAMES: Record<string, string> = {
	chatgpt: "ChatGPT",
	perplexity: "Perplexity",
	gemini: "Gemini",
	copilot: "Copilot",
	claude: "Claude",
	deepseek: "DeepSeek",
	grok: "Grok",
	meta: "Meta AI",
	you: "You.com",
	phind: "Phind",
	doubao: "Doubao",
	kimi: "Kimi",
	mistral: "Le Chat (Mistral)",
};

export const assistantName = (id: string) => ASSISTANT_NAMES[id] ?? id;

export function money(amount: number, currency: string): string {
	try {
		return amount.toLocaleString(lang(), { style: "currency", currency, maximumFractionDigits: 0 });
	} catch {
		return `${Math.round(amount).toLocaleString(lang())} ${currency}`;
	}
}

/** The converted total, then each amount no dated rate could convert, in its own currency. */
export function moneyTotal(value: Money, currency: string): string {
	const others = Object.entries(value.unconverted)
		.filter(([, amount]) => amount > 0)
		.map(([code, amount]) => money(amount, code));
	return [money(value.amount, currency), ...others].join(" + ");
}

export const hasUnconverted = (value: Money) => Object.values(value.unconverted).some((amount) => amount > 0);

export function percent(value: number | null): string {
	if (value === null) return "—";
	const n = (value * PERCENT).toLocaleString(lang(), { maximumFractionDigits: 0 });
	return getLocale() === "en" ? `${n}%` : `${n} %`;
}

/** "+12 %" against the previous period; "—" when there is nothing to compare with. */
export function changeOf(current: number, previous: number): string {
	if (!previous) return "—";
	const change = (current - previous) / previous;
	return `${change > 0 ? "+" : ""}${percent(change)}`;
}

export function when(iso: string | null): string {
	if (!iso) return tl("jamais", "never");
	return new Date(iso).toLocaleString(lang(), {
		day: "numeric",
		month: "short",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

export function evidenceLabel(evidence: string): string {
	const labels: Record<string, () => string> = {
		referrer: () => tl("référent", "referrer"),
		utm: () => tl("utm_source", "utm_source"),
		"source-name": () => tl("canal de vente", "sales channel"),
		journey: () => tl("parcours Shopify", "Shopify journey"),
		woo: () => tl("attribution WooCommerce", "WooCommerce attribution"),
		"ga4-session": () => tl("source de session GA4", "GA4 session source"),
		"ga4-first-user": () => tl("première source GA4", "GA4 first user source"),
	};
	return labels[evidence]?.() ?? evidence;
}

export function rateSource(source: string): string {
	if (source.startsWith("fixed:")) {
		return tl(`parité fixe (${source.slice("fixed:".length)})`, `fixed parity (${source.slice("fixed:".length)})`);
	}
	if (source === "ecb") return tl("BCE", "ECB");
	if (source === "manual") return tl("taux saisi", "entered rate");
	return source;
}
