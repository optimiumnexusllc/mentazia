import { Link } from "@tanstack/react-router";
import { type PlanKey, planDisplayName } from "@workspace/config/plans";
import { tl } from "@workspace/i18n";
import { Alert, AlertDescription, AlertTitle } from "@workspace/ui/components/alert";
import { buttonVariants } from "@workspace/ui/components/button";
import type { PrepaidSummary } from "@/server/mobile-money-core";
import { formatDay } from "./checkout-form";

/** Whether the prepaid period, not a card subscription, is what the organization's plan rests on. */
export function prepaidInEffect(state: { prepaid: PrepaidSummary | null; subscription: unknown }): boolean {
	return state.prepaid !== null && state.prepaid.standing !== "expired" && !state.subscription;
}

export function prepaidCadenceLine(prepaid: PrepaidSummary): string {
	return tl(
		`Payée d’avance par mobile money jusqu’au ${formatDay(prepaid.periodEnd)}, sans renouvellement automatique.`,
		`Prepaid with mobile money until ${formatDay(prepaid.periodEnd)}, with no automatic renewal.`,
	);
}

/** The billing page's mobile money block: the prepaid period, if any, and the way to pay or renew. */
export function MobileMoneyBillingSection({
	organizationId,
	prepaid,
	hasCardSubscription,
	available,
	isAdmin,
}: {
	organizationId: string;
	prepaid: PrepaidSummary | null;
	hasCardSubscription: boolean;
	available: boolean;
	isAdmin: boolean;
}) {
	const showPrepaid = prepaid !== null && prepaid.standing !== "expired";
	if (!available && !showPrepaid) return null;
	return (
		<section className="space-y-3 rounded-md border p-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="space-y-1">
					<h2 className="font-semibold">{tl("Mobile money", "Mobile Money")}</h2>
					<p className="text-sm text-muted-foreground">
						{showPrepaid && prepaid
							? tl(
									`Offre ${planDisplayName(prepaid.plan as PlanKey)} payée jusqu’au ${formatDay(prepaid.periodEnd)}.`,
									`${planDisplayName(prepaid.plan as PlanKey)} plan paid until ${formatDay(prepaid.periodEnd)}.`,
								)
							: tl(
									"Payez votre offre d’avance (1, 3, 6 ou 12 mois) en francs CFA avec Orange Money, Wave, MTN MoMo ou Moov, selon votre pays.",
									"Pay your plan in advance (1, 3, 6 or 12 months) in CFA francs with Orange Money, Wave, MTN MoMo or Moov, depending on your country.",
								)}
					</p>
				</div>
				{available && isAdmin && !hasCardSubscription && (
					<Link to="/mobile-money" search={{ org: organizationId }} className={buttonVariants({ size: "sm" })}>
						{showPrepaid
							? tl("Renouveler par mobile money", "Renew with Mobile Money")
							: tl("Payer par mobile money", "Pay with Mobile Money")}
					</Link>
				)}
			</div>
			{prepaid?.standing === "grace" && (
				<Alert variant="destructive">
					<AlertTitle>{tl("Période payée terminée", "Paid Period Over")}</AlertTitle>
					<AlertDescription>
						{tl(
							`Le suivi continue jusqu’au ${formatDay(prepaid.graceEndsAt)}. Sans renouvellement d’ici là, l’organisation repasse à l’offre gratuite.`,
							`Tracking goes on until ${formatDay(prepaid.graceEndsAt)}. Without a renewal by then, the organization returns to the free plan.`,
						)}
					</AlertDescription>
				</Alert>
			)}
			{available && hasCardSubscription && (
				<p className="text-sm text-muted-foreground">
					{tl(
						"Un abonnement par carte est en cours : pour passer au mobile money, programmez d’abord sa résiliation dans le portail de facturation.",
						"A card subscription is running: to switch to mobile money, set it to end in the billing portal first.",
					)}
				</p>
			)}
		</section>
	);
}
