import { tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";

type Variant = "default" | "secondary" | "destructive" | "outline";

const STATUS: Record<string, { label: () => string; variant: Variant }> = {
	pending: { label: () => tl("En attente", "Pending"), variant: "outline" },
	succeeded: { label: () => tl("Payé", "Paid"), variant: "secondary" },
	failed: { label: () => tl("Échoué", "Failed"), variant: "destructive" },
	expired: { label: () => tl("Expiré", "Expired"), variant: "outline" },
	review: { label: () => tl("À vérifier", "Needs Review"), variant: "destructive" },
	refund_unknown: { label: () => tl("Remboursement incertain", "Refund Unconfirmed"), variant: "destructive" },
	refund_pending: { label: () => tl("Remboursement en cours", "Refund Pending"), variant: "outline" },
	refund_failed: { label: () => tl("Remboursement échoué", "Refund Failed"), variant: "destructive" },
	refunded: { label: () => tl("Remboursé", "Refunded"), variant: "outline" },
};

/** The status in words, so the badge's color is never the only cue. */
export function paymentStatusLabel(status: string): string {
	return STATUS[status]?.label() ?? status;
}

export function PaymentStatusBadge({ status }: { status: string }) {
	return <Badge variant={STATUS[status]?.variant ?? "outline"}>{paymentStatusLabel(status)}</Badge>;
}
