/**
 * Technical GEO audit of the brand's own website: whether AI crawlers may read it,
 * whether its text exists without JavaScript, and the signals answer engines use to
 * understand and cite it. Runs on demand; the server reuses a result for ten minutes.
 */

import { IconRefresh } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import type { SiteAuditResult } from "@workspace/lib/site-audit";
import { Button } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { SiteAuditReport } from "@/components/site-audit/site-audit-report";
import { WordPressCard } from "@/components/site-audit/wordpress-card";
import { useBrandId } from "@/hooks/use-brand-id";
import { pageHead } from "@/lib/route-head";
import { runBrandSiteAuditFn } from "@/server/site-audit-fn";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/site-audit")({
	staticData: { crumb: "Audit technique" },
	head: pageHead({ description: "Vérifiez que les IA peuvent lire et citer votre site." }),
	component: SiteAuditPage,
});

function SiteAuditPage() {
	const brandId = useBrandId();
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
		<PageHeader
			title="Audit technique"
			subtitle="Vérifiez que les IA peuvent lire et citer votre site."
			infoContent={tl(
				"Contrôle les robots IA autorisés par robots.txt, le contenu lisible sans JavaScript, le sitemap, llms.txt, les données structurées et les balises clés de la page d’accueil.",
				"Checks which AI crawlers robots.txt allows, content readable without JavaScript, the sitemap, llms.txt, structured data and the homepage’s key tags.",
			)}
		>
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
		</PageHeader>
	);
}
