/** Words of the "Demande IA" page. */

import { tl } from "@workspace/i18n";
import { dataForSeoMessage, formatNumber } from "@/components/search-engines/labels";

type Labels = Record<string, () => string>;

const pick = (labels: Labels, key: string) => labels[key]?.() ?? key;

const STAGES: Labels = {
	discovery: () => tl("Découverte", "Discovery"),
	comparison: () => tl("Comparaison", "Comparison"),
	decision: () => tl("Décision", "Decision"),
	"post-purchase": () => tl("Après-achat", "After Purchase"),
};
export const STAGE_ORDER = ["discovery", "comparison", "decision", "post-purchase"] as const;
export const stageLabel = (stage: string) => pick(STAGES, stage);

const INTENTS: Labels = {
	informational: () => tl("S’informer", "Informational"),
	commercial: () => tl("Comparer avant d’acheter", "Commercial"),
	transactional: () => tl("Acheter", "Transactional"),
	navigational: () => tl("Trouver la marque", "Navigational"),
	support: () => tl("Aide après l’achat", "Support"),
};
export const INTENT_ORDER = ["transactional", "commercial", "informational", "support", "navigational"] as const;
export const intentLabel = (intent: string) => pick(INTENTS, intent);

const TYPES: Labels = {
	recommendation: () => tl("Recommandation", "Recommendation"),
	comparison: () => tl("Comparaison", "Comparison"),
	price: () => tl("Prix", "Price"),
	review: () => tl("Avis, fiabilité", "Reviews"),
	purchase: () => tl("Achat, inscription", "Purchase"),
	local: () => tl("Proximité, livraison", "Local"),
	"how-to": () => tl("Comment faire", "How-To"),
	definition: () => tl("Définition", "Definition"),
	support: () => tl("Service client", "Support"),
	other: () => tl("Autre", "Other"),
};
export const promptTypeLabel = (type: string) => pick(TYPES, type);

const ORIGINS: Labels = {
	"search-console": () => tl("Search Console", "Search Console"),
	bing: () => tl("Bing", "Bing"),
	"people-also-ask": () => tl("« Autres questions posées »", "People Also Ask"),
	autocomplete: () => tl("Suggestions Google", "Google Suggestions"),
	"llm-mentions": () => tl("AI Overviews (concurrents cités)", "AI Overviews (Competitors Cited)"),
	fanout: () => tl("Recherches des IA", "AI Searches"),
	expansion: () => tl("Reformulation par IA", "AI Rewording"),
	competitor: () => tl("Vos concurrents", "Your Competitors"),
};
export const ORIGIN_ORDER = Object.keys(ORIGINS);
export const originLabel = (origin: string) => pick(ORIGINS, origin);

const SOURCES: Labels = {
	"ai-volume": () => tl("Volume IA DataForSEO", "DataForSEO AI volume"),
	"google-volume": () => tl("Recherches Google (Google Ads)", "Google searches (Google Ads)"),
	"search-console": () => tl("Impressions Search Console", "Search Console impressions"),
	bing: () => tl("Impressions Bing", "Bing impressions"),
	"llm-mentions": () => tl("Questions des AI Overviews", "AI Overview questions"),
	"dataforseo-volumes": () => tl("Volumes DataForSEO", "DataForSEO volumes"),
	"tracked-answers": () => tl("Réponses IA suivies", "Tracked AI answers"),
	"people-also-ask": () => tl("« Autres questions posées »", "People Also Ask"),
	fanout: () => tl("Recherches des IA", "AI searches"),
	autocomplete: () => tl("Suggestions Google", "Google suggestions"),
	expansion: () => tl("Reformulation par IA", "AI rewording"),
};
export const sourceLabel = (source: string) => pick(SOURCES, source);

const CONFIDENCE: Labels = {
	high: () => tl("Confiance élevée", "High confidence"),
	medium: () => tl("Confiance moyenne", "Medium confidence"),
	low: () => tl("Confiance faible", "Low confidence"),
	none: () => tl("Pas d’estimation", "No estimate"),
};
export const confidenceLabel = (confidence: string) => pick(CONFIDENCE, confidence);

export const CONFIDENCE_STYLES: Record<string, string> = {
	high: "bg-emerald-100 text-emerald-900",
	medium: "bg-sky-100 text-sky-900",
	low: "bg-amber-100 text-amber-900",
	none: "bg-slate-100 text-slate-700",
};

export function noteMessage(code: string): string {
	const own: Labels = {
		budget: () =>
			tl(
				"Le budget de données du mois est atteint pour cette marque : les volumes déjà en cache sont utilisés, le reste attend le mois prochain.",
				"This brand’s data budget for the month is used up: cached volumes are used, the rest waits for next month.",
			),
		"not-configured": () =>
			tl(
				"DataForSEO n’est pas configuré : les estimations reposent sur Search Console, Bing et les réponses IA suivies, avec des fourchettes plus larges.",
				"DataForSEO is not set up: estimates rest on Search Console, Bing and tracked AI answers, with wider ranges.",
			),
	};
	return own[code]?.() ?? dataForSeoMessage(code);
}

const MONTHS_FR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function monthName(month: number): string {
	return tl(MONTHS_FR[month - 1] ?? "", MONTHS_EN[month - 1] ?? "");
}

export function rangeText(estimate: { low: number; high: number } | null): string {
	if (!estimate) return "—";
	return `${formatNumber(estimate.low)} – ${formatNumber(estimate.high)}`;
}
