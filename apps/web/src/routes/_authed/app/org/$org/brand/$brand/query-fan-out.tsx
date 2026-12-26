import { IconChevronDown, IconChevronRight, IconSearch } from "@tabler/icons-react";
import { createFileRoute } from "@tanstack/react-router";
import { intlLocale, tl } from "@workspace/i18n";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs";
import { TooltipProvider } from "@workspace/ui/components/tooltip";
import { cn } from "@workspace/ui/lib/utils";
import { useMemo, useState } from "react";
import { BrandPromptLink } from "@/components/brand-prompt-link";
import { FanoutEngineStatusCard, fanoutByModel } from "@/components/fanout-engine-status";
import { InfoTip, QueryWordsSection, VariationLine } from "@/components/fanout-sections";
import { ALL_MODELS_VALUE, FilterBar } from "@/components/filter-bar";
import { HistoryButton } from "@/components/history-button";
import { FilterSection, PageHeader } from "@/components/page-header";
import { useBrandId } from "@/hooks/use-brand-id";
import { useBrand } from "@/hooks/use-brands";
import { useListFilters } from "@/hooks/use-list-filters";
import { usePromptsSummary } from "@/hooks/use-prompts-summary";
import { useQueryFanout } from "@/hooks/use-query-fanout";
import { type PromptFanoutStat, promptKeywords, type TopQueryStat } from "@/lib/fanout-analysis";
import { pageHead } from "@/lib/route-head";
import { getModelDisplayName } from "@/lib/utils";

/** The active tab lives in `?tab=` so each tab is directly linkable. */
const FANOUT_TABS = ["fanout", "top-queries", "words"] as const;
type FanoutTab = (typeof FANOUT_TABS)[number];

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/query-fan-out")({
	staticData: { crumb: "Requêtes générées" },
	validateSearch: (search: Record<string, unknown>): { tab?: FanoutTab } => ({
		tab: FANOUT_TABS.includes(search.tab as FanoutTab) ? (search.tab as FanoutTab) : undefined,
	}),
	head: pageHead({
		description:
			"Découvrez les recherches web lancées par les IA pour répondre à vos prompts, et comment elles reformulent vos questions.",
	}),
	component: QueryFanoutPage,
});

function QueryFanoutPage() {
	const brandId = useBrandId();
	const { model, lookback, tags } = useListFilters();
	const tab = Route.useSearch({ select: (s) => s.tab ?? "fanout" });
	const navigate = Route.useNavigate();
	const setTab = (next: FanoutTab) =>
		navigate({
			search: (prev) => ({ ...prev, tab: next === "fanout" ? undefined : next }),
			replace: true,
			resetScroll: false,
		});

	const { data: brand } = useBrand(brandId);
	const trackedTargets = brand?.trackedTargets ?? [];
	const modelParam = model === ALL_MODELS_VALUE ? undefined : model;

	const { data: promptsSummary } = usePromptsSummary(brandId, { lookback, model: modelParam });
	const availableTags = promptsSummary?.availableTags ?? [];

	const { data, isLoading, error } = useQueryFanout(brandId, {
		lookback,
		tags,
		model: modelParam,
	});

	const infoContent = (
		<p>
			Quand un moteur IA doté de la recherche web répond à un prompt, il peut lancer plusieurs recherches avant de
			rédiger sa réponse. Ces requêtes web sous-jacentes ne sont visibles que pour certains moteurs.
		</p>
	);

	let content: React.ReactNode;
	if (isLoading && !data) {
		content = <LoadingState />;
	} else if (error && !data) {
		content = <EmptyState message="Impossible de charger les requêtes générées. Rechargez la page pour réessayer." />;
	} else if (!data || data.totalRuns === 0) {
		// totalRuns counts only web-search-enabled runs — a brand whose models all
		// run without web search lands here even with plenty of runs.
		content = (
			<TooltipProvider delay={150}>
				<div className="space-y-6">
					<FanoutEngineStatusCard targets={trackedTargets} model={modelParam} />
					<EmptyState message="Aucune exécution avec recherche web pour ces filtres. Les requêtes apparaissent une fois vos prompts exécutés par un moteur doté de la recherche web." />
				</div>
			</TooltipProvider>
		);
	} else if (data.totalQueries === 0) {
		// Runs happened but none exposed fan-out — still show the KPIs (run counts)
		// above the explanation rather than hiding everything.
		content = (
			<TooltipProvider delay={150}>
				<div className="space-y-6">
					<StatRow data={data} />
					<FanoutEngineStatusCard targets={trackedTargets} model={modelParam} />
					<EmptyState message="Aucune requête web sur cette période : les moteurs suivis n’ont révélé aucune recherche pour ces prompts et filtres." />
				</div>
			</TooltipProvider>
		);
	} else {
		content = (
			<TooltipProvider delay={150}>
				<div className="space-y-6">
					<StatRow data={data} />
					{fanoutByModel(trackedTargets).some((e) => e.support.status !== "supported") && (
						<FanoutEngineStatusCard targets={trackedTargets} model={modelParam} />
					)}
					<Tabs value={tab} onValueChange={(v) => setTab(v as FanoutTab)} className="gap-4">
						<TabsList className="h-auto max-w-full flex-wrap">
							<TabsTrigger value="fanout" className="max-[380px]:text-xs">
								Requêtes générées par le prompt
							</TabsTrigger>
							<TabsTrigger value="top-queries" className="max-[380px]:text-xs">
								Requêtes principales
							</TabsTrigger>
							<TabsTrigger value="words" className="max-[380px]:text-xs">
								Mots des requêtes
							</TabsTrigger>
						</TabsList>
						<TabsContent value="fanout">
							<Prompts prompts={data.byPrompt} />
						</TabsContent>
						<TabsContent value="top-queries">
							<TopQueries data={data} />
						</TabsContent>
						<TabsContent value="words">
							<QueryWordsSection terms={data.terms} wordChanges={data.wordChanges} />
						</TabsContent>
					</Tabs>
				</div>
			</TooltipProvider>
		);
	}

	return (
		<PageHeader
			title="Requêtes générées"
			subtitle="Les recherches web lancées par les IA pour répondre à vos prompts."
			infoContent={infoContent}
		>
			<FilterSection>
				<FilterBar availableTags={availableTags} trackedTargets={trackedTargets} showSearch={false} showModelSelector />
			</FilterSection>
			{content}
		</PageHeader>
	);
}

type FanoutData = NonNullable<ReturnType<typeof useQueryFanout>["data"]>;

function StatCard({ label, value, tip }: { label: string; value: React.ReactNode; tip: React.ReactNode }) {
	return (
		<Card className="py-4">
			<CardContent className="max-sm:px-4">
				<div className="text-muted-foreground flex items-center gap-1 text-xs sm:text-sm">
					{label}
					<InfoTip>{tip}</InfoTip>
				</div>
				<div className="mt-1.5 text-2xl font-bold tabular-nums sm:text-3xl">{value}</div>
			</CardContent>
		</Card>
	);
}

function RunsTooltip({ breakdown }: { breakdown: FanoutData["byModel"] }) {
	return (
		<>
			<p>
				Exécutions ayant produit au moins une recherche web. Certains moteurs ne révèlent pas leurs recherches, ce
				chiffre peut donc être plus bas que prévu.
			</p>
			{breakdown.length > 0 && (
				<div className="border-border/60 mt-2 space-y-0.5 border-t pt-2">
					{breakdown.map((m) => (
						<div key={m.model} className="flex items-center justify-between gap-3">
							<span>{getModelDisplayName(m.model)}</span>
							<span className="tabular-nums">{m.fanoutRuns.toLocaleString()}</span>
						</div>
					))}
				</div>
			)}
		</>
	);
}

function UnknownRunsTooltip({ byModel }: { byModel: FanoutData["byModel"] }) {
	const rows = byModel
		.map((m) => ({ model: m.model, unknown: m.runs - m.fanoutRuns }))
		.filter((m) => m.unknown > 0)
		.sort((a, b) => b.unknown - a.unknown);
	return (
		<>
			<p>
				Exécutions avec recherche activée mais sans requêtes connues. Le moteur a pu ne pas chercher, chercher avec le
				prompt tel quel, ou chercher sans révéler ses requêtes.
			</p>
			{rows.length > 0 && (
				<div className="border-border/60 mt-2 space-y-0.5 border-t pt-2">
					{rows.map((m) => (
						<div key={m.model} className="flex items-center justify-between gap-3">
							<span>{getModelDisplayName(m.model)}</span>
							<span className="tabular-nums">{m.unknown.toLocaleString()}</span>
						</div>
					))}
				</div>
			)}
		</>
	);
}

function StatRow({ data }: { data: FanoutData }) {
	// Only models that actually produced fan-out — the tooltip describes runs that
	// "produced at least one web search", so engines that ran but exposed none (e.g.
	// OpenRouter) are left off rather than listed as 0.
	const breakdown = data.byModel.filter((m) => m.fanoutRuns > 0).sort((a, b) => b.fanoutRuns - a.fanoutRuns);
	return (
		<div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
			<StatCard
				label="Exécutions avec recherche"
				value={data.totalRuns.toLocaleString()}
				tip="Nombre d’exécutions de vos prompts sur des moteurs avec recherche web. Un moteur peut tout de même choisir de ne pas chercher lors d’une exécution."
			/>
			<StatCard
				label="Exécutions aux requêtes inconnues"
				value={(data.totalRuns - data.fanoutRuns).toLocaleString()}
				tip={<UnknownRunsTooltip byModel={data.byModel} />}
			/>
			<StatCard
				label="Exécutions aux requêtes connues"
				value={data.fanoutRuns.toLocaleString()}
				tip={<RunsTooltip breakdown={breakdown} />}
			/>
			<StatCard
				label="Nombre moyen de requêtes"
				value={data.avgQueriesPerFanoutRun.toLocaleString()}
				tip="Nombre moyen de requêtes par exécution ayant au moins une recherche web."
			/>
		</div>
	);
}

function LoadingState() {
	return (
		<div className="space-y-6">
			<div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
				{["a", "b", "c", "d"].map((k) => (
					<Card key={k} className="py-4">
						<CardContent className="space-y-2">
							<Skeleton className="h-4 w-28" />
							<Skeleton className="h-8 w-16" />
						</CardContent>
					</Card>
				))}
			</div>
			<Card>
				<CardHeader>
					<Skeleton className="h-6 w-48" />
				</CardHeader>
				<CardContent className="space-y-4">
					<Skeleton className="h-4 w-3/4" />
					<Skeleton className="h-4 w-2/3" />
					<Skeleton className="h-4 w-1/2" />
				</CardContent>
			</Card>
		</div>
	);
}

function EmptyState({ message }: { message: string }) {
	return (
		<Card>
			<CardContent className="py-8">
				<div className="text-muted-foreground text-center">{message}</div>
			</CardContent>
		</Card>
	);
}

type SortKey = "queries" | "avg";

function SortHead<K extends string>({
	k,
	label,
	sort,
	setSort,
}: {
	k: K;
	label: string;
	sort: K;
	setSort: (k: K) => void;
}) {
	return (
		<button
			type="button"
			onClick={() => setSort(k)}
			className={cn(
				"hover:text-foreground cursor-pointer uppercase tracking-wide",
				sort === k ? "text-foreground" : "",
			)}
		>
			{label}
		</button>
	);
}

// Phones drop the per-run average so the prompt itself stays readable.
const GRID = "grid grid-cols-[1.25rem_1fr_3.5rem] items-center gap-2 sm:grid-cols-[1.25rem_1fr_4.5rem_7rem] sm:gap-3";

function Prompts({ prompts }: { prompts: PromptFanoutStat[] }) {
	const [expanded, setExpanded] = useState<Set<string>>(
		() => new Set(prompts.length === 1 ? [prompts[0].promptId] : []),
	);
	const [sort, setSort] = useState<SortKey>("queries");
	const [search, setSearch] = useState("");

	const rows = useMemo(() => {
		const s = search.trim().toLowerCase();
		const list = s ? prompts.filter((p) => p.promptValue.toLowerCase().includes(s)) : prompts;
		return [...list].sort((a, b) =>
			sort === "avg"
				? b.avgQueriesPerFanoutRun - a.avgQueriesPerFanoutRun || b.totalQueries - a.totalQueries
				: b.totalQueries - a.totalQueries,
		);
	}, [prompts, search, sort]);

	const toggle = (id: string) =>
		setExpanded((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});

	return (
		<Card className="gap-4">
			<CardHeader>
				<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
					<div>
						<CardTitle className="flex items-center gap-1.5 text-base">
							Prompts
							<InfoTip>
								Pour chaque prompt : le nombre de recherches générées (Requêtes) et la moyenne par exécution avec
								recherche (Moy./exécution). Dépliez un prompt pour voir les recherches, avec ses mots-clés en gras.
							</InfoTip>
						</CardTitle>
						<CardDescription>Les recherches web déclenchées par chaque prompt.</CardDescription>
					</div>
					<div className="relative w-full shrink-0 sm:w-64">
						<IconSearch className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2" />
						<Input
							value={search}
							onChange={(e) => setSearch(e.target.value)}
							placeholder="Rechercher un prompt…"
							aria-label={tl("Rechercher un prompt", "Search prompts")}
							className="h-8 pl-8 text-sm"
						/>
					</div>
				</div>
			</CardHeader>
			<CardContent>
				<div className={cn(GRID, "text-muted-foreground/80 border-b py-2 text-[11px] font-medium")}>
					<span />
					<span className="uppercase tracking-wide">Prompt</span>
					<span className="text-right">
						<SortHead k="queries" label="Requêtes" sort={sort} setSort={setSort} />
					</span>
					<span className="text-right max-sm:hidden">
						<SortHead k="avg" label="Moy./exécution" sort={sort} setSort={setSort} />
					</span>
				</div>
				<div className="divide-border divide-y">
					{rows.map((p) => {
						const isOpen = expanded.has(p.promptId);
						const keywords = isOpen ? promptKeywords(p.promptValue) : null;
						return (
							<div key={p.promptId} className="py-1">
								<button
									type="button"
									onClick={() => toggle(p.promptId)}
									className={cn(GRID, "hover:bg-muted/50 w-full cursor-pointer rounded-sm py-2 text-left")}
									aria-expanded={isOpen}
								>
									<span className="text-muted-foreground">
										{isOpen ? <IconChevronDown className="size-4" /> : <IconChevronRight className="size-4" />}
									</span>
									<span className="min-w-0">
										<span className="line-clamp-2 text-sm font-medium sm:block sm:truncate" title={p.promptValue}>
											{p.promptValue || tl("(prompt sans titre)", "(untitled prompt)")}
										</span>
										<span className="text-muted-foreground text-xs">
											{tl(
												`${p.uniqueQueries.toLocaleString(intlLocale())} variante${p.uniqueQueries > 1 ? "s" : ""}`,
												`${p.uniqueQueries.toLocaleString(intlLocale())} variant${p.uniqueQueries === 1 ? "" : "s"}`,
											)}
										</span>
									</span>
									<span className="text-right text-sm tabular-nums">{p.totalQueries.toLocaleString()}</span>
									<span className="text-right text-sm tabular-nums max-sm:hidden">
										{p.avgQueriesPerFanoutRun.toLocaleString()}
									</span>
								</button>
								{isOpen && keywords && (
									<div className="border-border mb-3 ml-8 mr-2 space-y-2 border-l pl-4">
										{p.variations.map((v) => (
											<VariationLine key={v.query} variation={v} keywords={keywords} />
										))}
										{p.uniqueQueries > p.variations.length && (
											<div className="text-muted-foreground text-xs">
												Top {p.variations.length} sur {p.uniqueQueries.toLocaleString()} variantes affichées
											</div>
										)}
										<div className="pt-1">
											<HistoryButton promptId={p.promptId} tab="web-queries" />
										</div>
									</div>
								)}
							</div>
						);
					})}
					{rows.length === 0 && (
						<div className="text-muted-foreground py-6 text-center text-sm">
							Aucun prompt ne correspond à votre recherche.
						</div>
					)}
				</div>
			</CardContent>
		</Card>
	);
}

type TopSort = "prompts" | "runs";

const TOP_GRID = "grid grid-cols-[1.25rem_1fr_5rem_5.5rem] items-center gap-3";

function TopQueries({ data }: { data: FanoutData }) {
	const [sort, setSort] = useState<TopSort>("prompts");
	const [expanded, setExpanded] = useState<Set<string>>(new Set());

	const rows: TopQueryStat[] = sort === "prompts" ? data.topByPrompts : data.topByRuns;

	const toggle = (query: string) =>
		setExpanded((prev) => {
			const next = new Set(prev);
			if (next.has(query)) next.delete(query);
			else next.add(query);
			return next;
		});

	return (
		<Card className="gap-4">
			<CardHeader>
				<CardTitle className="flex items-center gap-1.5 text-base">
					Requêtes principales
					<InfoTip>
						Les recherches à plus forte portée : triez par nombre de prompts distincts qui les déclenchent, ou par
						nombre d’exécutions. Dépliez une requête pour voir les prompts associés.
					</InfoTip>
				</CardTitle>
				<CardDescription>Les recherches qui reviennent dans vos prompts.</CardDescription>
			</CardHeader>
			<CardContent>
				<div className={cn(TOP_GRID, "text-muted-foreground/80 border-b py-2 text-[11px] font-medium")}>
					<span />
					<span className="uppercase tracking-wide">Requête</span>
					<span className="text-right">
						<SortHead k="prompts" label="Prompts" sort={sort} setSort={setSort} />
					</span>
					<span className="text-right">
						<SortHead k="runs" label="Exécutions" sort={sort} setSort={setSort} />
					</span>
				</div>
				<div className="divide-border divide-y">
					{rows.map((q) => {
						const isOpen = expanded.has(q.query);
						return (
							<div key={q.query} className="py-1">
								<button
									type="button"
									onClick={() => toggle(q.query)}
									className={cn(TOP_GRID, "hover:bg-muted/50 w-full cursor-pointer rounded-sm py-2 text-left")}
									aria-expanded={isOpen}
								>
									<span className="text-muted-foreground">
										{isOpen ? <IconChevronDown className="size-4" /> : <IconChevronRight className="size-4" />}
									</span>
									<span className="min-w-0 truncate text-sm" title={q.query}>
										{q.query}
									</span>
									<span className="text-right text-sm tabular-nums">{q.prompts.toLocaleString()}</span>
									<span className="text-right text-sm tabular-nums">{q.runs.toLocaleString()}</span>
								</button>
								{isOpen && (
									<div className="border-border mb-3 ml-8 mr-2 space-y-1.5 border-l pl-4">
										{q.promptRefs.map((p) => (
											<div key={p.promptId} className="flex items-baseline justify-between gap-4">
												<BrandPromptLink
													promptId={p.promptId}
													search={{ tab: "web-queries" }}
													className="min-w-0 truncate text-sm hover:underline"
												>
													{p.promptValue || tl("(prompt sans titre)", "(untitled prompt)")}
												</BrandPromptLink>
												<span
													className="text-muted-foreground shrink-0 text-sm tabular-nums"
													title="Exécutions de ce prompt ayant lancé la recherche"
												>
													{p.runs.toLocaleString()}×
												</span>
											</div>
										))}
									</div>
								)}
							</div>
						);
					})}
					{rows.length === 0 && (
						<div className="text-muted-foreground py-6 text-center text-sm">Aucune requête sur cette période.</div>
					)}
				</div>
			</CardContent>
		</Card>
	);
}
