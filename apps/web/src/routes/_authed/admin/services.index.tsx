/**
 * /admin/services — every GEO services mission, from public-site quotes and
 * from customers in the app, with what each is waiting for.
 */

import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { REQUEST_STATUSES, type RequestStatus } from "@workspace/lib/geo-services/workflow";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { z } from "zod";
import { StatusPill } from "@/components/geo-services/parts";
import { formatDate, offerName, requestStatusLabel } from "@/lib/geo-services-labels";
import { pageHead } from "@/lib/route-head";
import { listServiceMissionsFn } from "@/server/geo-services-fn";

export const Route = createFileRoute("/_authed/admin/services/")({
	staticData: { crumb: "Accompagnement" },
	validateSearch: z.object({ status: z.enum(REQUEST_STATUSES).optional() }),
	head: pageHead({ title: "Accompagnement GEO", description: "Missions d’accompagnement GEO." }),
	component: AdminServices,
});

function AdminServices() {
	const { status } = Route.useSearch();
	const navigate = Route.useNavigate();
	const { data, isPending, error } = useQuery({
		queryKey: ["admin", "services", status ?? "all"],
		queryFn: () => listServiceMissionsFn({ data: { status: status ?? null } }),
	});
	const total = Object.values(data?.counts ?? {}).reduce((sum, count) => sum + count, 0);

	const filter = (next: RequestStatus | undefined) => navigate({ search: next ? { status: next } : {} });

	return (
		<div className="space-y-8">
			<div className="space-y-2">
				<h1 className="text-3xl font-bold tracking-tight">{tl("Accompagnement GEO", "GEO services")}</h1>
				<p className="text-muted-foreground">
					{tl(
						"Les demandes de devis du site vitrine et des clients, puis le suivi de chaque mission : livrables, validations, publications.",
						"Quote requests from the public site and customers, then every mission: deliverables, approvals, publications.",
					)}
				</p>
			</div>

			<div className="flex flex-wrap gap-2">
				<Button size="sm" variant={status ? "outline" : "default"} onClick={() => filter(undefined)}>
					{tl("Toutes", "All")} ({total})
				</Button>
				{REQUEST_STATUSES.map((value) => (
					<Button
						key={value}
						size="sm"
						variant={status === value ? "default" : "outline"}
						onClick={() => filter(value)}
					>
						{requestStatusLabel(value)} ({data?.counts[value] ?? 0})
					</Button>
				))}
			</div>

			<Card>
				<CardContent className="pt-6">
					{isPending ? (
						<Skeleton className="h-64 w-full" />
					) : error ? (
						<p className="text-sm text-destructive">{error.message}</p>
					) : !data.missions.length ? (
						<p className="py-8 text-center text-sm text-muted-foreground">
							{tl(
								"Aucune mission. Les demandes arrivent depuis /accompagnement-geo et depuis l’application.",
								"No missions. Requests come from /accompagnement-geo and from the app.",
							)}
						</p>
					) : (
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{tl("Client", "Customer")}</TableHead>
									<TableHead>{tl("Offre", "Offer")}</TableHead>
									<TableHead>{tl("Statut", "Status")}</TableHead>
									<TableHead>{tl("Livrables", "Deliverables")}</TableHead>
									<TableHead>{tl("Origine", "Source")}</TableHead>
									<TableHead>{tl("Mise à jour", "Updated")}</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{data.missions.map((mission) => (
									<TableRow key={mission.id}>
										<TableCell>
											<Link
												to="/admin/services/$id"
												params={{ id: mission.id }}
												className="font-medium hover:underline"
											>
												{mission.company || mission.brandName || mission.contactEmail}
											</Link>
											<p className="text-xs text-muted-foreground">{mission.contactEmail}</p>
										</TableCell>
										<TableCell>{offerName(mission.offer)}</TableCell>
										<TableCell>
											<StatusPill status={mission.status} kind="request" />
										</TableCell>
										<TableCell>
											{mission.published}/{mission.deliverables}
											{mission.awaitingClient > 0 && (
												<Badge variant="outline" className="ml-2 border-amber-300 text-amber-900">
													{mission.awaitingClient} {tl("chez le client", "with customer")}
												</Badge>
											)}
										</TableCell>
										<TableCell>
											<Badge variant="secondary">
												{mission.source === "site" ? tl("Site vitrine", "Public site") : tl("Application", "App")}
											</Badge>
										</TableCell>
										<TableCell className="text-sm text-muted-foreground">
											{formatDate(mission.updatedAt, true)}
										</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					)}
				</CardContent>
			</Card>
		</div>
	);
}
