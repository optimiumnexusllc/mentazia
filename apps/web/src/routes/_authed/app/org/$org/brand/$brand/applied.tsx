/**
 * "Appliqué sur votre site": how Mentazia reaches the brand's site (the
 * WordPress extension, hosted files, by hand) and the full log of what was
 * applied, undone and checked.
 */

import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { ApplyHistory } from "@/components/apply/apply-history";
import { HostedChannelCard, WordPressChannelCard } from "@/components/apply/channel-cards";
import { SiteConnections } from "@/components/connectors/site-connections";
import { EdgeChannelCard } from "@/components/edge/channel-card";
import { PageHeader } from "@/components/page-header";
import { useBrandId } from "@/hooks/use-brand-id";
import { pageHead } from "@/lib/route-head";
import { getApplyChannelsFn } from "@/server/apply-fn";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/applied")({
	staticData: { crumb: "Appliqué sur votre site" },
	head: pageHead({
		description: "Les modifications appliquées sur votre site, leur vérification et leur annulation.",
	}),
	component: AppliedPage,
});

function AppliedPage() {
	const brandId = useBrandId();
	const { org, brand } = Route.useParams();
	const { data, isPending, error } = useQuery({
		queryKey: ["apply-channels", brandId],
		queryFn: () => getApplyChannelsFn({ data: { brandId } }),
	});

	return (
		<PageHeader
			title="Appliqué sur votre site"
			subtitle="Ce que Mentazia a mis en place sur votre site, comment le vérifier et l’annuler."
			infoContent={tl(
				"Rien n’est envoyé sans l’accord d’un administrateur, ni avant que la propriété du site soit vérifiée. Chaque modification garde ce qu’elle a remplacé et peut être annulée.",
				"Nothing is sent without an admin’s go-ahead, nor before the site’s ownership is verified. Each change keeps what it replaced and can be undone.",
			)}
		>
			<div className="space-y-6">
				{isPending && <Skeleton className="h-48 w-full" />}
				{error && <p className="text-sm text-destructive">{error.message}</p>}
				{data && !data.verified && (
					<p className="rounded-lg border p-3 text-sm">
						{tl(
							"Pour appliquer automatiquement, vérifiez d’abord que le site vous appartient : ",
							"To apply automatically, first verify that you own the site: ",
						)}
						<Link
							to="/app/org/$org/brand/$brand/search-engines"
							params={{ org, brand }}
							search={{ tab: "connections" }}
							className="underline underline-offset-4"
						>
							{tl("Référencement → Connexions", "Search engines → Connections")}
						</Link>
						.
					</p>
				)}
				{data && (
					<div className="grid gap-6 xl:grid-cols-2">
						<WordPressChannelCard brandId={brandId} channels={data} />
						<EdgeChannelCard channels={data} org={org} brand={brand} />
						<HostedChannelCard channels={data} />
					</div>
				)}
				<SiteConnections brandId={brandId} returnPath={`/app/org/${org}/brand/${brand}/applied`} />
				<Card>
					<CardHeader>
						<CardTitle>{tl("Journal", "Log")}</CardTitle>
						<CardDescription>
							{tl(
								"Chaque application, annulation et vérification : quand, quoi, par quel canal, et ce qui a changé.",
								"Every apply, undo and check: when, what, through which channel, and what changed.",
							)}
						</CardDescription>
					</CardHeader>
					<CardContent>
						<ApplyHistory brandId={brandId} />
					</CardContent>
				</Card>
			</div>
		</PageHeader>
	);
}
