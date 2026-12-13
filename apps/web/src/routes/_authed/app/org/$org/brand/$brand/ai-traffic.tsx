/**
 * AI traffic, in three tabs: what the continuous collection gathered (AI
 * crawlers, visits from AI assistants, the conversions they bring, GA4), how to
 * install it, and the one-off analysis of access logs in the browser.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs";
import { type ReactNode, useState } from "react";
import { LiveTab } from "@/components/ai-traffic/live-tab";
import { LogAnalysisTab } from "@/components/ai-traffic/log-analysis";
import { SetupTab } from "@/components/ai-traffic/setup-tab";
import { PageHeader } from "@/components/page-header";
import { useBrandId } from "@/hooks/use-brand-id";
import { DEFAULT_AI_TRAFFIC_DAYS } from "@/lib/ai-traffic-windows";
import { pageHead } from "@/lib/route-head";
import { type AiTrafficView, getAiTrafficFn } from "@/server/ai-traffic-fn";

const TABS = ["live", "setup", "logs"] as const;
type Tab = (typeof TABS)[number];

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/ai-traffic")({
	staticData: { crumb: "Trafic IA" },
	validateSearch: (search: Record<string, unknown>): { tab?: Tab } => ({
		tab: TABS.includes(search.tab as Tab) ? (search.tab as Tab) : undefined,
	}),
	head: pageHead({
		description: "Les robots IA qui lisent votre site et les visiteurs envoyés par les assistants IA.",
	}),
	component: AiTrafficPage,
});

function Loaded({
	isPending,
	error,
	data,
	children,
}: {
	isPending: boolean;
	error: Error | null;
	data: AiTrafficView | undefined;
	children: (data: AiTrafficView) => ReactNode;
}) {
	if (isPending) return <Skeleton className="h-96 w-full" />;
	if (error || !data) return <p className="text-sm text-destructive">{error?.message}</p>;
	return children(data);
}

function AiTrafficPage() {
	const brandId = useBrandId();
	const [days, setDays] = useState<number>(DEFAULT_AI_TRAFFIC_DAYS);
	const queryClient = useQueryClient();
	const queryKey = ["ai-traffic", brandId, days];
	const { data, isPending, error } = useQuery({
		queryKey,
		queryFn: () => getAiTrafficFn({ data: { brandId, days } }),
		placeholderData: (previous) => previous,
	});
	const refresh = () => queryClient.invalidateQueries({ queryKey: ["ai-traffic", brandId] });
	const navigate = Route.useNavigate();
	const search = Route.useSearch();
	const hasData = Boolean(data?.setup.lastEventAt);
	// Until something has been received, the useful first stop is the installation.
	const tab: Tab = search.tab ?? (data && !hasData ? "setup" : "live");
	const setTab = (next: Tab) => navigate({ search: { tab: next }, replace: true });

	return (
		<PageHeader
			title="Trafic IA"
			subtitle="Les robots IA qui lisent votre site et les visiteurs envoyés par les assistants IA."
			infoContent={tl(
				"Suivi continu de plus de 40 robots et agents IA (ChatGPT, Claude, Perplexity, Gemini, Copilot, Meta AI, Mistral…), vérifiés par leur signature, leurs adresses IP publiées ou leur DNS, des pages en erreur ou bloquées pour eux, et des visites et conversions venues des assistants IA.",
				"Continuous tracking of more than 40 AI crawlers and agents (ChatGPT, Claude, Perplexity, Gemini, Copilot, Meta AI, Mistral…), verified by their signature, published IP addresses or DNS, of pages failing or blocked for them, and of visits and conversions coming from AI assistants.",
			)}
		>
			<Tabs value={tab} onValueChange={(value) => setTab(value as Tab)} className="gap-4">
				<TabsList className="max-w-full overflow-x-auto">
					<TabsTrigger value="live">{tl("En continu", "Live")}</TabsTrigger>
					<TabsTrigger value="setup">{tl("Installation", "Installation")}</TabsTrigger>
					<TabsTrigger value="logs">{tl("Analyse de journaux", "Log Analysis")}</TabsTrigger>
				</TabsList>
				<TabsContent value="live">
					<Loaded isPending={isPending} error={error} data={data}>
						{(view) => (
							<LiveTab
								live={view.live}
								alerts={view.alerts}
								robots={view.robots}
								recommendations={view.recommendations}
								days={days}
								onDaysChange={setDays}
								hasData={hasData}
								onSetup={() => setTab("setup")}
							/>
						)}
					</Loaded>
				</TabsContent>
				<TabsContent value="setup">
					<Loaded isPending={isPending} error={error} data={data}>
						{(view) => <SetupTab brandId={brandId} setup={view.setup} onChanged={refresh} />}
					</Loaded>
				</TabsContent>
				<TabsContent value="logs">
					<LogAnalysisTab />
				</TabsContent>
			</Tabs>
		</PageHeader>
	);
}
