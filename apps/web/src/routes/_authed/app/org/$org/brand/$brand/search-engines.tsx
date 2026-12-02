/**
 * Référencement: the search-engine side of GEO. IndexNow tells Bing about new
 * pages, Search Console and Bing Webmaster Tools say what is really indexed and
 * where the brand ranks; AI answers draw on these same indexes.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { PageHeader } from "@/components/page-header";
import { BingCard, GoogleCard } from "@/components/search-engines/engine-cards";
import { IndexNowCard } from "@/components/search-engines/indexnow-card";
import { useBrandId } from "@/hooks/use-brand-id";
import { pageHead } from "@/lib/route-head";
import { getSearchEnginesFn } from "@/server/search-engines-fn";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/search-engines")({
	staticData: { crumb: "Référencement" },
	head: pageHead({ description: "IndexNow, Google Search Console et Bing Webmaster Tools." }),
	component: SearchEnginesPage,
});

function SearchEnginesPage() {
	const brandId = useBrandId();
	const { org, brand } = Route.useParams();
	const queryClient = useQueryClient();
	const queryKey = ["search-engines", brandId];
	const { data, isPending, error } = useQuery({ queryKey, queryFn: () => getSearchEnginesFn({ data: { brandId } }) });
	const refresh = () => queryClient.invalidateQueries({ queryKey });

	return (
		<PageHeader
			title="Référencement"
			subtitle="Le socle SEO du GEO : vos pages sont-elles indexées par Google et Bing, et à quelle position ?"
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
				<div className="space-y-6">
					<IndexNowCard brandId={brandId} view={data.indexnow} onChanged={refresh} />
					<GoogleCard brandId={brandId} view={data.google} onChanged={refresh} />
					<BingCard brandId={brandId} view={data.bing} onChanged={refresh} />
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
				</div>
			)}
		</PageHeader>
	);
}
