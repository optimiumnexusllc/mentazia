/**
 * "Edge IA": an interceptor on the brand's CDN or web server serves AI agents
 * the approved Markdown version of its pages and applies Kit GEO items on any
 * site, with the installation test, the pages to review and what was served.
 */

import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { EdgeInstallCard } from "@/components/edge/install-card";
import { EdgePagesCard } from "@/components/edge/pages-card";
import { EdgePolicyCard } from "@/components/edge/policy-card";
import { EdgeStatsCard } from "@/components/edge/stats-card";
import { PageHeader } from "@/components/page-header";
import { useBrandId } from "@/hooks/use-brand-id";
import { pageHead } from "@/lib/route-head";
import { getEdgeOverviewFn } from "@/server/edge-fn";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/edge")({
	staticData: { crumb: "Edge IA" },
	head: pageHead({
		description: "La version IA de vos pages et le Kit GEO appliqués sur n’importe quel site, depuis votre CDN.",
	}),
	component: EdgePage,
});

function EdgePage() {
	const brandId = useBrandId();
	const { org, brand } = Route.useParams();
	const { data, isPending, error } = useQuery({
		queryKey: ["edge-overview", brandId],
		queryFn: () => getEdgeOverviewFn({ data: { brandId } }),
	});

	return (
		<PageHeader
			title="Edge IA"
			subtitle="Vos pages en version IA et le Kit GEO appliqués sur n’importe quel site, depuis votre CDN ou votre serveur."
			infoContent={tl(
				"Les robots des IA lisent mal les pages chargées de scripts et de menus. Mentazia Edge leur sert une version Markdown propre de vos pages, que vous validez, et ajoute pour tous vos visiteurs les données structurées du Kit GEO.",
				"AI crawlers read pages full of scripts and menus poorly. Mentazia Edge serves them a clean Markdown version of your pages, which you approve, and adds the Kit GEO structured data for every visitor.",
			)}
		>
			<div className="space-y-6">
				{isPending && <Skeleton className="h-64 w-full" />}
				{error && <p className="text-sm text-destructive">{error.message}</p>}
				{data?.channel.state === "plan-required" && (
					<p className="rounded-lg border p-3 text-sm">
						{tl(
							"Mentazia Edge est inclus dans toutes les offres payantes. Tant que l’organisation n’en a pas, l’intercepteur laisse tout passer.",
							"Mentazia Edge is included in every paid plan. Until the organization has one, the interceptor lets everything through.",
						)}
					</p>
				)}
				{data && (
					<>
						<EdgeInstallCard brandId={brandId} overview={data} />
						<EdgePagesCard
							brandId={brandId}
							canManage={data.canManage}
							verified={data.verified}
							hasSite={Boolean(data.site)}
						/>
						<EdgeStatsCard brandId={brandId} collects={data.channel.features?.collect ?? true} />
						<p className="text-sm text-muted-foreground">
							{tl(
								"Les éléments du Kit GEO (données structurées, FAQ, titres, llms.txt, robots.txt, redirections) s’appliquent par Mentazia Edge depuis le Kit, comme avec WordPress ; le journal est sur la page ",
								"Kit GEO items (structured data, FAQ, titles, llms.txt, robots.txt, redirects) apply through Mentazia Edge from the Kit, as with WordPress; the log is on the page ",
							)}
							<Link
								to="/app/org/$org/brand/$brand/applied"
								params={{ org, brand }}
								className="underline underline-offset-4"
							>
								{tl("Appliqué sur votre site", "Applied to Your Site")}
							</Link>
							.
						</p>
						<EdgePolicyCard />
					</>
				)}
			</div>
		</PageHeader>
	);
}
