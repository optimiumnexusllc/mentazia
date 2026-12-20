import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { useState } from "react";
import { percent, shortDate } from "@/components/portfolio/format";
import { ProspectDetail } from "@/components/portfolio/prospect-detail";
import { ProspectForm, type ProspectFormValue } from "@/components/portfolio/prospect-form";
import { useOrganization } from "@/hooks/use-organizations";
import { pageHead } from "@/lib/route-head";
import { createProspectFn, getProspectsFn, type ProspectsView } from "@/server/portfolio-fn";

const POLL_MS = 5_000;

export const Route = createFileRoute("/_authed/app/org/$org/prospects")({
	staticData: { shell: "organization", crumb: "Prospects" },
	loader: ({ context }) => getProspectsFn({ data: { organizationId: context.organization.id } }),
	head: pageHead({
		title: "Prospects",
		description: "Audits de prospection : la visibilité IA d’un futur client, en rapport partageable à vos couleurs.",
	}),
	component: ProspectsPage,
});

type Status = ProspectsView["prospects"][number]["status"];

const STATUS_LABEL: Record<Status, () => string> = {
	pending: () => tl("En file", "Queued"),
	running: () => tl("Analyse en cours", "Analyzing"),
	completed: () => tl("Prêt", "Ready"),
	failed: () => tl("Échec", "Failed"),
	converting: () => tl("Création de la marque", "Creating the Brand"),
	converted: () => tl("Devenu client", "Now a Client"),
};

function ProspectsPage() {
	const initial = Route.useLoaderData();
	const organization = useOrganization();
	const [open, setOpen] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const query = useQuery({
		queryKey: ["prospects", organization.id],
		queryFn: () => getProspectsFn({ data: { organizationId: organization.id } }),
		initialData: initial,
		refetchInterval: (current) =>
			current.state.data?.prospects.some(
				(row) => row.status === "pending" || row.status === "running" || row.status === "converting",
			)
				? POLL_MS
				: false,
	});
	const { prospects, quota, canDelete, canShare } = query.data;

	async function create(value: ProspectFormValue): Promise<boolean> {
		setError(null);
		try {
			const created = await createProspectFn({ data: { organizationId: organization.id, ...value } });
			await query.refetch();
			setOpen(created.id);
			return true;
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : String(caught));
			return false;
		}
	}

	return (
		<div className="space-y-6">
			<div className="space-y-1">
				<h1 className="text-3xl font-bold">{tl("Prospects", "Prospects")}</h1>
				<p className="max-w-3xl text-muted-foreground">
					{tl(
						"Avant de signer un client, montrez-lui ce que les IA disent de lui et de ses concurrents. L’audit pose une dizaine de questions une seule fois, sur quatre moteurs au plus ; il n’utilise aucune marque de votre offre.",
						"Before signing a client, show them what AI assistants say about them and their competitors. The audit asks about ten questions once, on up to four engines; it uses none of your plan's brands.",
					)}
				</p>
			</div>

			<Card>
				<CardHeader>
					<CardTitle>{tl("Nouvel audit", "New Audit")}</CardTitle>
					<CardDescription>
						{quota.limit === 0
							? tl(
									"Les audits de prospection sont inclus dans les offres Pro (3 par mois), Business (10) et Agency (30).",
									"Pitch audits are included in the Pro (3 a month), Business (10) and Agency (30) plans.",
								)
							: tl(
									`${quota.remaining} audit(s) restant(s) ce mois-ci sur ${quota.limit} ; le compteur repart le ${shortDate(quota.resetsAt)}. Un audit en échec est rendu.`,
									`${quota.remaining} of ${quota.limit} audits left this month; the count restarts on ${shortDate(quota.resetsAt)}. A failed audit is given back.`,
								)}
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-4">
					{error && (
						<Alert variant="destructive">
							<AlertDescription>{error}</AlertDescription>
						</Alert>
					)}
					<ProspectForm disabled={quota.remaining === 0} onSubmit={create} />
				</CardContent>
			</Card>

			<section className="space-y-3" aria-labelledby="prospects-list">
				<h2 id="prospects-list" className="text-lg font-semibold">
					{tl("Audits", "Audits")}
				</h2>
				{prospects.length === 0 ? (
					<p className="rounded-md border p-6 text-center text-sm text-muted-foreground">
						{tl(
							"Aucun audit pour l’instant : lancez le premier ci-dessus.",
							"No audit yet: start the first one above.",
						)}
					</p>
				) : (
					<ul className="divide-y rounded-md border">
						{prospects.map((row) => (
							<li key={row.id} className="space-y-4 p-4">
								<div className="flex flex-wrap items-center justify-between gap-3">
									<div className="min-w-0">
										<p className="font-medium">{row.name}</p>
										<p className="truncate text-sm text-muted-foreground">
											{row.website} · {shortDate(row.createdAt)}
										</p>
										{row.status === "failed" && row.error && <p className="text-sm text-destructive">{row.error}</p>}
									</div>
									<div className="flex items-center gap-3">
										{row.answers > 0 && (
											<span className="text-sm tabular-nums">
												{tl(`Visibilité ${percent(row.visibility)}`, `Visibility ${percent(row.visibility)}`)}
											</span>
										)}
										<Badge variant={row.status === "failed" ? "destructive" : "secondary"}>
											{STATUS_LABEL[row.status]()}
										</Badge>
										{row.status !== "pending" && row.status !== "running" && (
											<Button
												type="button"
												variant="outline"
												size="sm"
												aria-expanded={open === row.id}
												onClick={() => setOpen(open === row.id ? null : row.id)}
											>
												{open === row.id ? tl("Fermer", "Close") : tl("Ouvrir", "Open")}
											</Button>
										)}
									</div>
								</div>
								{open === row.id && (
									<ProspectDetail
										organization={organization}
										prospectId={row.id}
										canDelete={canDelete}
										canShare={canShare}
										onChanged={() => query.refetch()}
									/>
								)}
							</li>
						))}
					</ul>
				)}
			</section>
		</div>
	);
}
