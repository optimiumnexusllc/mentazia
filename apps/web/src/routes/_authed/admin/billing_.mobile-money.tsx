/**
 * /admin/billing/mobile-money — mobile money providers (keys, countries, connection
 * test, activation), every payment with reconciliation and refunds, CSV export and
 * the journal. Not nested under /admin/billing, whose page belongs to the Stripe side.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { useId, useState } from "react";
import { PaymentsTable } from "@/components/mobile-money/admin/payments-table";
import { ProviderCard } from "@/components/mobile-money/admin/provider-card";
import { paymentStatusLabel } from "@/components/mobile-money/payment-status";
import { pageHead } from "@/lib/route-head";
import { exportMobileMoneyCsvFn, getMobileMoneyAdminFn } from "@/server/mobile-money-admin-fn";

export const Route = createFileRoute("/_authed/admin/billing_/mobile-money")({
	staticData: { crumb: "Mobile money" },
	head: pageHead({
		title: "Mobile money",
		description: "pawaPay et Flutterwave : configuration, paiements, rapprochement et remboursements.",
	}),
	component: MobileMoneyAdmin,
});

const ISO_DATE_LENGTH = 10;
const STATUSES = ["pending", "succeeded", "failed", "expired", "review", "refund_pending", "refunded"];

function download(name: string, content: string) {
	const url = URL.createObjectURL(new Blob([`﻿${content}`], { type: "text/csv;charset=utf-8" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = name;
	link.click();
	URL.revokeObjectURL(url);
}

function MobileMoneyAdmin() {
	const queryClient = useQueryClient();
	const filterId = useId();
	const [status, setStatus] = useState("");
	const [provider, setProvider] = useState("");
	const filters = { status: status || undefined, provider: provider || undefined };
	const queryKey = ["admin", "mobile-money", filters];
	const { data, isPending, error } = useQuery({ queryKey, queryFn: () => getMobileMoneyAdminFn({ data: filters }) });
	const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin", "mobile-money"] });
	const [exporting, setExporting] = useState(false);

	const exportCsv = async () => {
		setExporting(true);
		try {
			download(
				`mentazia-mobile-money-${new Date().toISOString().slice(0, ISO_DATE_LENGTH)}.csv`,
				await exportMobileMoneyCsvFn({ data: filters }),
			);
		} finally {
			setExporting(false);
		}
	};

	return (
		<div className="space-y-8">
			<div className="space-y-2">
				<h1 className="text-3xl font-bold tracking-tight">{tl("Mobile money", "Mobile Money")}</h1>
				<p className="max-w-3xl text-muted-foreground">
					{tl(
						"Les clients des pays ouverts paient leur offre d’avance (1, 3, 6 ou 12 mois) chez pawaPay, ou chez Flutterwave pour un pays que pawaPay ne couvre pas. Une offre ne s’active qu’après confirmation du paiement par l’API du prestataire, avec le montant, la devise et la référence attendus. CinetPay est retiré : ses anciens paiements restent consultables et remboursables à la main.",
						"Customers in the open countries pay their plan in advance (1, 3, 6 or 12 months) with pawaPay, or with Flutterwave in a country pawaPay doesn’t cover. A plan starts only after the provider’s API confirms the payment with the expected amount, currency and reference. CinetPay is retired: its past payments stay readable and can be refunded by hand.",
					)}
				</p>
			</div>

			{error ? (
				<p role="alert" className="text-destructive">
					{String(error)}
				</p>
			) : null}
			{isPending && <Skeleton className="h-64" />}

			{data && (
				<>
					<section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
						{data.providers.map((config) => (
							<ProviderCard key={`${config.provider}-${config.updatedAt}`} config={config} onChange={refresh} />
						))}
					</section>

					<Card>
						<CardHeader>
							<CardTitle>{tl("Paiements", "Payments")}</CardTitle>
							<CardDescription>
								{tl(
									"Le worker redemande toutes les 10 minutes l’état des paiements en attente et expire ceux qui n’ont pas abouti après 48 heures.",
									"Every 10 minutes the worker asks again about pending payments, and expires those still unpaid after 48 hours.",
								)}
							</CardDescription>
						</CardHeader>
						<CardContent className="space-y-4">
							<div className="flex flex-wrap items-end gap-3">
								<div className="space-y-1">
									<Label htmlFor={`${filterId}-status`}>{tl("Statut", "Status")}</Label>
									<select
										id={`${filterId}-status`}
										className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
										value={status}
										onChange={(event) => setStatus(event.target.value)}
									>
										<option value="">{tl("Tous", "All")}</option>
										{STATUSES.map((value) => (
											<option key={value} value={value}>
												{paymentStatusLabel(value)}
											</option>
										))}
									</select>
								</div>
								<div className="space-y-1">
									<Label htmlFor={`${filterId}-provider`}>{tl("Prestataire", "Provider")}</Label>
									<select
										id={`${filterId}-provider`}
										className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
										value={provider}
										onChange={(event) => setProvider(event.target.value)}
									>
										<option value="">{tl("Tous", "All")}</option>
										<option value="pawapay">pawaPay</option>
										<option value="flutterwave">Flutterwave</option>
										<option value="cinetpay">{tl("CinetPay (historique)", "CinetPay (Past Payments)")}</option>
									</select>
								</div>
								<Button size="sm" variant="outline" disabled={exporting} onClick={() => void exportCsv()}>
									{tl("Exporter en CSV", "Export CSV")}
								</Button>
							</div>
							<PaymentsTable payments={data.payments} onChange={refresh} />
						</CardContent>
					</Card>

					<Card>
						<CardHeader>
							<CardTitle>{tl("Journal", "Log")}</CardTitle>
							<CardDescription>
								{tl(
									"Webhooks, vérifications, activations et actions de la console, sans aucun secret ni numéro complet.",
									"Webhooks, verifications, activations and console actions, with no secret and no full phone number.",
								)}
							</CardDescription>
						</CardHeader>
						<CardContent>
							<ul className="space-y-1">
								{data.journal.map((entry) => (
									<li key={`${entry.at}-${entry.kind}-${entry.actor}`} className="font-mono text-xs">
										{new Date(entry.at).toLocaleString(getLocale() === "en" ? "en-GB" : "fr-FR")} · {entry.kind} ·{" "}
										{entry.provider ?? "—"} · {entry.actor} · {entry.detail}
									</li>
								))}
							</ul>
						</CardContent>
					</Card>
				</>
			)}
		</div>
	);
}
