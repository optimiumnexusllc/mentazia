import { getLocale, tl } from "@workspace/i18n";
import { formatMinor } from "@workspace/lib/billing/metrics";

export const locale = (): "fr" | "en" => (getLocale() === "en" ? "en" : "fr");

export function money(amount: number | null | undefined, currency: string | null | undefined): string {
	if (amount === null || amount === undefined || !currency) return "—";
	return formatMinor(amount, currency, locale());
}

export function dateLabel(iso: string | null | undefined, withTime = false): string {
	if (!iso) return "—";
	return new Date(iso).toLocaleString(locale() === "en" ? "en-GB" : "fr-FR", {
		dateStyle: "medium",
		...(withTime ? { timeStyle: "short" } : {}),
	});
}

export function percent(value: number | null): string {
	if (value === null) return "—";
	return new Intl.NumberFormat(locale() === "en" ? "en-US" : "fr-FR", {
		style: "percent",
		maximumFractionDigits: 1,
	}).format(value);
}

const EVENT_LABELS: Record<string, () => string> = {
	"checkout.session.completed": () => tl("Paiement initial (Checkout)", "Checkout completed"),
	"customer.subscription.created": () => tl("Abonnement créé", "Subscription created"),
	"customer.subscription.updated": () => tl("Abonnement modifié", "Subscription updated"),
	"customer.subscription.deleted": () => tl("Abonnement terminé", "Subscription ended"),
	"customer.subscription.paused": () => tl("Abonnement en pause", "Subscription paused"),
	"customer.subscription.resumed": () => tl("Abonnement repris", "Subscription resumed"),
	"customer.subscription.trial_will_end": () => tl("Fin d’essai dans 3 jours", "Trial ends in 3 days"),
	"invoice.paid": () => tl("Facture payée", "Invoice paid"),
	"invoice.payment_failed": () => tl("Paiement échoué", "Payment failed"),
	"invoice.payment_action_required": () => tl("Authentification demandée", "Authentication required"),
	"invoice.upcoming": () => tl("Renouvellement à venir", "Upcoming renewal"),
	"invoice.finalization_failed": () => tl("Facture non finalisée", "Invoice finalization failed"),
	"charge.refunded": () => tl("Remboursement", "Refund"),
	"charge.dispute.created": () => tl("Litige ouvert", "Dispute opened"),
	"charge.dispute.updated": () => tl("Litige mis à jour", "Dispute updated"),
	"charge.dispute.closed": () => tl("Litige clos", "Dispute closed"),
	"charge.dispute.funds_withdrawn": () => tl("Fonds du litige retenus", "Dispute funds withdrawn"),
	"radar.early_fraud_warning.created": () => tl("Alerte de fraude précoce", "Early fraud warning"),
};

export function eventLabel(type: string): string {
	return EVENT_LABELS[type]?.() ?? type;
}

const STATUS_LABELS: Record<string, () => string> = {
	active: () => tl("Actif", "Active"),
	trialing: () => tl("Essai", "Trial"),
	past_due: () => tl("Paiement en retard", "Past Due"),
	unpaid: () => tl("Impayé", "Unpaid"),
	canceled: () => tl("Résilié", "Canceled"),
	incomplete: () => tl("Incomplet", "Incomplete"),
	incomplete_expired: () => tl("Expiré", "Expired"),
	paused: () => tl("En pause", "Paused"),
	needs_response: () => tl("Réponse attendue", "Needs Response"),
	under_review: () => tl("En examen", "Under Review"),
	warning_needs_response: () => tl("Avertissement : réponse attendue", "Warning: Needs Response"),
	warning_under_review: () => tl("Avertissement en examen", "Warning Under Review"),
	processed: () => tl("Traité", "Processed"),
	failed: () => tl("Échec", "Failed"),
	ignored: () => tl("Noté seulement", "Logged Only"),
};

export function statusLabel(status: string | null | undefined): string {
	if (!status) return "—";
	return STATUS_LABELS[status]?.() ?? status;
}

export function intervalLabel(interval: string | null): string {
	if (interval === "annual" || interval === "year") return tl("Annuel", "Annual");
	if (interval === "monthly" || interval === "month") return tl("Mensuel", "Monthly");
	return tl("Inconnue", "Unknown");
}

const PLAN_NAMES: Record<string, string> = {
	starter: "Starter",
	basic: "Basic",
	pro: "Pro",
	business: "Business",
	agency: "Agency",
};

export const planLabel = (plan: string) => PLAN_NAMES[plan] ?? plan;

export function downloadCsv(filename: string, csv: string): void {
	// The BOM makes Excel read the file as UTF-8, so accented names survive.
	const blob = new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	link.click();
	URL.revokeObjectURL(url);
}
