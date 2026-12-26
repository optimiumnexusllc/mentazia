/**
 * Référencement: the search-engine side of GEO, in four tabs. Indexing (every page
 * of the sitemap, Google and Bing), Positions (any keyword, any market, with AI
 * Overviews), Links (pages AI cites, the web's link index, Bing) and Connections
 * (IndexNow, Search Console, Bing Webmaster Tools). AI answers draw on these indexes.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs";
import { PageHeader } from "@/components/page-header";
import { CoverageTab } from "@/components/search-engines/coverage-tab";
import { BingCard, GoogleCard } from "@/components/search-engines/engine-cards";
import { IndexNowCard } from "@/components/search-engines/indexnow-card";
import { LinksTab } from "@/components/search-engines/links-tab";
import { RanksTab } from "@/components/search-engines/ranks-tab";
import { SiteVerificationCard } from "@/components/search-engines/site-verification-card";
import { useBrandId } from "@/hooks/use-brand-id";
import { pageHead } from "@/lib/route-head";
import { getSearchEnginesFn } from "@/server/search-engines-fn";

const TABS = ["indexing", "positions", "links", "connections"] as const;
type Tab = (typeof TABS)[number];

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/search-engines")({
	staticData: { crumb: "Référencement" },
	validateSearch: (search: Record<string, unknown>): { tab?: Tab } => ({
		tab: TABS.includes(search.tab as Tab) ? (search.tab as Tab) : undefined,
	}),
	head: pageHead({
		description:
			"Indexation de tout le site, positions sur vos mots-clés, liens entrants, IndexNow, Search Console et Bing.",
	}),
	component: SearchEnginesPage,
});

function SearchEnginesPage() {
	const brandId = useBrandId();
	const { org, brand } = Route.useParams();
	const queryClient = useQueryClient();
	const queryKey = ["search-engines", brandId];
	const { data, isPending, error } = useQuery({ queryKey, queryFn: () => getSearchEnginesFn({ data: { brandId } }) });
	const refresh = () => queryClient.invalidateQueries({ queryKey });
	const navigate = Route.useNavigate();
	const search = Route.useSearch();
	const linked = Boolean(data?.google.property || data?.bing.keyHint);
	// Until an engine is linked, the useful first stop is the connections tab.
	const tab: Tab = search.tab ?? (data && !linked ? "connections" : "indexing");
	const setTab = (next: Tab) => navigate({ search: { tab: next }, replace: true });

	return (
		<PageHeader
			title="Référencement"
			subtitle="Le socle SEO du GEO : vos pages sont-elles indexées, à quelle position, et qui fait un lien vers vous ?"
			infoContent={tl(
				"Google AI Overviews s’appuie sur l’index de Google, ChatGPT et Copilot largement sur celui de Bing. Une page absente de ces index a peu de chances d’être citée par les IA.",
				"Google AI Overviews relies on Google’s index; ChatGPT and Copilot largely on Bing’s. A page missing from these indexes is unlikely to be cited by AI.",
			)}
		>
			{isPending ? (
				<Skeleton className="h-96 w-full" />
			) : error ? (
				<p className="text-sm text-destructive">{error.message}</p>
			) : (
				<Tabs value={tab} onValueChange={(value) => setTab(value as Tab)} className="gap-4">
					<TabsList className="max-w-full justify-start overflow-x-auto">
						<TabsTrigger value="indexing">{tl("Indexation", "Indexing")}</TabsTrigger>
						<TabsTrigger value="positions">{tl("Positions", "Positions")}</TabsTrigger>
						<TabsTrigger value="links">{tl("Liens", "Links")}</TabsTrigger>
						<TabsTrigger value="connections">{tl("Connexions", "Connections")}</TabsTrigger>
					</TabsList>
					<TabsContent value="indexing">
						<CoverageTab brandId={brandId} />
					</TabsContent>
					<TabsContent value="positions">
						<RanksTab brandId={brandId} />
					</TabsContent>
					<TabsContent value="links">
						<LinksTab brandId={brandId} />
					</TabsContent>
					<TabsContent value="connections" className="space-y-6">
						<IndexNowCard brandId={brandId} view={data.indexnow} canManage={data.canManage} onChanged={refresh} />
						<SiteVerificationCard brandId={brandId} onVerified={refresh} />
						<GoogleCard brandId={brandId} view={data.google} canManage={data.canManage} onChanged={refresh} />
						<BingCard brandId={brandId} view={data.bing} canManage={data.canManage} onChanged={refresh} />
						<p className="text-sm text-muted-foreground">
							{tl(
								"La vitesse, les liens cassés, la balise canonical et hreflang sont vérifiés dans l’",
								"Speed, broken links, canonical and hreflang are checked in the ",
							)}
							<Link
								to="/app/org/$org/brand/$brand/site-audit"
								params={{ org, brand }}
								className="underline underline-offset-4"
							>
								{tl("audit technique", "site audit")}
							</Link>
							{data.pageSpeedConfigured
								? "."
								: tl(
										" (la vitesse demande une clé PageSpeed côté serveur).",
										" (speed needs a PageSpeed key on the server).",
									)}
						</p>
					</TabsContent>
				</Tabs>
			)}
		</PageHeader>
	);
}
