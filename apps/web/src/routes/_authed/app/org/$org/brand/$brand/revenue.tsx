/**
 * AI revenue: the sales AI assistants bring, from visibility to orders and revenue, with ROI. Three tabs:
 * overview, connections (Shopify, WooCommerce, GA4) and costs and report.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { EmptyRevenue, OverviewTab } from "@/components/revenue/overview-tab";
import { SettingsTab } from "@/components/revenue/settings-tab";
import { SourcesTab } from "@/components/revenue/sources-tab";
import { useBrandId } from "@/hooks/use-brand-id";
import { DEFAULT_REVENUE_WINDOW, REVENUE_WINDOWS, type RevenueWindow } from "@/lib/revenue-windows";
import { pageHead } from "@/lib/route-head";
import { getRevenueFn, type RevenuePageData } from "@/server/revenue-fn";

const TABS = ["overview", "sources", "settings"] as const;
type Tab = (typeof TABS)[number];

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/revenue")({
	staticData: { crumb: "Revenus IA" },
	validateSearch: (search: Record<string, unknown>): { tab?: Tab } => ({
		tab: TABS.includes(search.tab as Tab) ? (search.tab as Tab) : undefined,
	}),
	head: pageHead({
		description:
			"Le chiffre d’affaires que les assistants IA vous apportent, de la visibilité à la commande, et le ROI.",
	}),
	component: RevenuePage,
});

function WindowPicker({ days, onChange }: { days: RevenueWindow; onChange: (days: RevenueWindow) => void }) {
	return (
		<fieldset className="flex items-center gap-1">
			<legend className="sr-only">{tl("Période", "Period")}</legend>
			{REVENUE_WINDOWS.map((n) => (
				<Button
					key={n}
					size="sm"
					variant={n === days ? "default" : "outline"}
					aria-pressed={n === days}
					onClick={() => onChange(n)}
				>
					{tl(`${n} jours`, `${n} Days`)}
				</Button>
			))}
		</fieldset>
	);
}

function hasAnything(data: RevenuePageData): boolean {
	const { view } = data;
	const sources = view.sources;
	return (
		view.current.lastClick.orders + view.previous.lastClick.orders + view.current.firstTouch.orders > 0 ||
		view.funnel.some((row) => row.visits > 0) ||
		Boolean(sources.shopify.lastAt || sources.woocommerce.lastAt || sources.ga4.lastAt)
	);
}

function RevenuePage() {
	const brandId = useBrandId();
	const { org, brand } = Route.useParams();
	const [days, setDays] = useState<RevenueWindow>(DEFAULT_REVENUE_WINDOW);
	const queryClient = useQueryClient();
	const { data, isPending, error } = useQuery({
		queryKey: ["revenue", brandId, days],
		queryFn: () => getRevenueFn({ data: { brandId, days } }),
		placeholderData: (previous) => previous,
	});
	const refresh = () => queryClient.invalidateQueries({ queryKey: ["revenue", brandId] });
	const navigate = Route.useNavigate();
	const search = Route.useSearch();
	const tab: Tab = search.tab ?? (data && !hasAnything(data) ? "sources" : "overview");
	const setTab = (next: Tab) => navigate({ search: { tab: next }, replace: true });

	return (
		<PageHeader
			title="Revenus IA"
			subtitle="Ce que les assistants IA vous rapportent : de la visibilité aux commandes, au chiffre d’affaires et au ROI."
			infoContent={tl(
				"Commandes réelles attribuées à ChatGPT, Perplexity, Gemini, Copilot, Claude… via Shopify, WooCommerce et GA4, dédupliquées entre sources, converties avec des taux datés, comparées à la période précédente et à vos coûts. Les estimations sont signalées comme telles.",
				"Real orders credited to ChatGPT, Perplexity, Gemini, Copilot, Claude… through Shopify, WooCommerce and GA4, deduplicated across sources, converted with dated rates, compared with the previous period and your costs. Estimates are marked as such.",
			)}
		>
			{isPending && <Skeleton className="h-96 w-full" />}
			{!isPending && (error || !data) && <p className="text-sm text-destructive">{error?.message}</p>}
			{data && (
				<Tabs value={tab} onValueChange={(value) => setTab(value as Tab)} className="gap-4">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<TabsList className="max-w-full justify-start overflow-x-auto">
							<TabsTrigger value="overview">{tl("Vue d’ensemble", "Overview")}</TabsTrigger>
							<TabsTrigger value="sources">{tl("Connexions", "Connections")}</TabsTrigger>
							<TabsTrigger value="settings">{tl("Coûts et rapport", "Costs and Report")}</TabsTrigger>
						</TabsList>
						{tab === "overview" && <WindowPicker days={days} onChange={setDays} />}
					</div>
					<TabsContent value="overview">
						{hasAnything(data) ? <OverviewTab view={data.view} /> : <EmptyRevenue onSetup={() => setTab("sources")} />}
					</TabsContent>
					<TabsContent value="sources">
						<SourcesTab
							brandId={brandId}
							org={org}
							brand={brand}
							setup={data.setup}
							view={data.view}
							onChanged={refresh}
						/>
					</TabsContent>
					<TabsContent value="settings">
						<SettingsTab
							brandId={brandId}
							setup={data.setup}
							costs={data.costs}
							manualRates={data.manualRates}
							onChanged={refresh}
						/>
					</TabsContent>
				</Tabs>
			)}
		</PageHeader>
	);
}
