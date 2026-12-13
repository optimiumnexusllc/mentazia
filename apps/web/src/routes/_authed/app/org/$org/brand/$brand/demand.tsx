/**
 * Demande IA: what the brand's market asks AI assistants (topics with estimated
 * monthly prompts and the brand's share of voice), prompts worth tracking, and
 * Google's AI Overviews and AI Mode for tracked keywords. Every volume is an estimate.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { MethodCard } from "@/components/demand/method-card";
import { PromptsCard } from "@/components/demand/prompts-card";
import { SerpCard } from "@/components/demand/serp-card";
import { TopicsCard } from "@/components/demand/topics-card";
import { PageHeader } from "@/components/page-header";
import { useBrandId } from "@/hooks/use-brand-id";
import { pageHead } from "@/lib/route-head";
import { getDemandFn } from "@/server/demand-fn";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/demand")({
	staticData: { crumb: "Demande IA" },
	head: pageHead({
		description:
			"Ce que votre marché demande aux IA : sujets, volumes estimés, part de voix, prompts à suivre et AI Overviews.",
	}),
	component: DemandPage,
});

function DemandPage() {
	const brandId = useBrandId();
	const { org, brand } = Route.useParams();
	const queryClient = useQueryClient();
	const queryKey = ["ai-demand", brandId];
	const { data, isPending, error } = useQuery({ queryKey, queryFn: () => getDemandFn({ data: { brandId } }) });
	const changed = async () => {
		await queryClient.invalidateQueries({ queryKey });
	};
	return (
		<PageHeader
			title="Demande IA"
			subtitle="Ce que votre marché demande aux IA, en quel volume estimé, et où vos concurrents prennent la place."
			infoContent={tl(
				"Les volumes sont des estimations construites à partir de plusieurs sources, avec une fourchette et un niveau de confiance. Aucune IA ne publie ses chiffres de questions.",
				"Volumes are estimates built from several sources, with a range and a confidence level. No AI publishes its question counts.",
			)}
		>
			{isPending ? (
				<Skeleton className="h-96 w-full" />
			) : error ? (
				<p className="text-sm text-destructive">{error.message}</p>
			) : (
				<div className="space-y-6">
					<MethodCard brandId={brandId} data={data} />
					<TopicsCard topics={data.topics} />
					<PromptsCard brandId={brandId} prompts={data.prompts} onChanged={changed} />
					<SerpCard serp={data.serp} org={org} brand={brand} />
				</div>
			)}
		</PageHeader>
	);
}
