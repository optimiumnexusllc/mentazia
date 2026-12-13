/**
 * Exactitude: the wrong facts AI answers give about the brand, checked against the
 * reference sheet the customer validates, and that sheet itself.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs";
import { ErrorsTab } from "@/components/accuracy/errors-tab";
import { FactsTab } from "@/components/accuracy/facts-tab";
import { PageHeader } from "@/components/page-header";
import { useBrandId } from "@/hooks/use-brand-id";
import { pageHead } from "@/lib/route-head";
import { getAccuracyFn } from "@/server/accuracy-fn";

const TABS = ["errors", "facts"] as const;
type Tab = (typeof TABS)[number];

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/accuracy")({
	staticData: { crumb: "Exactitude" },
	validateSearch: (search: Record<string, unknown>): { tab?: Tab } => ({
		tab: TABS.includes(search.tab as Tab) ? (search.tab as Tab) : undefined,
	}),
	head: pageHead({
		description: "Repérez les informations fausses que les IA donnent sur votre marque et suivez leur correction.",
	}),
	component: AccuracyPage,
});

function AccuracyPage() {
	const brandId = useBrandId();
	const queryClient = useQueryClient();
	const queryKey = ["accuracy", brandId];
	const { data, isPending, error } = useQuery({ queryKey, queryFn: () => getAccuracyFn({ data: { brandId } }) });
	const refresh = async () => {
		await queryClient.invalidateQueries({ queryKey });
		await queryClient.invalidateQueries({ queryKey: ["accuracy-error", brandId] });
	};
	const navigate = Route.useNavigate();
	const search = Route.useSearch();
	const tab: Tab = search.tab ?? (data && data.factCount === 0 ? "facts" : "errors");
	const setTab = (next: Tab) => navigate({ search: { tab: next }, replace: true });

	return (
		<PageHeader
			title={tl("Exactitude", "Accuracy")}
			subtitle={tl(
				"Ce que les IA disent de faux sur votre marque (prix, adresse, produits, dirigeants…) et le suivi de sa correction.",
				"What AI gets wrong about your brand (prices, address, products, executives…) and how its correction is going.",
			)}
			infoContent={tl(
				"Chaque réponse d’IA qui cite votre marque est comparée à vos faits de référence. Une affirmation n’est comptée comme fausse que si elle contredit clairement votre fiche.",
				"Every AI answer that mentions your brand is compared with your reference facts. A claim counts as wrong only when it clearly contradicts your sheet.",
			)}
		>
			{isPending ? (
				<Skeleton className="h-96 w-full" />
			) : error ? (
				<p className="text-sm text-destructive">{error.message}</p>
			) : (
				<Tabs value={tab} onValueChange={(value) => setTab(value as Tab)} className="gap-4">
					<TabsList>
						<TabsTrigger value="errors">
							{tl("Erreurs", "Errors")}
							{data.open.length > 0 ? ` (${data.open.length})` : ""}
						</TabsTrigger>
						<TabsTrigger value="facts">{tl("Faits de référence", "Reference Facts")}</TabsTrigger>
					</TabsList>
					<TabsContent value="errors">
						<ErrorsTab brandId={brandId} view={data} onChanged={refresh} onEditFacts={() => setTab("facts")} />
					</TabsContent>
					<TabsContent value="facts">
						<FactsTab brandId={brandId} />
					</TabsContent>
				</Tabs>
			)}
		</PageHeader>
	);
}
