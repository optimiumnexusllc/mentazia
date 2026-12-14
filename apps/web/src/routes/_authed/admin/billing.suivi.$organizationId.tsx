/** /admin/billing/suivi/$organizationId — one customer: plan, status, invoices and Stripe events. */

import { IconArrowLeft } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { StripeCustomerLink } from "@/components/billing-suivi/dashboard";
import { EventRows } from "@/components/billing-suivi/journal";
import { dateLabel, intervalLabel, money, planLabel, statusLabel } from "@/components/billing-suivi/labels";
import { pageHead } from "@/lib/route-head";
import { type CustomerPage, getBillingCustomerFn } from "@/server/billing-suivi-fn";

export const Route = createFileRoute("/_authed/admin/billing/suivi/$organizationId")({
	staticData: { crumb: "Fiche client" },
	head: pageHead({
		title: "Fiche client",
		description: "Abonnement, factures et événements Stripe d’une organisation.",
	}),
	component: BillingCustomer,
});

function Subscriptions({ data }: { data: CustomerPage }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>{tl("Abonnements", "Subscriptions")}</h2>
				</CardTitle>
			</CardHeader>
			<CardContent>
				{data.subscriptions.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						{tl("Aucun abonnement Stripe pour cette organisation.", "No Stripe subscription for this organization.")}
					</p>
				) : (
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Offre", "Plan")}</TableHead>
								<TableHead>{tl("Statut", "Status")}</TableHead>
								<TableHead className="text-right">{tl("Revenu mensuel", "Monthly Revenue")}</TableHead>
								<TableHead>{tl("Fin de période", "Period End")}</TableHead>
								<TableHead>{tl("Fin d’Essai", "Trial End")}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{data.subscriptions.map((row) => (
								<TableRow key={row.stripeSubscriptionId ?? `${row.plan}-${row.periodEnd}`}>
									<TableCell>
										{planLabel(row.plan)} · {intervalLabel(row.interval)}
										{row.stripeSubscriptionId ? (
											<span className="block font-mono text-xs text-muted-foreground">{row.stripeSubscriptionId}</span>
										) : null}
									</TableCell>
									<TableCell>
										{statusLabel(row.status)}
										{row.cancelAtPeriodEnd ? (
											<Badge variant="outline" className="ml-2">
												{tl("Résiliation en fin de période", "Cancels at Period End")}
											</Badge>
										) : null}
										{row.endedAt ? (
											<span className="block text-xs text-muted-foreground">
												{tl(`Terminé le ${dateLabel(row.endedAt)}`, `Ended ${dateLabel(row.endedAt)}`)}
											</span>
										) : null}
									</TableCell>
									<TableCell className="text-right tabular-nums">{money(row.monthly, row.currency)}</TableCell>
									<TableCell>{dateLabel(row.periodEnd)}</TableCell>
									<TableCell>{dateLabel(row.trialEnd)}</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				)}
			</CardContent>
		</Card>
	);
}

function Invoices({ data }: { data: CustomerPage }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>{tl("Factures", "Invoices")}</h2>
				</CardTitle>
				<CardDescription>
					{tl(
						"Lues chez Stripe et gardées 5 minutes en mémoire.",
						"Read from Stripe and kept in memory for 5 minutes.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				{data.invoicesError ? (
					<p className="text-sm text-destructive">
						{tl("Stripe n’a pas répondu : ", "Stripe did not answer: ")}
						{data.invoicesError}
					</p>
				) : null}
				{data.invoices === null && !data.invoicesError ? (
					<p className="text-sm text-muted-foreground">
						{tl("Aucun client Stripe lié à cette organisation.", "No Stripe customer is linked to this organization.")}
					</p>
				) : null}
				{data.invoices && data.invoices.length === 0 ? (
					<p className="text-sm text-muted-foreground">{tl("Aucune facture.", "No invoice.")}</p>
				) : null}
				{data.invoices && data.invoices.length > 0 ? (
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Numéro", "Number")}</TableHead>
								<TableHead>{tl("Date", "Date")}</TableHead>
								<TableHead>{tl("Statut", "Status")}</TableHead>
								<TableHead className="text-right">{tl("Dû", "Due")}</TableHead>
								<TableHead className="text-right">{tl("Payé", "Paid")}</TableHead>
								<TableHead>
									<span className="sr-only">{tl("Lien", "Link")}</span>
								</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{data.invoices.map((invoice) => (
								<TableRow key={invoice.id}>
									<TableCell className="font-mono text-xs">{invoice.number ?? invoice.id}</TableCell>
									<TableCell>{dateLabel(invoice.created)}</TableCell>
									<TableCell>{invoice.status ?? "—"}</TableCell>
									<TableCell className="text-right tabular-nums">
										{money(invoice.amountDue, invoice.currency)}
									</TableCell>
									<TableCell className="text-right tabular-nums">
										{money(invoice.amountPaid, invoice.currency)}
									</TableCell>
									<TableCell>
										{invoice.hostedInvoiceUrl ? (
											<a
												href={invoice.hostedInvoiceUrl}
												target="_blank"
												rel="noreferrer noopener"
												className="text-sm underline-offset-2 hover:underline"
											>
												{tl("Voir", "View")}
												<span className="sr-only">
													{tl(
														` la facture ${invoice.number ?? ""} (nouvel onglet)`,
														` invoice ${invoice.number ?? ""} (new tab)`,
													)}
												</span>
											</a>
										) : null}
									</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				) : null}
			</CardContent>
		</Card>
	);
}

function BillingCustomer() {
	const { organizationId } = Route.useParams();
	const { data, isPending, error } = useQuery({
		queryKey: ["admin", "billing", "customer", organizationId],
		queryFn: () => getBillingCustomerFn({ data: { organizationId } }),
	});
	return (
		<div className="space-y-6">
			<Link
				to="/admin/billing/suivi"
				className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"
			>
				<IconArrowLeft className="size-4" aria-hidden="true" />
				{tl("Suivi des paiements", "Payment follow-up")}
			</Link>
			{isPending ? <Skeleton className="h-96 w-full" /> : null}
			{error ? <p className="text-sm text-destructive">{error.message}</p> : null}
			{data ? (
				<>
					<div className="space-y-2">
						<h1 className="text-3xl font-bold tracking-tight">{data.name}</h1>
						<p className="text-sm text-muted-foreground">
							<span className="font-mono">{data.organizationId}</span>
							{data.stripeCustomerId ? <span className="font-mono"> · {data.stripeCustomerId}</span> : null}
						</p>
						{data.stripeCustomerId ? (
							<StripeCustomerLink customerId={data.stripeCustomerId} livemode={data.livemode} />
						) : null}
					</div>
					<Subscriptions data={data} />
					<Invoices data={data} />
					<Card>
						<CardHeader>
							<CardTitle>
								<h2>{tl("Événements Stripe", "Stripe Events")}</h2>
							</CardTitle>
						</CardHeader>
						<CardContent>
							{data.events.length === 0 ? (
								<p className="text-sm text-muted-foreground">{tl("Aucun événement.", "No event.")}</p>
							) : (
								<EventRows events={data.events} showOrg={false} />
							)}
						</CardContent>
					</Card>
				</>
			) : null}
		</div>
	);
}
