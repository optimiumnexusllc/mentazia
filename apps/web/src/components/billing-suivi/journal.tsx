import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import type { BillingEventView } from "@workspace/lib/billing/events";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Label } from "@workspace/ui/components/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { useId, useState } from "react";
import { getBillingJournalFn } from "@/server/billing-suivi-fn";
import { dateLabel, eventLabel, money, statusLabel } from "./labels";

type StatusFilter = "processed" | "failed" | "ignored" | "";

const FAMILIES: Array<{ value: string; label: () => string }> = [
	{ value: "", label: () => tl("Tous les types", "All Types") },
	{ value: "invoice.", label: () => tl("Factures", "Invoices") },
	{ value: "customer.subscription.", label: () => tl("Abonnements", "Subscriptions") },
	{ value: "charge.refunded", label: () => tl("Remboursements", "Refunds") },
	{ value: "charge.dispute.", label: () => tl("Litiges", "Disputes") },
	{ value: "checkout.", label: () => tl("Checkout", "Checkout") },
];

const STATUSES: Array<{ value: StatusFilter; label: () => string }> = [
	{ value: "", label: () => tl("Tous les statuts", "All Statuses") },
	{ value: "processed", label: () => tl("Traités", "Processed") },
	{ value: "failed", label: () => tl("En échec", "Failed") },
	{ value: "ignored", label: () => tl("Notés seulement", "Logged Only") },
];

const JOURNAL_PAGE = 100;
const selectClass = "h-9 rounded-md border border-input bg-background px-3 text-sm";

function StatusCell({ event }: { event: BillingEventView }) {
	if (event.status === "failed") {
		return (
			<span className="flex flex-col gap-1">
				<Badge variant="destructive">{statusLabel(event.status)}</Badge>
				{event.error ? <span className="text-xs text-destructive">{event.error}</span> : null}
			</span>
		);
	}
	return <Badge variant={event.status === "processed" ? "secondary" : "outline"}>{statusLabel(event.status)}</Badge>;
}

export function EventRows({ events, showOrg = true }: { events: BillingEventView[]; showOrg?: boolean }) {
	return (
		<Table>
			<TableHeader>
				<TableRow>
					<TableHead>{tl("Date Stripe", "Stripe Date")}</TableHead>
					<TableHead>{tl("Événement", "Event")}</TableHead>
					{showOrg ? <TableHead>{tl("Organisation", "Organization")}</TableHead> : null}
					<TableHead className="text-right">{tl("Montant", "Amount")}</TableHead>
					<TableHead>{tl("Traitement", "Processing")}</TableHead>
					<TableHead>{tl("Reçu", "Received")}</TableHead>
				</TableRow>
			</TableHeader>
			<TableBody>
				{events.map((event) => (
					<TableRow key={event.id}>
						<TableCell className="whitespace-nowrap">{dateLabel(event.stripeCreatedAt, true)}</TableCell>
						<TableCell>
							<span className="block">{eventLabel(event.type)}</span>
							<span className="block font-mono text-xs text-muted-foreground">
								{event.stripeEventId}
								{event.livemode ? "" : ` · ${tl("test", "test")}`}
							</span>
						</TableCell>
						{showOrg ? (
							<TableCell>
								{event.organizationId ? (
									<Link
										to="/admin/billing/suivi/$organizationId"
										params={{ organizationId: event.organizationId }}
										className="underline-offset-2 hover:underline"
									>
										{tl("Voir la fiche", "View Customer")}
									</Link>
								) : (
									<span className="text-muted-foreground">—</span>
								)}
							</TableCell>
						) : null}
						<TableCell className="text-right tabular-nums">{money(event.amount, event.currency)}</TableCell>
						<TableCell>
							<StatusCell event={event} />
						</TableCell>
						<TableCell className="whitespace-nowrap text-xs text-muted-foreground">
							{dateLabel(event.receivedAt, true)}
							<br />
							{event.source === "backfill" ? tl("rattrapage", "catch-up") : tl("webhook", "webhook")}
						</TableCell>
					</TableRow>
				))}
			</TableBody>
		</Table>
	);
}

function JournalBody({ pending, events }: { pending: boolean; events: BillingEventView[] }) {
	if (pending) return <p className="text-sm text-muted-foreground">{tl("Chargement…", "Loading…")}</p>;
	if (events.length === 0) {
		return (
			<p className="text-sm text-muted-foreground">
				{tl("Aucun événement pour ces critères.", "No event matches these filters.")}
			</p>
		);
	}
	return <EventRows events={events} />;
}

export function Journal() {
	const typeId = useId();
	const statusId = useId();
	const [type, setType] = useState("");
	const [status, setStatus] = useState<StatusFilter>("");
	const query = useInfiniteQuery({
		queryKey: ["admin", "billing", "journal", type, status],
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) =>
			getBillingJournalFn({ data: { type: type || undefined, status: status || undefined, before: pageParam } }),
		getNextPageParam: (page) => (page.length >= JOURNAL_PAGE ? page.at(-1)?.receivedAt : undefined),
	});
	const events = query.data?.pages.flat() ?? [];
	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>{tl("Journal des événements Stripe", "Stripe Event Log")}</h2>
				</CardTitle>
				<CardDescription>
					{tl(
						"Chaque événement reçu, une seule fois même si Stripe le renvoie. Aucune donnée de carte n’est conservée.",
						"Every event received, once even when Stripe sends it again. No card data is kept.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="flex flex-wrap items-end gap-4">
					<div className="flex flex-col gap-1">
						<Label htmlFor={typeId}>{tl("Type", "Type")}</Label>
						<select id={typeId} className={selectClass} value={type} onChange={(e) => setType(e.target.value)}>
							{FAMILIES.map((family) => (
								<option key={family.value} value={family.value}>
									{family.label()}
								</option>
							))}
						</select>
					</div>
					<div className="flex flex-col gap-1">
						<Label htmlFor={statusId}>{tl("Traitement", "Processing")}</Label>
						<select
							id={statusId}
							className={selectClass}
							value={status}
							onChange={(e) => setStatus(e.target.value as StatusFilter)}
						>
							{STATUSES.map((entry) => (
								<option key={entry.value} value={entry.value}>
									{entry.label()}
								</option>
							))}
						</select>
					</div>
				</div>
				{query.error ? <p className="text-sm text-destructive">{query.error.message}</p> : null}
				<JournalBody pending={query.isPending} events={events} />
				{query.hasNextPage ? (
					<Button variant="outline" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}>
						{query.isFetchingNextPage ? tl("Chargement…", "Loading…") : tl("Afficher plus", "Show More")}
					</Button>
				) : null}
			</CardContent>
		</Card>
	);
}
