import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { cn } from "@workspace/ui/lib/utils";
import { useMemo, useState } from "react";
import { BrandPromptLink } from "@/components/brand-prompt-link";
import { ALL_MODELS_VALUE, FilterBar } from "@/components/filter-bar";
import { ListPagination } from "@/components/list-pagination";
import { FilterSection, PageHeader } from "@/components/page-header";
import { PromptsFilterDropdown } from "@/components/prompts-filter-dropdown";
import { ResponseCard, ResponseCardSkeletons } from "@/components/response-card";
import { SentimentFilterCard } from "@/components/sentiment-filter";
import { useBrandId } from "@/hooks/use-brand-id";
import { useBrand } from "@/hooks/use-brands";
import { useCrispChat } from "@/hooks/use-crisp-chat";
import { joinTags, splitTags, useListFilters } from "@/hooks/use-list-filters";
import { usePromptsSummary } from "@/hooks/use-prompts-summary";
import { useResponseSearch, useResponseSentimentCounts } from "@/hooks/use-responses";
import { type SentimentSearch, useSentimentSearch, validateSentimentSearch } from "@/hooks/use-sentiment-search";
import { useSiteIcons } from "@/hooks/use-site-icons";
import { pageHead } from "@/lib/route-head";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/responses")({
	staticData: { crumb: "Réponses" },
	// Comma-joined IDs, like `tags`, so a filtered view stays linkable.
	validateSearch: (search: Record<string, unknown>): ResponsesSearch => ({
		prompts: typeof search.prompts === "string" && search.prompts ? search.prompts : undefined,
		...validateSentimentSearch(search),
	}),
	head: pageHead({ description: "Lisez et recherchez dans toutes les réponses IA à vos prompts." }),
	component: ResponsesPage,
});

interface ResponsesSearch extends SentimentSearch {
	prompts?: string;
}

function ResponsesPage() {
	const brandId = useBrandId();
	const { model, lookback, tags, search: query } = useListFilters();

	const { data: brand } = useBrand(brandId);
	const { launcher } = useCrispChat();
	const { domainFor } = useSiteIcons(brandId);
	const trackedTargets = brand?.trackedTargets ?? [];
	const modelParam = model === ALL_MODELS_VALUE ? undefined : model;

	const { data: promptsSummary } = usePromptsSummary(brandId, { lookback, model: modelParam });
	const availableTags = promptsSummary?.availableTags ?? [];

	const promptsParam = Route.useSearch({ select: (s) => s.prompts });
	const promptIds = useMemo(() => splitTags(promptsParam), [promptsParam]);
	const navigate = Route.useNavigate();
	const setPromptIds = (next: string[]) =>
		navigate({
			search: (prev) => ({ ...prev, prompts: joinTags(next) }),
			replace: true,
			resetScroll: false,
		});

	const { sentiment, sort, setSentiment, setSort } = useSentimentSearch();

	// A new search starts from its first page.
	const filterKey = JSON.stringify([query, lookback, modelParam, tags, promptIds, sentiment, sort]);
	const [paging, setPaging] = useState({ filterKey, page: 0 });
	const page = paging.filterKey === filterKey ? paging.page : 0;
	const setPage = (next: number) => {
		setPaging({ filterKey, page: next });
		window.scrollTo({ top: 0 });
	};

	// Placeholder data is the previous page or search, still on screen while the next one loads.
	const search = { query, lookback, model: modelParam, tags, promptIds };
	const { data, isLoading, isPlaceholderData, error } = useResponseSearch(brandId, {
		...search,
		sentiment,
		sort,
		page,
	});
	const { data: sentimentFilterCounts } = useResponseSentimentCounts(brandId, search);

	const infoContent = (
		<p>
			Toutes les réponses des moteurs IA à vos prompts. La recherche trouve les réponses contenant exactement le texte
			saisi, sans tenir compte de la casse.
		</p>
	);

	const empty = emptyMessage(data, error, sentimentFilterCounts?.all);
	let content: React.ReactNode;
	if (isLoading && !data) {
		content = <ResponseCardSkeletons count={3} />;
	} else if (empty || !data) {
		content = <EmptyState message={empty ?? ""} />;
	} else {
		content = (
			<div
				// Bottom padding keeps the pager clear of the floating support chat button.
				className={cn(
					"space-y-4 transition-opacity",
					launcher === "floating" && "pb-20",
					isPlaceholderData && "opacity-50",
				)}
				aria-busy={isPlaceholderData}
			>
				{data.matches.map((match) => (
					<ResponseCard
						key={match.id}
						run={match}
						text={match.textContent}
						highlight={data.query ?? undefined}
						prompt={
							<BrandPromptLink
								promptId={match.promptId}
								search={{ tab: "responses" }}
								className="font-medium hover:underline"
							>
								{match.promptValue || tl("(prompt sans titre)", "(untitled prompt)")}
							</BrandPromptLink>
						}
						brandName={brand?.name}
						domainFor={domainFor}
					/>
				))}
				<ListPagination page={page} pageSize={data.pageSize} totalItems={data.matchedRuns} onPageChange={setPage} />
			</div>
		);
	}

	return (
		<PageHeader title="Réponses" subtitle="Toutes les réponses IA à vos prompts." infoContent={infoContent}>
			<FilterSection>
				<FilterBar
					availableTags={availableTags}
					trackedTargets={trackedTargets}
					showSearch
					searchPlaceholder="Rechercher dans les réponses…"
					showModelSelector
					extraControls={
						<PromptsFilterDropdown
							prompts={promptsSummary?.prompts ?? []}
							selected={promptIds}
							onChange={setPromptIds}
						/>
					}
					resultCount={data?.matchedRuns}
					resultTotal={data?.totalRuns}
					searching={isPlaceholderData}
				/>
			</FilterSection>
			<div className="space-y-4">
				{sentimentFilterCounts && sentimentFilterCounts.all > 0 && (
					<SentimentFilterCard
						counts={sentimentFilterCounts}
						value={sentiment}
						onChange={setSentiment}
						sort={sort}
						onSortChange={setSort}
					/>
				)}
				{content}
			</div>
		</PageHeader>
	);
}

function emptyMessage(
	data: { totalRuns: number; matches: unknown[]; query: string | null } | undefined,
	error: unknown,
	/** Answers the search finds before the sentiment filter; with some, it's the filter that left none. */
	searchMatches: number | undefined,
): string | null {
	if (error && !data) return "Impossible de charger les réponses. Rechargez la page pour réessayer.";
	if (!data || data.totalRuns === 0) {
		return "Aucune réponse pour ces filtres. Les réponses apparaissent une fois vos prompts exécutés.";
	}
	if (data.matches.length > 0) return null;
	return data.query && !searchMatches
		? tl(
				`Aucune réponse ne contient « ${data.query} » sur cette période.`,
				`No responses contain "${data.query}" in this period.`,
			)
		: "Aucune réponse ne correspond à ces filtres sur cette période.";
}

function EmptyState({ message }: { message: string }) {
	return <div className="py-12 text-center text-muted-foreground text-sm">{message}</div>;
}
