/**
 * The page renders a structured opportunities report. We assemble a deterministic
 * digest of the brand's tracked citation data (per-query standing vs the leading
 * competitor over 7d + 30d, citation difficulty, where answers are sourced, and
 * per-platform visibility) and make a single structured LLM completion (no web
 * search) to turn it into categorized opportunities. The report is cached
 * server-side and regenerated only when stale — see server/opportunities.ts.
 */

import { IconClock } from "@tabler/icons-react";
import { createFileRoute } from "@tanstack/react-router";
import { intlLocale } from "@workspace/i18n";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Spinner } from "@workspace/ui/components/spinner";
import { OpportunitiesReport } from "@/components/opportunities-report";
import { PageHeader } from "@/components/page-header";
import { useBrandId } from "@/hooks/use-brand-id";
import { useOpportunities } from "@/hooks/use-opportunities";
import { pageHead } from "@/lib/route-head";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/opportunities")({
	staticData: { crumb: "Opportunités" },
	head: pageHead({ description: "Opportunités générées par IA pour obtenir plus de citations." }),
	component: OpportunitiesPage,
});

function OpportunitiesPage() {
	const brandId = useBrandId();
	const { data, isLoading, error } = useOpportunities(brandId);

	const infoContent =
		"Recommandations fondées sur vos indicateurs de visibilité et de citations. Mises à jour chaque semaine.";

	let content: React.ReactNode;
	if (isLoading) {
		content = <LoadingState />;
	} else if (error) {
		content = (
			<EmptyCard>Impossible de générer des recommandations pour le moment. Rechargez la page pour réessayer.</EmptyCard>
		);
	} else if (!data || data.reason === "insufficient-data" || !data.report) {
		content = (
			<EmptyCard>
				Il nous faut un peu plus de données avant de recommander des opportunités. Revenez quand vos prompts auront
				tourné quelques jours.
			</EmptyCard>
		);
	} else {
		content = <OpportunitiesReport report={data.report} />;
	}

	return (
		<PageHeader
			title="Opportunités"
			subtitle="Quoi créer, proposer et diffuser pour obtenir plus de citations IA, d’après vos données de réponses suivies."
			infoContent={infoContent}
		>
			<div className="space-y-6">
				{data?.report && data.lastEvaluatedAt && <LastEvaluatedAt date={data.lastEvaluatedAt} />}
				{content}
			</div>
		</PageHeader>
	);
}

function LastEvaluatedAt({ date }: { date: string }) {
	return (
		<p className="flex items-center gap-1.5 text-sm text-muted-foreground">
			<IconClock className="size-4" aria-hidden />
			Dernière analyse{" "}
			<time dateTime={date}>
				{new Date(date).toLocaleDateString(intlLocale(), { month: "long", day: "numeric", year: "numeric" })}
			</time>
		</p>
	);
}

function EmptyCard({ children }: { children: React.ReactNode }) {
	return (
		<div className="rounded-xl border border-border">
			<p className="px-6 py-10 text-center text-sm text-muted-foreground">{children}</p>
		</div>
	);
}

function LoadingState() {
	return (
		<div className="space-y-6">
			<div className="flex items-center gap-2 text-sm text-muted-foreground">
				<Spinner />
				Analyse de vos citations et rédaction de vos opportunités…
			</div>
			<div className="space-y-2">
				<Skeleton className="h-6 w-2/3" />
				<Skeleton className="h-4 w-full max-w-[70ch]" />
				<Skeleton className="h-4 w-1/2" />
			</div>
			<div className="space-y-3">
				{[0, 1, 2].map((i) => (
					<Skeleton key={i} className="h-28 w-full rounded-xl" />
				))}
			</div>
		</div>
	);
}
