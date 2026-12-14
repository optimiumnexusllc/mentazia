/** /admin/billing — Paiements › Configuration: the Stripe connection, the webhook and the price catalog. */

import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Skeleton } from "@workspace/ui/components/skeleton";
import type { ReactNode } from "react";
import { AuditCard } from "@/components/admin/billing/audit-card";
import { ConnectionCard, ModeBand } from "@/components/admin/billing/connection-card";
import { PricesCard } from "@/components/admin/billing/prices-card";
import { WebhookCard } from "@/components/admin/billing/webhook-card";
import { pageHead } from "@/lib/route-head";
import {
	getBillingAuditFn,
	getPricePreviewFn,
	getStripeConnectionFn,
	getWebhookStatusFn,
} from "@/server/billing-config-fn";

export const Route = createFileRoute("/_authed/admin/billing/")({
	staticData: { crumb: "Paiements" },
	head: pageHead({
		title: "Paiements › Configuration",
		description: "Connexion à Stripe, webhook et synchronisation des prix.",
	}),
	component: AdminBilling,
});

function Section<T>({
	query,
	children,
}: {
	query: { data: T | undefined; isPending: boolean; error: Error | null };
	children: (data: T) => ReactNode;
}) {
	if (query.isPending) return <Skeleton className="h-48 w-full" />;
	if (query.error || query.data === undefined) {
		return <p className="text-sm text-destructive">{query.error?.message ?? tl("Erreur inconnue", "Unknown error")}</p>;
	}
	return <>{children(query.data)}</>;
}

function AdminBilling() {
	const connection = useQuery({ queryKey: ["admin", "billing", "connection"], queryFn: () => getStripeConnectionFn() });
	const configured = connection.data?.configured === true;
	const webhook = useQuery({
		queryKey: ["admin", "billing", "webhook"],
		queryFn: () => getWebhookStatusFn(),
		enabled: configured,
	});
	const prices = useQuery({
		queryKey: ["admin", "billing", "prices"],
		queryFn: () => getPricePreviewFn(),
		enabled: configured,
	});
	const audit = useQuery({ queryKey: ["admin", "billing", "audit"], queryFn: () => getBillingAuditFn() });

	return (
		<div className="space-y-8">
			<div className="space-y-2">
				<h1 className="text-3xl font-bold tracking-tight">{tl("Paiements › Configuration", "Payments › Setup")}</h1>
				<p className="max-w-3xl text-muted-foreground">
					{tl(
						"Pour encaisser : mettez une clé Stripe restreinte dans l’environnement du serveur, créez le webhook, puis synchronisez les prix. Tout se vérifie ici.",
						"To take payments: put a restricted Stripe key in the server environment, create the webhook, then synchronize prices. Everything is checked here.",
					)}
				</p>
			</div>
			{connection.data?.configured ? <ModeBand mode={connection.data.connection.mode} /> : null}
			<Section query={connection}>{(data) => <ConnectionCard data={data} />}</Section>
			{configured ? (
				<>
					<Section query={webhook}>{(data) => <WebhookCard status={data} />}</Section>
					<Section query={prices}>{(data) => <PricesCard preview={data} />}</Section>
				</>
			) : null}
			<Section query={audit}>{(data) => <AuditCard entries={data} />}</Section>
		</div>
	);
}
