/**
 * Achats IA: the products AI answers recommend for the brand's tracked prompts,
 * whose products they are, where they are sold and at what price. Its own page
 * rather than a citations tab: products are recommendations, not sources.
 */

import { IconRefresh, IconShoppingCart } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { PageHeader } from "@/components/page-header";
import { formatNumber, ShoppingReport } from "@/components/shopping/shopping-report";
import { useBrandId } from "@/hooks/use-brand-id";
import { pageHead } from "@/lib/route-head";
import { getShoppingFn, refreshShoppingFn, type ShoppingView } from "@/server/shopping-fn";

const WINDOWS = ["7", "30", "90"] as const;
type Window = (typeof WINDOWS)[number];

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/shopping")({
	staticData: { crumb: "Achats IA" },
	validateSearch: (search: Record<string, unknown>): { days?: Window } => ({
		days: WINDOWS.includes(String(search.days) as Window) ? (String(search.days) as Window) : undefined,
	}),
	head: pageHead({
		description:
			"Les produits que les IA recommandent : les vôtres, ceux de vos concurrents, les marchands et les prix.",
	}),
	component: ShoppingPage,
});

function EmptyState({ view, onRefresh, busy }: { view: ShoppingView; onRefresh: () => void; busy: boolean }) {
	const analysed = view.analysedRuns > 0;
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconShoppingCart className="size-5" aria-hidden />
					{analysed
						? tl("Aucune recommandation d’achat sur cette période", "No Shopping Recommendations in This Period")
						: tl("Aucune réponse analysée pour l’instant", "No Answers Analysed Yet")}
				</CardTitle>
				<CardDescription>
					{analysed
						? tl(
								`Sur ${formatNumber(view.analysedRuns)} réponses suivies, aucune ne recommande de produit à acheter. C’est normal dans les services, le B2B ou les institutions : les IA y recommandent des entreprises, pas des produits.`,
								`Of ${formatNumber(view.analysedRuns)} tracked answers, none recommends a product to buy. That is normal for services, B2B or institutions: AI assistants recommend companies there, not products.`,
							)
						: tl(
								"Les réponses de vos prompts suivis sont lues toutes les 15 minutes pour y repérer les produits recommandés.",
								"Your tracked prompts’ answers are read every 15 minutes for the products they recommend.",
							)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-3 text-sm">
				{analysed && (
					<p>
						{tl(
							"Si vous vendez des produits, ajoutez des prompts d’intention d’achat, par exemple « meilleure cafetière à moins de 100 € » ou « où acheter un smartphone pas cher à Abidjan ».",
							"If you sell products, add buying-intent prompts, such as “best coffee maker under €100” or “where to buy a cheap smartphone in Abidjan”.",
						)}
					</p>
				)}
				<Button variant="outline" onClick={onRefresh} disabled={busy}>
					<IconRefresh className={busy ? "animate-spin" : undefined} aria-hidden />
					{tl("Analyser maintenant", "Analyse Now")}
				</Button>
			</CardContent>
		</Card>
	);
}

function Body({
	view,
	loading,
	error,
	onRefresh,
	busy,
}: {
	view: ShoppingView | undefined;
	loading: boolean;
	error: Error | null;
	onRefresh: () => void;
	busy: boolean;
}) {
	if (error) return <p className="text-sm text-destructive">{error.message}</p>;
	if (loading || !view) return <Skeleton className="h-96 w-full" />;
	if (view.runsWithProducts === 0) return <EmptyState view={view} onRefresh={onRefresh} busy={busy} />;
	return <ShoppingReport view={view} />;
}

function ShoppingPage() {
	const brandId = useBrandId();
	const navigate = Route.useNavigate();
	const search = Route.useSearch();
	const days: Window = search.days ?? "30";
	const queryClient = useQueryClient();
	const queryKey = ["shopping", brandId, days];
	const { data, isPending, error } = useQuery({
		queryKey,
		queryFn: () => getShoppingFn({ data: { brandId, days: Number(days) } }),
	});
	const refresh = useMutation({
		mutationFn: () => refreshShoppingFn({ data: { brandId } }),
		onSettled: () => queryClient.invalidateQueries({ queryKey: ["shopping", brandId] }),
	});

	return (
		<PageHeader
			title={tl("Achats IA", "AI Shopping")}
			subtitle={tl(
				"Les produits que ChatGPT, Gemini et Google recommandent sur vos prompts : les vôtres, ceux de vos concurrents, où les acheter et à quel prix.",
				"The products ChatGPT, Gemini and Google recommend on your prompts: yours, your competitors’, where to buy them and at what price.",
			)}
			infoContent={tl(
				"Lu dans les fiches produits que renvoient les fournisseurs de relevés (ChatGPT Shopping, Google AI Mode, Gemini, AI Overviews) ou, à défaut, dans le texte de la réponse, avec prudence.",
				"Read from the product cards the answer providers return (ChatGPT Shopping, Google AI Mode, Gemini, AI Overviews) or, failing that, cautiously from the answer’s text.",
			)}
		>
			<div className="mb-4 flex flex-wrap items-center justify-between gap-3">
				<Select
					items={{
						"7": tl("7 derniers jours", "Last 7 Days"),
						"30": tl("30 derniers jours", "Last 30 Days"),
						"90": tl("90 derniers jours", "Last 90 Days"),
					}}
					value={days}
					onValueChange={(value) => navigate({ search: { days: value as Window }, replace: true })}
				>
					<SelectTrigger className="w-44" aria-label={tl("Période", "Period")}>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="7">{tl("7 derniers jours", "Last 7 Days")}</SelectItem>
						<SelectItem value="30">{tl("30 derniers jours", "Last 30 Days")}</SelectItem>
						<SelectItem value="90">{tl("90 derniers jours", "Last 90 Days")}</SelectItem>
					</SelectContent>
				</Select>
				{refresh.error && (
					<p role="alert" className="text-sm text-destructive">
						{refresh.error.message}
					</p>
				)}
			</div>
			<Body view={data} loading={isPending} error={error} onRefresh={() => refresh.mutate()} busy={refresh.isPending} />
		</PageHeader>
	);
}
