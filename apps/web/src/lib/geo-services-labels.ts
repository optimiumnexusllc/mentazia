/** Labels and colors of the GEO services, shared by the customer's space and the team's console. */

import { type Currency, formatMoney } from "@workspace/config/currency";
import { deliverableKind, serviceOffer } from "@workspace/config/geo-services";
import { getLocale, tl } from "@workspace/i18n";

export function lang(): "fr" | "en" {
	return getLocale() === "en" ? "en" : "fr";
}

export function offerName(id: string): string {
	return serviceOffer(id)?.name[lang()] ?? id;
}

export function kindLabel(id: string): string {
	return deliverableKind(id)?.label[lang()] ?? id;
}

export function requestStatusLabel(status: string): string {
	const labels: Record<string, () => string> = {
		new: () => tl("Demande reçue", "Request received"),
		proposal: () => tl("Proposition envoyée", "Proposal sent"),
		active: () => tl("En cours", "Active"),
		paused: () => tl("En pause", "Paused"),
		completed: () => tl("Terminée", "Completed"),
		declined: () => tl("Sans suite", "Declined"),
	};
	return labels[status]?.() ?? status;
}

export function deliverableStatusLabel(status: string): string {
	const labels: Record<string, () => string> = {
		planned: () => tl("Planifié", "Planned"),
		in_progress: () => tl("En rédaction", "In progress"),
		client_review: () => tl("À valider", "To approve"),
		changes_requested: () => tl("Modifications demandées", "Changes requested"),
		approved: () => tl("Validé", "Approved"),
		published: () => tl("Publié", "Published"),
		cancelled: () => tl("Annulé", "Cancelled"),
	};
	return labels[status]?.() ?? status;
}

/** Verb for a button that moves a deliverable to this status. */
export function deliverableActionLabel(status: string): string {
	const labels: Record<string, () => string> = {
		planned: () => tl("Replanifier", "Replan"),
		in_progress: () => tl("Passer en rédaction", "Start writing"),
		client_review: () => tl("Envoyer au client pour validation", "Send to the customer for approval"),
		approved: () => tl("Valider", "Approve"),
		changes_requested: () => tl("Demander des modifications", "Ask for changes"),
		published: () => tl("Marquer comme publié", "Mark as published"),
		cancelled: () => tl("Annuler", "Cancel"),
	};
	return labels[status]?.() ?? status;
}

const TONES: Record<string, string> = {
	new: "bg-sky-100 text-sky-900",
	proposal: "bg-violet-100 text-violet-900",
	active: "bg-emerald-100 text-emerald-900",
	paused: "bg-amber-100 text-amber-900",
	completed: "bg-slate-200 text-slate-800",
	declined: "bg-slate-100 text-slate-600",
	planned: "bg-slate-100 text-slate-700",
	in_progress: "bg-sky-100 text-sky-900",
	client_review: "bg-amber-100 text-amber-900",
	changes_requested: "bg-rose-100 text-rose-900",
	approved: "bg-indigo-100 text-indigo-900",
	published: "bg-emerald-100 text-emerald-900",
	cancelled: "bg-slate-100 text-slate-500 line-through",
};

export function statusTone(status: string): string {
	return TONES[status] ?? "bg-slate-100 text-slate-700";
}

export function formatDate(iso: string | null, withTime = false): string {
	if (!iso) return "—";
	return new Date(iso).toLocaleString(lang() === "en" ? "en-GB" : "fr-FR", {
		day: "numeric",
		month: "short",
		year: "numeric",
		...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
	});
}

export function quoteLabel(amount: number | null, currency: string | null): string | null {
	if (amount === null || !currency) return null;
	return `${formatMoney(amount, currency as Currency, lang())} ${tl("/ mois", "/ month")}`;
}
