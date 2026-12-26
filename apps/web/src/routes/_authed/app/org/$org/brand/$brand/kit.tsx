/**
 * Kit GEO: every recommendation that applies to the brand, turned into a
 * 30/60/90-day plan with ready-to-use assets. Where it stands, what to do this
 * week, what is ready to apply.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs";
import { useMemo, useState } from "react";
import { AssetRow, KitCanManage } from "@/components/kit/asset-row";
import { ItemCard } from "@/components/kit/item-card";
import { ProfileForm } from "@/components/kit/profile-form";
import { KitSummary } from "@/components/kit/summary";
import { horizonLabel, type KitAsset, type KitItem, type ReadyKit } from "@/components/kit/types";
import { PageHeader } from "@/components/page-header";
import { type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import { useBrandId } from "@/hooks/use-brand-id";
import { useClientReadOnly } from "@/hooks/use-organizations";
import { pageHead } from "@/lib/route-head";
import { getKitFn, refreshKitFn } from "@/server/kit-fn";

const TABS = ["plan", "ready", "profile"] as const;
type Tab = (typeof TABS)[number];
const ALL = "all";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/kit")({
	staticData: { crumb: "Kit GEO" },
	validateSearch: (search: Record<string, unknown>): { tab?: Tab } => ({
		tab: TABS.includes(search.tab as Tab) ? (search.tab as Tab) : undefined,
	}),
	head: pageHead({
		description: "Votre plan d’action GEO sur 30, 60 et 90 jours, avec les actifs prêts à appliquer sur votre site.",
	}),
	component: KitPage,
});

function useRefresh(brandId: string, refetch: () => Promise<void>) {
	const [refreshing, setRefreshing] = useState(false);
	const [notice, setNotice] = useState<Notice>(null);
	const refresh = async () => {
		setRefreshing(true);
		setNotice(null);
		try {
			const result = await refreshKitFn({ data: { brandId } });
			setNotice(
				result.ok
					? {
							ok: true,
							text: tl(
								`Analyse terminée : ${result.created} actif(s) prêt(s).`,
								`Analysis done: ${result.created} asset(s) ready.`,
							),
						}
					: { ok: false, text: result.message },
			);
			await refetch();
		} catch (error) {
			setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
		} finally {
			setRefreshing(false);
		}
	};
	return { refreshing, notice, refresh };
}

function assetsByItem(assets: KitAsset[]): Map<string, KitAsset[]> {
	return assets.reduce((groups, asset) => {
		groups.set(asset.recommendationKey, [...(groups.get(asset.recommendationKey) ?? []), asset]);
		return groups;
	}, new Map<string, KitAsset[]>());
}

function ThisWeek({ kit, render }: { kit: ReadyKit; render: (item: KitItem, open: boolean) => React.ReactNode }) {
	const items = kit.thisWeek
		.map((id) => kit.items.find((item) => item.id === id))
		.filter((item): item is KitItem => Boolean(item));
	return (
		<section aria-labelledby="kit-week-title" className="space-y-3">
			<h2 id="kit-week-title" className="text-lg font-semibold">
				{tl("Cette semaine", "This Week")}
			</h2>
			{items.length ? (
				<>
					<p className="text-sm text-muted-foreground">
						{tl(
							"Les actions au meilleur rapport effet / effort, sans prérequis, dans l’ordre où les faire.",
							"The actions with the best effect for the effort, with nothing to wait for, in the order to do them.",
						)}
					</p>
					<ol className="space-y-3">{items.map((item, index) => render(item, index === 0))}</ol>
				</>
			) : (
				<p className="text-sm text-muted-foreground">
					{tl(
						"Rien d’urgent : toutes les actions immédiates sont faites. Passez aux 60 jours dans le plan.",
						"Nothing urgent: every immediate action is done. Move on to the 60-day stretch in the plan.",
					)}
				</p>
			)}
		</section>
	);
}

function PlanTab({ kit, render }: { kit: ReadyKit; render: (item: KitItem, open: boolean) => React.ReactNode }) {
	const [category, setCategory] = useState<string>(ALL);
	const categories = [...new Map(kit.items.map((item) => [item.category, item.categoryLabel])).entries()];
	const categoryItems = { [ALL]: tl("Toutes", "All"), ...Object.fromEntries(categories) };
	const visible = kit.items.filter((item) => category === ALL || item.category === category);
	return (
		<div className="space-y-6">
			<div className="flex flex-wrap items-center gap-3">
				<label htmlFor="kit-category" className="text-sm font-medium">
					{tl("Catégorie", "Category")}
				</label>
				<Select items={categoryItems} value={category} onValueChange={(value) => setCategory(value ?? ALL)}>
					<SelectTrigger id="kit-category" className="w-56">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value={ALL}>{tl("Toutes", "All")}</SelectItem>
						{categories.map(([value, label]) => (
							<SelectItem key={value} value={value}>
								{label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
			{kit.horizons.map((horizon) => {
				const items = visible.filter((item) => item.horizon === horizon && item.status !== "dismissed");
				if (!items.length) return null;
				return (
					<section key={horizon} aria-labelledby={`kit-h-${horizon}`} className="space-y-3">
						<h3 id={`kit-h-${horizon}`} className="font-semibold">
							{horizonLabel(horizon)}
						</h3>
						<ul className="space-y-3">{items.map((item) => render(item, false))}</ul>
					</section>
				);
			})}
		</div>
	);
}

function ReadyTab({ kit, brandId, onChanged }: { kit: ReadyKit; brandId: string; onChanged: () => Promise<void> }) {
	const titles = new Map(kit.items.map((item) => [item.id, item.title]));
	const open = new Set(
		kit.items.filter((item) => item.status !== "done" && item.status !== "dismissed").map((item) => item.id),
	);
	const assets = kit.assets.filter((asset) => asset.status !== "dismissed" && open.has(asset.recommendationKey));
	const ready = assets.filter((asset) => !asset.problems.length);
	const toComplete = assets.filter((asset) => asset.problems.length);
	const group = (list: KitAsset[], title: string, hint: string) =>
		list.length > 0 && (
			<section className="space-y-3">
				<h3 className="font-semibold">{title}</h3>
				<p className="text-sm text-muted-foreground">{hint}</p>
				<ul className="space-y-2">
					{list.map((asset) => (
						<li key={asset.id} className="space-y-1">
							<p className="text-xs text-muted-foreground">{titles.get(asset.recommendationKey)}</p>
							<ul>
								<AssetRow asset={asset} brandId={brandId} onChanged={onChanged} />
							</ul>
						</li>
					))}
				</ul>
			</section>
		);
	if (!assets.length) {
		return <p className="text-sm text-muted-foreground">{tl("Aucun actif en attente.", "No asset waiting.")}</p>;
	}
	return (
		<div className="space-y-8">
			{group(
				ready,
				tl(`Prêts à appliquer (${ready.length})`, `Ready to Apply (${ready.length})`),
				tl(
					"Construits uniquement à partir de vos faits et de vos pages : à coller tels quels.",
					"Built only from your facts and pages: paste them as they are.",
				),
			)}
			{group(
				toComplete,
				tl(`À compléter avant usage (${toComplete.length})`, `To Complete Before Use (${toComplete.length})`),
				tl(
					"Ils contiennent des passages « à compléter » que seul vous pouvez remplir : rien n’a été inventé.",
					"They hold “to complete” passages only you can fill in: nothing was invented.",
				),
			)}
		</div>
	);
}

function EmptyKit({
	refreshing,
	onRefresh,
	error,
}: {
	refreshing: boolean;
	onRefresh: () => void;
	error: string | null;
}) {
	const readOnly = useClientReadOnly();
	return (
		<section className="max-w-2xl space-y-4 rounded-lg border bg-card p-6">
			<h2 className="text-lg font-semibold">{tl("Préparez votre Kit GEO", "Prepare Your GEO Kit")}</h2>
			<p className="text-muted-foreground">
				{tl(
					"Mentazia lit vos réponses IA suivies, vos faits de référence, vos citations, votre référencement et une quinzaine de pages de votre site, puis transforme les meilleures pratiques GEO en actions concrètes, avec les fichiers prêts à poser sur votre site.",
					"Mentazia reads your tracked AI answers, reference facts, citations, search data and about fifteen pages of your site, then turns GEO best practices into concrete actions, with files ready to put on your site.",
				)}
			</p>
			{error && <p className="text-sm text-destructive">{error}</p>}
			<Button onClick={onRefresh} disabled={refreshing || readOnly}>
				{refreshing ? tl("Analyse en cours…", "Analyzing…") : tl("Lancer l’analyse", "Run the Analysis")}
			</Button>
		</section>
	);
}

function KitBody({
	loading,
	error,
	empty,
	children,
}: {
	loading: boolean;
	error: string | null;
	empty: React.ReactNode;
	children: React.ReactNode;
}) {
	if (loading) return <Skeleton className="h-96 w-full" />;
	if (error) return <p className="text-sm text-destructive">{error}</p>;
	return <>{children || empty}</>;
}

function KitPage() {
	const brandId = useBrandId();
	const queryClient = useQueryClient();
	const queryKey = ["kit", brandId];
	const { data, isPending, error } = useQuery({ queryKey, queryFn: () => getKitFn({ data: { brandId } }) });
	const refetch = () => queryClient.invalidateQueries({ queryKey });
	const { refreshing, notice, refresh } = useRefresh(brandId, refetch);
	const navigate = Route.useNavigate();
	const tab: Tab = Route.useSearch().tab ?? "plan";
	const setTab = (next: Tab) => navigate({ search: { tab: next }, replace: true });

	const ready = data?.ready ? data : null;
	const grouped = useMemo(() => assetsByItem(ready?.assets ?? []), [ready]);
	const titles = useMemo(() => new Map((ready?.items ?? []).map((item) => [item.id, item.title])), [ready]);
	const render = (item: KitItem, open: boolean) => (
		<ItemCard
			key={item.id}
			item={item}
			assets={grouped.get(item.id) ?? []}
			brandId={brandId}
			titles={titles}
			onChanged={refetch}
			defaultOpen={open}
		/>
	);
	const readyCount =
		ready?.assets.filter((asset) => asset.status !== "dismissed" && !asset.problems.length).length ?? 0;

	return (
		<PageHeader
			title="Kit GEO"
			subtitle="Votre plan d’action pour être cité par les IA : ce qui compte, dans quel ordre, avec les fichiers prêts."
			infoContent={tl(
				"Chaque recommandation s’appuie sur des sources publiées (étude GEO de Princeton, Google, OpenAI, Bing, Perplexity, schema.org) et se déclenche à partir de vos propres données. Les textes ne contiennent que vos faits de référence ; le reste est marqué « à compléter ».",
				"Each recommendation rests on published sources (Princeton's GEO study, Google, OpenAI, Bing, Perplexity, schema.org) and is triggered by your own data. Texts only hold your reference facts; the rest is marked “to complete”.",
			)}
		>
			<div className="space-y-6">
				<NoticeLine notice={notice} />
				<KitBody
					loading={isPending}
					error={error?.message ?? null}
					empty={
						<EmptyKit refreshing={refreshing} onRefresh={refresh} error={data && !data.ready ? data.error : null} />
					}
				>
					{ready && (
						<KitCanManage.Provider value={ready.canManage}>
							<KitSummary kit={ready} brandId={brandId} refreshing={refreshing} onRefresh={refresh} />
							<ThisWeek kit={ready} render={render} />
							<Tabs value={tab} onValueChange={(value) => setTab(value as Tab)} className="gap-4">
								<TabsList className="max-w-full justify-start overflow-x-auto">
									<TabsTrigger value="plan">{tl("Plan 30/60/90 jours", "30/60/90-Day Plan")}</TabsTrigger>
									<TabsTrigger value="ready">
										{tl(`Actifs (${readyCount} prêts)`, `Assets (${readyCount} Ready)`)}
									</TabsTrigger>
									<TabsTrigger value="profile">{tl("Ce que vous seul savez", "What Only You Know")}</TabsTrigger>
								</TabsList>
								<TabsContent value="plan">
									<PlanTab kit={ready} render={render} />
								</TabsContent>
								<TabsContent value="ready">
									<ReadyTab kit={ready} brandId={brandId} onChanged={refetch} />
								</TabsContent>
								<TabsContent value="profile">
									<ProfileForm brandId={brandId} profile={ready.profile} onSaved={refetch} />
								</TabsContent>
							</Tabs>
						</KitCanManage.Provider>
					)}
				</KitBody>
			</div>
		</PageHeader>
	);
}
