/**
 * Sharing and reports for one brand: read-only dashboard links for the client,
 * the scheduled report e-mail, and a data feed for Google Sheets and Looker
 * Studio. Per brand, because an agency runs one brand per client.
 */

import { IconPalette } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { PageHeader } from "@/components/page-header";
import { DeliveriesCard } from "@/components/sharing/deliveries-card";
import { FeedHelp } from "@/components/sharing/feed-help";
import { ReportScheduleCard } from "@/components/sharing/report-schedule-card";
import { ShareLinksCard } from "@/components/sharing/share-links-card";
import { useBrandId } from "@/hooks/use-brand-id";
import { useOrganization } from "@/hooks/use-organizations";
import { pageHead } from "@/lib/route-head";
import { getSharingSettingsFn } from "@/server/sharing-fn";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/sharing")({
	staticData: { crumb: "Partage et rapports" },
	head: pageHead({
		title: "Partage et rapports",
		description: "Tableau de bord partagé, rapport automatique et flux de données pour vos clients.",
	}),
	component: SharingPage,
});

function UpgradeCard({ orgSlug }: { orgSlug: string }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>
					{tl("Inclus dans les offres Pro, Business et Agency", "Included in the Pro, Business and Agency Plans")}
				</CardTitle>
				<CardDescription>
					{tl(
						"Partagez un tableau de bord en lecture seule avec vos clients, envoyez-leur le rapport chaque mois sans y penser et branchez vos chiffres à Google Sheets ou Looker Studio.",
						"Share a read-only dashboard with your clients, send them the report every month without thinking about it, and plug your figures into Google Sheets or Looker Studio.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Link to="/app/org/$org/settings/billing" params={{ org: orgSlug }} className={buttonVariants()}>
					{tl("Voir les offres", "See Plans")}
				</Link>
			</CardContent>
		</Card>
	);
}

function SharingPage() {
	const brandId = useBrandId();
	const organization = useOrganization();
	const queryClient = useQueryClient();
	const queryKey = ["sharing-settings", brandId];
	const settings = useQuery({ queryKey, queryFn: () => getSharingSettingsFn({ data: { brandId } }) });
	const refresh = () => void queryClient.invalidateQueries({ queryKey });
	const data = settings.data;

	return (
		<PageHeader
			title="Partage et rapports"
			subtitle={tl(
				"Donnez à vos clients un accès à leurs chiffres, sans compte à créer.",
				"Give your clients access to their figures, with no account to create.",
			)}
		>
			{settings.isError && (
				<p role="alert" className="text-sm text-destructive">
					{settings.error instanceof Error ? settings.error.message : tl("Chargement impossible.", "Couldn’t load.")}
				</p>
			)}
			{!data && !settings.isError && <Skeleton className="h-64 w-full" />}
			{data && !data.allowed && <UpgradeCard orgSlug={organization.slug} />}
			{data?.allowed && (
				<div className="space-y-6">
					<ShareLinksCard
						brandId={brandId}
						kind="dashboard"
						links={data.links}
						onChanged={refresh}
						canManage={data.canManage}
						title={tl("Tableau de bord partagé", "Shared Dashboard")}
						description={tl(
							"Un lien en lecture seule vers la visibilité de cette marque, à vos couleurs : évolution, part de voix, sources citées, ton des réponses et extraits récents. Votre client choisit la période. Aucune autre marque n’est visible.",
							"A read-only link to this brand’s visibility, in your colors: trend, share of voice, cited sources, tone of answers and recent excerpts. Your client picks the period. No other brand is visible.",
						)}
					/>
					<ReportScheduleCard
						key={`${data.schedule.frequency}-${data.schedule.locale}-${data.schedule.recipients.join(",")}-${data.schedule.enabled}`}
						brandId={brandId}
						schedule={data.schedule}
						emailConfigured={data.emailConfigured}
						canManage={data.canManage}
						onSaved={refresh}
					/>
					<DeliveriesCard deliveries={data.deliveries} />
					<ShareLinksCard
						brandId={brandId}
						kind="feed"
						links={data.links}
						onChanged={refresh}
						canManage={data.canManage}
						title={tl("Flux de données (Google Sheets, Looker Studio)", "Data Feed (Google Sheets, Looker Studio)")}
						description={tl(
							"Une adresse qui renvoie les chiffres quotidiens de la marque par modèle IA, en CSV ou JSON, pour vos propres tableaux de bord.",
							"An address that returns the brand’s daily figures per AI model, as CSV or JSON, for your own dashboards.",
						)}
					>
						<FeedHelp />
					</ShareLinksCard>
					<div className="flex flex-wrap gap-3 text-sm text-muted-foreground">
						<IconPalette className="size-4" aria-hidden />
						<span>
							{tl(
								"Le logo, la couleur et les coordonnées viennent de la marque blanche de l’organisation.",
								"The logo, color and contact details come from the organization’s white-label settings.",
							)}{" "}
							<Link to="/app/org/$org/settings/white-label" params={{ org: organization.slug }} className="underline">
								{tl("Modifier la marque blanche", "Edit White-Label")}
							</Link>
						</span>
					</div>
				</div>
			)}
		</PageHeader>
	);
}
