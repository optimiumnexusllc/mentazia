/**
 * Contenus: what to write so AI assistants cite the brand, the drafts the content
 * agent writes, the real demand behind each prompt, and the writing settings.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs";
import { DemandTab } from "@/components/content/demand-tab";
import { DraftsTab } from "@/components/content/drafts-tab";
import { ContentSettingsTab } from "@/components/content/settings-tab";
import { SuggestionsTab } from "@/components/content/suggestions-tab";
import { PageHeader } from "@/components/page-header";
import { useBrandId } from "@/hooks/use-brand-id";
import { pageHead } from "@/lib/route-head";
import { getContentOverviewFn } from "@/server/content-fn";

const TABS = ["create", "drafts", "demand", "settings"] as const;
type Tab = (typeof TABS)[number];

interface ContentSearch {
	tab?: Tab;
	draft?: string;
}

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/content")({
	staticData: { crumb: "Contenus" },
	validateSearch: (search: Record<string, unknown>): ContentSearch => ({
		tab: TABS.includes(search.tab as Tab) ? (search.tab as Tab) : undefined,
		draft: typeof search.draft === "string" ? search.draft : undefined,
	}),
	head: pageHead({
		description: "Contenus à créer pour être cité par les IA, brouillons, demande réelle derrière vos prompts.",
	}),
	component: ContentPage,
});

function ContentPage() {
	const brandId = useBrandId();
	const queryClient = useQueryClient();
	const queryKey = ["content-overview", brandId];
	const { data, isPending, error } = useQuery({ queryKey, queryFn: () => getContentOverviewFn({ data: { brandId } }) });
	const refresh = () => queryClient.invalidateQueries({ queryKey });
	const navigate = Route.useNavigate();
	const search = Route.useSearch();
	const tab: Tab = search.tab ?? "create";
	const go = (next: ContentSearch) => navigate({ search: next, replace: true });

	return (
		<PageHeader
			title="Contenus"
			subtitle="Les pages à écrire pour être cité par les IA, rédigées avec vous, et la demande réelle derrière vos prompts."
			infoContent={tl(
				"Les brouillons sont écrits par un modèle de langage à partir de vos données et de ce que disent les IA. Ils ne contiennent ni chiffres, ni prix, ni témoignages inventés : les faits à vérifier sont listés. Relisez toujours avant de publier.",
				"Drafts are written by a language model from your data and what AI assistants say. They contain no invented figures, prices or testimonials: facts to check are listed. Always review before publishing.",
			)}
		>
			{isPending && <Skeleton className="h-96 w-full" />}
			{error && <p className="text-sm text-destructive">{error.message}</p>}
			{data && (
				<Tabs value={tab} onValueChange={(value) => go({ tab: value as Tab })} className="gap-4">
					<TabsList className="max-w-full justify-start overflow-x-auto">
						<TabsTrigger value="create">{tl("À créer", "To Create")}</TabsTrigger>
						<TabsTrigger value="drafts">{tl("Brouillons", "Drafts")}</TabsTrigger>
						<TabsTrigger value="demand">{tl("Demande", "Demand")}</TabsTrigger>
						<TabsTrigger value="settings">{tl("Réglages", "Settings")}</TabsTrigger>
					</TabsList>
					<TabsContent value="create">
						<SuggestionsTab
							brandId={brandId}
							overview={data}
							onCreated={async (id) => {
								await refresh();
								await queryClient.invalidateQueries({ queryKey: ["content-suggestions", brandId] });
								await queryClient.invalidateQueries({ queryKey: ["content-drafts", brandId] });
								go({ tab: "drafts", draft: id });
							}}
						/>
					</TabsContent>
					<TabsContent value="drafts">
						<DraftsTab
							brandId={brandId}
							overview={data}
							selected={search.draft ?? null}
							onSelect={(id) => go({ tab: "drafts", draft: id ?? undefined })}
						/>
					</TabsContent>
					<TabsContent value="demand">
						<DemandTab brandId={brandId} overview={data} />
					</TabsContent>
					<TabsContent value="settings">
						<ContentSettingsTab brandId={brandId} overview={data} onChanged={refresh} />
					</TabsContent>
				</Tabs>
			)}
		</PageHeader>
	);
}
