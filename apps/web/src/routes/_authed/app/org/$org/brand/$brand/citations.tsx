import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { extractDomain } from "@workspace/lib/citations/domain-categories";
import { Card, CardContent, CardHeader } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { useMemo } from "react";
import { CitationsDisplay } from "@/components/citations-display";
import { ALL_MODELS_VALUE } from "@/components/filter-bar";
import { FilteredListShell } from "@/components/filtered-list-shell";
import { PageHeader } from "@/components/page-header";
import { useBrandId } from "@/hooks/use-brand-id";
import { brandKeys, useBrand } from "@/hooks/use-brands";
import { citationKeys, useCitations } from "@/hooks/use-citations";
import { dashboardKeys } from "@/hooks/use-dashboard-summary";
import { useListFilters } from "@/hooks/use-list-filters";
import { useBrandParams } from "@/hooks/use-route-params";
import { pageHead } from "@/lib/route-head";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/citations")({
	staticData: { crumb: "Citations" },
	head: pageHead({ description: "Découvrez les sources que les IA citent en réponse à vos prompts." }),
	component: CitationsPage,
});

function CitationsPage() {
	const brandParams = useBrandParams();
	const brandId = useBrandId();
	const queryClient = useQueryClient();

	const filters = useListFilters();

	const { data: brand } = useBrand(brandId);
	const trackedTargets = brand?.trackedTargets ?? [];

	const modelParam = filters.model === ALL_MODELS_VALUE ? undefined : filters.model;
	const citationFilters = {
		lookback: filters.lookback,
		tags: filters.tags.length > 0 ? filters.tags : undefined,
		model: modelParam,
	};
	const { data: citationData, isLoading, error: citationsError } = useCitations(brandId, citationFilters);
	const tagsKey = filters.tags.join(",");
	const competitors = citationData?.competitors;
	const flowSource = useMemo(
		() => ({
			brandId,
			filters: { lookback: filters.lookback, tags: tagsKey ? tagsKey.split(",") : undefined, model: modelParam },
			brandDomains: [brand?.website ?? "", ...(brand?.additionalDomains ?? [])].map(extractDomain).filter(Boolean),
			competitorDomains: (competitors ?? []).flatMap((c) => c.domains.map(extractDomain)),
			modelOrder: [...new Set((brand?.trackedTargets ?? []).map((target) => target.model))],
		}),
		[brandId, filters.lookback, tagsKey, modelParam, brand, competitors],
	);

	const infoContent = (
		<>
			<p className="mb-2">
				Les citations sont les liens et sources que les modèles IA incluent dans leurs réponses à vos prompts. Elles
				montrent quels sites l’IA juge fiables ou pertinents sur vos sujets.
			</p>
			<p>
				<strong>Concurrent</strong> les domaines sont uniquement ceux que vous avez ajoutés à votre{" "}
				<Link to="/app/org/$org/brand/$brand/settings/competitors" params={brandParams} className="underline">
					liste de concurrents suivis
				</Link>
				. Les autres domaines apparaissent dans leur catégorie détectée (Google, réseaux sociaux, institutionnel ou
				autre).
			</p>
		</>
	);

	const showFullSkeleton = isLoading && !citationData;

	return (
		<PageHeader
			title="Citations"
			subtitle="Découvrez les sources que les IA citent pour répondre à vos prompts."
			infoContent={infoContent}
		>
			<FilteredListShell
				filters={filters}
				availableTags={citationData?.availableTags || []}
				trackedTargets={trackedTargets}
				showModelSelector
				isLoading={showFullSkeleton}
				loadingState={
					<Card>
						<CardHeader>
							<Skeleton className="h-6 w-48" />
						</CardHeader>
						<CardContent>
							<div className="space-y-4">
								<Skeleton className="h-4 w-3/4" />
								<Skeleton className="h-4 w-1/2" />
								<Skeleton className="h-4 w-2/3" />
							</div>
						</CardContent>
					</Card>
				}
				isError={Boolean(citationsError) || !citationData}
				errorState={
					<Card>
						<CardContent className="pt-6">
							<div className="text-red-600 text-sm bg-red-50 p-3 rounded-md">
								Impossible de charger les citations. Veuillez réessayer.
							</div>
						</CardContent>
					</Card>
				}
				totalCount={citationData?.totalCitations}
				noMatchesTitle="Aucune citation pour ces filtres."
				noMatchesDescription="Essayez de modifier vos filtres ou la période."
				emptyState={
					<Card>
						<CardContent className="pt-6">
							<div className="text-muted-foreground text-center py-8">
								Aucune citation trouvée. Les citations ne sont disponibles que pour les prompts analysés avec la
								recherche web activée.
							</div>
						</CardContent>
					</Card>
				}
			>
				{citationData && (
					<CitationsDisplay
						citationData={citationData}
						brandId={brandId}
						brandName={brand?.name}
						showStats={true}
						maxDomains={10}
						maxUrls={20}
						days={citationData.days}
						listSource={{ brandId, filters: citationFilters }}
						flowSource={flowSource}
						onCompetitorAdded={() => {
							queryClient.invalidateQueries({ queryKey: citationKeys.all });
							queryClient.invalidateQueries({ queryKey: dashboardKeys.all });
							queryClient.invalidateQueries({ queryKey: brandKeys.competitors(brandId) });
							queryClient.invalidateQueries({ queryKey: brandKeys.detail(brandId) });
						}}
					/>
				)}
			</FilteredListShell>
		</PageHeader>
	);
}
