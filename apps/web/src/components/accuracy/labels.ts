/** Words for the fact categories, error statuses and importances, in the reader's language. */

import { getLocale, tl } from "@workspace/i18n";
import type { ErrorStatus, FactCategory, FactImportance } from "@workspace/lib/facts/catalog";

export function categoryLabel(category: string): string {
	const labels: Record<FactCategory, () => string> = {
		"legal-name": () => tl("Nom légal", "Legal Name"),
		founded: () => tl("Date de création", "Founding Date"),
		headquarters: () => tl("Siège", "Headquarters"),
		address: () => tl("Adresse", "Address"),
		phone: () => tl("Téléphone", "Phone"),
		website: () => tl("Site web", "Website"),
		executive: () => tl("Dirigeant", "Executive"),
		product: () => tl("Produit ou service phare", "Flagship Product or Service"),
		price: () => tl("Prix public", "Public Price"),
		"service-area": () => tl("Zone desservie", "Area Served"),
		hours: () => tl("Horaires", "Opening Hours"),
		"key-figure": () => tl("Chiffre clé", "Key Figure"),
		certification: () => tl("Certification", "Certification"),
		custom: () => tl("Autre fait", "Other Fact"),
	};
	return labels[category as FactCategory]?.() ?? category;
}

export function importanceLabel(importance: string): { text: string; tone: string } {
	const labels: Record<FactImportance, { text: () => string; tone: string }> = {
		high: { text: () => tl("Critique", "Critical"), tone: "bg-rose-100 text-rose-900" },
		medium: { text: () => tl("Importante", "Important"), tone: "bg-amber-100 text-amber-900" },
		low: { text: () => tl("Secondaire", "Minor"), tone: "bg-slate-100 text-slate-800" },
	};
	const label = labels[importance as FactImportance] ?? labels.medium;
	return { text: label.text(), tone: label.tone };
}

export function statusLabel(status: string): { text: string; tone: string } {
	const labels: Record<ErrorStatus, { text: () => string; tone: string }> = {
		new: { text: () => tl("Nouvelle", "New"), tone: "bg-rose-100 text-rose-900" },
		fixing: { text: () => tl("En correction", "Being Fixed"), tone: "bg-amber-100 text-amber-900" },
		fixed: { text: () => tl("Corrigée", "Fixed"), tone: "bg-emerald-100 text-emerald-900" },
		ignored: { text: () => tl("Ignorée", "Ignored"), tone: "bg-slate-100 text-slate-800" },
		false_positive: { text: () => tl("Faux positif", "False Positive"), tone: "bg-slate-100 text-slate-800" },
	};
	const label = labels[status as ErrorStatus] ?? labels.new;
	return { text: label.text(), tone: label.tone };
}

const localeTag = () => (getLocale() === "en" ? "en-GB" : "fr-FR");

export function formatDay(iso: string): string {
	return new Date(iso).toLocaleDateString(localeTag(), { day: "numeric", month: "short", year: "numeric" });
}

export function formatRate(rate: number | null): string {
	if (rate === null) return "—";
	return rate.toLocaleString(localeTag(), { style: "percent", maximumFractionDigits: 0 });
}

export function formatCount(value: number): string {
	return value.toLocaleString(localeTag());
}
