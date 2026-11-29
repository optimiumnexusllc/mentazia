import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { pageHead } from "@/lib/route-head";
import { listAuditLeadsFn } from "@/server/site-audit-fn";

export const Route = createFileRoute("/_authed/admin/leads")({
	staticData: { crumb: "Leads" },
	head: pageHead({ title: "Leads", description: "Les personnes qui ont lancé l’audit GEO gratuit." }),
	component: AdminLeads,
});

function AdminLeads() {
	const { data, isPending, error } = useQuery({
		queryKey: ["admin", "audit-leads"],
		queryFn: () => listAuditLeadsFn(),
	});
	const dateLocale = getLocale() === "en" ? "en-US" : "fr-FR";

	const downloadCsv = () => {
		if (!data) return;
		const rows = [
			["kind", "email", "url", "score", "grade", "locale", "created_at"],
			...data.map((lead) => [
				lead.kind,
				lead.email,
				lead.url,
				String(lead.score),
				lead.grade,
				lead.locale,
				lead.createdAt,
			]),
		];
		const csv = rows.map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(",")).join("\n");
		const link = document.createElement("a");
		link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
		link.download = "mentazia-audit-leads.csv";
		link.click();
	};

	return (
		<div className="space-y-8">
			<div className="space-y-2">
				<h1 className="text-3xl font-bold tracking-tight">Leads</h1>
				<p className="text-muted-foreground">
					{tl(
						"Les personnes qui ont lancé l’audit GEO gratuit sur /audit.",
						"People who ran the free GEO audit on /audit.",
					)}
				</p>
			</div>
			<Card>
				<CardHeader className="flex flex-row items-start justify-between gap-4">
					<div className="space-y-1.5">
						<CardTitle>{tl("Derniers audits", "Latest audits")}</CardTitle>
						<CardDescription>
							{tl(
								"Un score faible est une porte d’entrée : proposez-leur un appel pour corriger les points bloquants.",
								"A low score is an opening: offer them a call to fix the failing items.",
							)}
						</CardDescription>
					</div>
					<button
						type="button"
						onClick={downloadCsv}
						className="text-sm font-medium text-primary hover:underline"
						disabled={!data?.length}
					>
						{tl("Exporter en CSV", "Export CSV")}
					</button>
				</CardHeader>
				<CardContent>
					{isPending ? (
						<Skeleton className="h-40 w-full" />
					) : error ? (
						<p className="text-sm text-destructive">{error.message}</p>
					) : !data?.length ? (
						<p className="py-8 text-center text-sm text-muted-foreground">
							{tl("Aucun audit pour l’instant. Partagez le lien /audit !", "No audits yet. Share the /audit link!")}
						</p>
					) : (
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{tl("Source", "Source")}</TableHead>
									<TableHead>E-mail</TableHead>
									<TableHead>{tl("Site", "Website")}</TableHead>
									<TableHead>Score</TableHead>
									<TableHead>{tl("Langue", "Language")}</TableHead>
									<TableHead>{tl("Date", "Date")}</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{data.map((lead) => (
									<TableRow key={lead.id}>
										<TableCell>
											<Badge variant="outline">{lead.kind === "ai-check" ? tl("Test IA", "AI check") : "Audit"}</Badge>
										</TableCell>
										<TableCell>
											<a href={`mailto:${lead.email}`} className="hover:underline">
												{lead.email}
											</a>
										</TableCell>
										<TableCell className="max-w-64 truncate">{lead.url}</TableCell>
										<TableCell>
											<Badge variant={lead.score < 55 ? "destructive" : "secondary"}>
												{lead.kind === "ai-check" ? `${lead.score}/100` : `${lead.score} · ${lead.grade}`}
											</Badge>
										</TableCell>
										<TableCell className="uppercase">{lead.locale}</TableCell>
										<TableCell>{new Date(lead.createdAt).toLocaleString(dateLocale)}</TableCell>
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
