/**
 * /admin/billing/suivi — the instance's subscription business: recurring revenue per currency, churn, dunning,
 * refunds, disputes, upcoming renewals and trials, and the Stripe event log.
 */

import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { BackfillButton, ExportsCard } from "@/components/billing-suivi/actions";
import {
	DisputesTable,
	DunningTable,
	EmailBanner,
	HealthBanner,
	KpiRow,
	PlansTable,
	UpcomingTable,
} from "@/components/billing-suivi/dashboard";
import { Journal } from "@/components/billing-suivi/journal";
import { dateLabel } from "@/components/billing-suivi/labels";
import { pageHead } from "@/lib/route-head";
import { getBillingSuiviFn, type SuiviData } from "@/server/billing-suivi-fn";

export const Route = createFileRoute("/_authed/admin/billing/suivi/")({
	staticData: { crumb: "Suivi des paiements" },
	head: pageHead({
		title: "Suivi des paiements",
		description: "Revenu récurrent, attrition, relances, remboursements, litiges et journal des événements Stripe.",
	}),
	component: BillingSuivi,
});

const BACKFILL_POLL_MS = 5000;

function modeLabel(mode: SuiviData["mode"]): string {
	if (mode === "live") return tl("Stripe en production", "Stripe Live Mode");
	if (mode === "test") return tl("Stripe en mode test", "Stripe Test Mode");
	return tl("Stripe non configuré", "Stripe Not Configured");
}

function Body({ data }: { data: SuiviData }) {
	const { dashboard } = data;
	return (
		<div className="space-y-6">
			{data.emailConfigured ? null : <EmailBanner />}
			<HealthBanner data={dashboard} />
			<KpiRow data={dashboard} />
			<div className="grid gap-6 xl:grid-cols-2">
				<DisputesTable disputes={dashboard.disputes} now={dashboard.generatedAt} />
				<DunningTable data={dashboard} />
				<UpcomingTable
					title={tl("Renouvellements des 30 prochains jours", "Renewals in the Next 30 Days")}
					description={tl(
						"Montant hors taxes et hors proratas, d’après le tarif de l’abonnement.",
						"Amount before tax and prorations, from the subscription’s price.",
					)}
					rows={dashboard.renewals}
					empty={tl("Aucun renouvellement prévu.", "No renewal due.")}
					dateHeader={tl("Renouvellement", "Renewal")}
				/>
				<UpcomingTable
					title={tl("Essais qui se terminent", "Trials Ending")}
					description={tl("Dans les 14 prochains jours.", "In the next 14 days.")}
					rows={dashboard.trialsEnding}
					empty={tl("Aucun essai ne se termine bientôt.", "No trial ends soon.")}
					dateHeader={tl("Fin d’Essai", "Trial End")}
				/>
				<PlansTable data={dashboard} />
				<ExportsCard />
			</div>
			<Journal />
		</div>
	);
}

function BillingSuivi() {
	const { data, isPending, error } = useQuery({
		queryKey: ["admin", "billing", "suivi"],
		queryFn: () => getBillingSuiviFn(),
		refetchInterval: (query) => {
			const run = query.state.data?.dashboard.lastBackfill;
			return run && !run.finished ? BACKFILL_POLL_MS : false;
		},
	});
	return (
		<div className="space-y-8">
			<div className="flex flex-wrap items-start justify-between gap-4">
				<div className="space-y-2">
					<h1 className="text-3xl font-bold tracking-tight">{tl("Suivi des paiements", "Payment Follow-Up")}</h1>
					<p className="max-w-3xl text-muted-foreground">
						{tl(
							"Lu dans la base de Mentazia, alimentée par le webhook Stripe. Les montants restent dans leur devise : USD, EUR et FCFA ne sont jamais additionnés sans taux daté.",
							"Read from Mentazia’s database, fed by the Stripe webhook. Amounts stay in their currency: USD, EUR and CFA francs are never added up without a dated rate.",
						)}
					</p>
					{data ? (
						<p className="text-sm text-muted-foreground">
							{modeLabel(data.mode)} ·{" "}
							{tl(
								`dernier événement reçu par le webhook : ${dateLabel(data.dashboard.lastWebhookAt, true)}`,
								`last event received by the webhook: ${dateLabel(data.dashboard.lastWebhookAt, true)}`,
							)}
						</p>
					) : null}
				</div>
				{data ? <BackfillButton mode={data.mode} lastBackfill={data.dashboard.lastBackfill} /> : null}
			</div>
			{isPending ? <Skeleton className="h-96 w-full" /> : null}
			{error ? <p className="text-sm text-destructive">{error.message}</p> : null}
			{data ? <Body data={data} /> : null}
		</div>
	);
}
