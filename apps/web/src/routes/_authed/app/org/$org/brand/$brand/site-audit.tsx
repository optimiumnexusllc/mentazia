/**
 * Technical GEO audit of the brand's own website: whether AI crawlers may read it,
 * whether its text exists without JavaScript, and the signals answer engines use to
 * understand and cite it. Runs on demand; the server reuses a result for ten minutes.
 * Three more tabs prepare the brand for AI agents: readiness score and journey
 * simulation, the hosted product feed, and the Brand MCP endpoint.
 */

import { IconRefresh } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import type { SiteAuditResult } from "@workspace/lib/site-audit";
import { Button } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs";
import { useEffect, useState } from "react";
import { FeedTab } from "@/components/agents/feed-tab";
import { McpTab } from "@/components/agents/mcp-tab";
import { ReadinessTab } from "@/components/agents/readiness-tab";
import { PageHeader } from "@/components/page-header";
import { SiteAuditReport } from "@/components/site-audit/site-audit-report";
import { WordPressCard } from "@/components/site-audit/wordpress-card";
import { useBrandId } from "@/hooks/use-brand-id";
import { pageHead } from "@/lib/route-head";
import { getAgentsPageFn, setUpAgentsFn } from "@/server/agentic-fn";
import { runBrandSiteAuditFn } from "@/server/site-audit-fn";

const TABS = ["technical", "agents", "feed", "mcp"] as const;
type Tab = (typeof TABS)[number];

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/site-audit")({
	staticData: { crumb: "Audit technique" },
	validateSearch: (search: Record<string, unknown>): { tab?: Tab } => ({
		tab: TABS.includes(search.tab as Tab) ? (search.tab as Tab) : undefined,
	}),
	head: pageHead({ description: "Vérifiez que les IA peuvent lire et citer votre site." }),
	component: SiteAuditPage,
});

function AgentsTabs({ brandId, tab }: { brandId: string; tab: Exclude<Tab, "technical"> }) {
	const queryClient = useQueryClient();
	const { data, isPending, error } = useQuery({
		queryKey: ["agents", brandId],
		queryFn: () => getAgentsPageFn({ data: { brandId } }),
		refetchOnWindowFocus: false,
	});
	const setUp = useMutation({
		mutationFn: () => setUpAgentsFn({ data: { brandId } }),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agents", brandId] }),
	});
	const shouldSetUp = Boolean(data && "needsSetup" in data && data.canSetUp);
	const { mutate: runSetUp, isIdle: setUpIdle } = setUp;
	useEffect(() => {
		if (shouldSetUp && setUpIdle) runSetUp();
	}, [shouldSetUp, setUpIdle, runSetUp]);
	if (isPending || (shouldSetUp && !setUp.isError)) return <Skeleton className="h-96 w-full" />;
	if (error) return <p className="text-sm text-destructive">{error.message}</p>;
	if (setUp.error) return <p className="text-sm text-destructive">{setUp.error.message}</p>;
	if ("needsSetup" in data) {
		return (
			<p className="text-sm text-muted-foreground">
				{tl(
					"Ces réglages n’ont pas encore été préparés par l’équipe qui gère cette marque.",
					"These settings have not been set up yet by the team managing this brand.",
				)}
			</p>
		);
	}
	if (tab === "agents") return <ReadinessTab brandId={brandId} data={data} />;
	if (tab === "feed") return <FeedTab brandId={brandId} data={data} />;
	return <McpTab brandId={brandId} data={data} />;
}

function SiteAuditPage() {
	const brandId = useBrandId();
	const navigate = Route.useNavigate();
	const tab: Tab = Route.useSearch().tab ?? "technical";
	const setTab = (next: Tab) => navigate({ search: { tab: next }, replace: true });

	return (
		<PageHeader
			title="Audit technique"
			subtitle="Vérifiez que les IA peuvent lire et citer votre site."
			infoContent={tl(
				"Contrôle les robots IA autorisés par robots.txt, le contenu lisible sans JavaScript, le sitemap, llms.txt, les données structurées et les balises clés de la page d’accueil. Les autres onglets préparent votre site aux agents IA qui achètent et réservent.",
				"Checks which AI crawlers robots.txt allows, content readable without JavaScript, the sitemap, llms.txt, structured data and the homepage’s key tags. The other tabs prepare your site for AI agents that buy and book.",
			)}
		>
			<Tabs value={tab} onValueChange={(value) => setTab(value as Tab)} className="gap-4">
				<TabsList className="max-w-full justify-start overflow-x-auto">
					<TabsTrigger value="technical">{tl("Audit technique", "Technical Audit")}</TabsTrigger>
					<TabsTrigger value="agents">{tl("Prêt pour les agents IA", "Ready for AI Agents")}</TabsTrigger>
					<TabsTrigger value="feed">{tl("Flux produits", "Product Feed")}</TabsTrigger>
					<TabsTrigger value="mcp">Brand MCP</TabsTrigger>
				</TabsList>
				<TabsContent value="technical">
					<TechnicalAudit brandId={brandId} />
				</TabsContent>
				{(["agents", "feed", "mcp"] as const).map((value) => (
					<TabsContent key={value} value={value}>
						{tab === value && <AgentsTabs brandId={brandId} tab={value} />}
					</TabsContent>
				))}
			</Tabs>
		</PageHeader>
	);
}

function TechnicalAudit({ brandId }: { brandId: string }) {
	const { org } = Route.useParams();
	const queryClient = useQueryClient();
	const [rerunning, setRerunning] = useState(false);
	const queryKey = ["site-audit", brandId];
	const { data, isLoading, error } = useQuery({
		queryKey,
		queryFn: () => runBrandSiteAuditFn({ data: { brandId, force: false } }),
		staleTime: 10 * 60_000,
		refetchOnWindowFocus: false,
		retry: false,
	});

	const rerun = async () => {
		setRerunning(true);
		try {
			const result = await runBrandSiteAuditFn({ data: { brandId, force: true } });
			queryClient.setQueryData<SiteAuditResult>(queryKey, result);
		} finally {
			setRerunning(false);
		}
	};

	return (
		<div className="space-y-6">
			<div className="flex justify-end">
				<Button variant="outline" size="sm" onClick={rerun} disabled={rerunning || isLoading}>
					<IconRefresh className={rerunning ? "animate-spin" : undefined} />
					{tl("Relancer l’audit", "Run again")}
				</Button>
			</div>
			{isLoading ? (
				<div className="space-y-4">
					<Skeleton className="h-44 w-full" />
					<Skeleton className="h-96 w-full" />
				</div>
			) : error ? (
				<div className="rounded-xl border px-6 py-10 text-center text-sm text-muted-foreground">
					{error instanceof Error ? error.message : tl("L’audit a échoué.", "The audit failed.")}
				</div>
			) : data ? (
				<SiteAuditReport result={data} />
			) : null}
			<WordPressCard brandId={brandId} org={org} />
		</div>
	);
}
