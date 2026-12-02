/**
 * Index coverage of the whole sitemap: how many pages Google and Bing hold, which
 * ones they miss and why, with a CSV export. Pages with Google impressions count as
 * indexed without spending the inspection quota; the rest are checked night after night.
 */

import { IconDownload, IconRefresh } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";
import { type CoverageView, coverageCsvFn, getCoverageFn, syncCoverageFn } from "@/server/seo-data-fn";
import { formatNumber, formatWhen, googleMessage, stateLabel } from "./labels";
import { NoticeLine, Section, Stat, shortUrl, useAction } from "./ui-parts";

type Filter = CoverageView["page"]["filter"];

const FILTERS: { id: Filter; label: () => string }[] = [
	{ id: "problems", label: () => tl("À corriger", "To fix") },
	{ id: "not-indexed", label: () => tl("Non indexées", "Not indexed") },
	{ id: "excluded", label: () => tl("Exclues", "Excluded") },
	{ id: "unknown", label: () => tl("Inconnues de Google", "Unknown to Google") },
	{ id: "unchecked", label: () => tl("Pas encore vérifiées", "Not checked yet") },
	{ id: "indexed", label: () => tl("Indexées", "Indexed") },
	{ id: "all", label: () => tl("Toutes", "All") },
];

const PAGE_SIZE = 50;

/** One bar split by state; the counts are written next to it, so color is never the only cue. */
function StateBar({ counts }: { counts: CoverageView["counts"] }) {
	const parts = [
		{ key: "indexed", value: counts.indexed, color: "bg-emerald-600", label: tl("Indexées", "Indexed") },
		{ key: "excluded", value: counts.excluded, color: "bg-amber-500", label: tl("Exclues", "Excluded") },
		{ key: "not-indexed", value: counts.notIndexed, color: "bg-rose-600", label: tl("Non indexées", "Not indexed") },
		{ key: "unknown", value: counts.unknown, color: "bg-slate-500", label: tl("Inconnues", "Unknown") },
		{ key: "unchecked", value: counts.unchecked, color: "bg-slate-200", label: tl("À vérifier", "To check") },
	].filter((part) => part.value > 0);
	if (counts.total === 0) return null;
	return (
		<div className="space-y-2">
			<div
				className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full"
				role="img"
				aria-label={tl("Répartition des pages", "Pages by state")}
			>
				{parts.map((part) => (
					<div
						key={part.key}
						className={cn("h-full first:rounded-l-full last:rounded-r-full", part.color)}
						style={{ width: `${(part.value / counts.total) * 100}%`, minWidth: 4 }}
						title={`${part.label} : ${formatNumber(part.value)}`}
					/>
				))}
			</div>
			<ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
				{parts.map((part) => (
					<li key={part.key} className="flex items-center gap-1.5">
						<span className={cn("size-2 rounded-full", part.color)} />
						{part.label} <span className="font-medium text-foreground">{formatNumber(part.value)}</span>
					</li>
				))}
			</ul>
		</div>
	);
}

function trendText(history: CoverageView["history"]): string | null {
	const first = history[0];
	const last = history.at(-1);
	if (!first || !last || history.length < 2) return null;
	const change = last.indexed - first.indexed;
	const sign = change > 0 ? "+" : "";
	return tl(
		`${sign}${formatNumber(change)} page(s) indexée(s) depuis le ${formatWhen(first.date).split(",")[0]}.`,
		`${sign}${formatNumber(change)} indexed page(s) since ${formatWhen(first.date).split(",")[0]}.`,
	);
}

function bingCell(row: CoverageView["page"]["rows"][number]) {
	if (!row.bingCheckedAt) return <span className="text-muted-foreground">—</span>;
	if (!row.bingLastCrawl) return <span className="text-rose-700">{tl("Jamais explorée", "Never crawled")}</span>;
	return (
		<span>
			{formatWhen(row.bingLastCrawl)}
			{row.bingHttpStatus && row.bingHttpStatus !== 200 ? ` · HTTP ${row.bingHttpStatus}` : ""}
		</span>
	);
}

function googleDetail(row: CoverageView["page"]["rows"][number]): string {
	if (row.googleSource === "traffic") {
		return tl(
			`Visible dans Google : ${formatNumber(row.googleImpressions)} impressions en 28 jours`,
			`Shown by Google: ${formatNumber(row.googleImpressions)} impressions in 28 days`,
		);
	}
	return row.googleCoverage ?? "—";
}

function PagesTable({
	view,
	onFilter,
	onPage,
}: {
	view: CoverageView;
	onFilter: (f: Filter) => void;
	onPage: (o: number) => void;
}) {
	const { page } = view;
	return (
		<div className="space-y-3">
			<div className="flex flex-wrap gap-2">
				{FILTERS.map((filter) => (
					<Button
						key={filter.id}
						size="sm"
						variant={page.filter === filter.id ? "default" : "outline"}
						onClick={() => onFilter(filter.id)}
					>
						{filter.label()}
					</Button>
				))}
			</div>
			{page.rows.length === 0 ? (
				<p className="text-sm text-muted-foreground">
					{tl("Aucune page dans cette catégorie.", "No page in this category.")}
				</p>
			) : (
				<div className="overflow-auto rounded-lg border">
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Page", "Page")}</TableHead>
								<TableHead>{tl("Google", "Google")}</TableHead>
								<TableHead>{tl("Détail", "Detail")}</TableHead>
								<TableHead>{tl("Vérifiée le", "Checked")}</TableHead>
								<TableHead>{tl("Dernier passage de Bingbot", "Bingbot’s last visit")}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{page.rows.map((row) => {
								const state = stateLabel(row.googleState);
								return (
									<TableRow key={row.url}>
										<TableCell className="max-w-64 truncate" title={row.url}>
											<a href={row.url} target="_blank" rel="noreferrer" className="hover:underline">
												{shortUrl(row.url)}
											</a>
										</TableCell>
										<TableCell>
											<span
												className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", state.tone)}
											>
												{state.text}
											</span>
										</TableCell>
										<TableCell className="max-w-80 text-sm text-muted-foreground">{googleDetail(row)}</TableCell>
										<TableCell className="whitespace-nowrap text-sm text-muted-foreground">
											{formatWhen(row.googleCheckedAt)}
										</TableCell>
										<TableCell className="whitespace-nowrap text-sm">{bingCell(row)}</TableCell>
									</TableRow>
								);
							})}
						</TableBody>
					</Table>
				</div>
			)}
			{page.total > PAGE_SIZE && (
				<div className="flex items-center justify-between text-sm text-muted-foreground">
					<span>
						{tl(
							`${formatNumber(page.offset + 1)}–${formatNumber(Math.min(page.offset + PAGE_SIZE, page.total))} sur ${formatNumber(page.total)}`,
							`${formatNumber(page.offset + 1)}–${formatNumber(Math.min(page.offset + PAGE_SIZE, page.total))} of ${formatNumber(page.total)}`,
						)}
					</span>
					<div className="flex gap-2">
						<Button
							size="sm"
							variant="outline"
							disabled={page.offset === 0}
							onClick={() => onPage(page.offset - PAGE_SIZE)}
						>
							{tl("Précédentes", "Previous")}
						</Button>
						<Button
							size="sm"
							variant="outline"
							disabled={page.offset + PAGE_SIZE >= page.total}
							onClick={() => onPage(page.offset + PAGE_SIZE)}
						>
							{tl("Suivantes", "Next")}
						</Button>
					</div>
				</div>
			)}
		</div>
	);
}

async function downloadCsv(brandId: string): Promise<void> {
	const csv = await coverageCsvFn({ data: { brandId } });
	const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = `indexation-${new Date().toISOString().slice(0, 10)}.csv`;
	link.click();
	URL.revokeObjectURL(url);
}

function Summary({ view }: { view: CoverageView }) {
	const { counts } = view;
	const trend = trendText(view.history);
	return (
		<>
			<div className="grid grid-cols-2 gap-3 md:grid-cols-4">
				<Stat label={tl("Pages du sitemap", "Sitemap pages")} value={formatNumber(counts.total)} />
				<Stat label={tl("Indexées par Google", "Indexed by Google")} value={formatNumber(counts.indexed)} />
				<Stat
					label={tl("À corriger", "To fix")}
					value={formatNumber(counts.notIndexed + counts.excluded + counts.unknown)}
				/>
				<Stat
					label={tl("Dans l’index de Bing", "In Bing’s index")}
					value={view.bing ? formatNumber(view.bing.inIndex) : "—"}
				/>
			</div>
			<StateBar counts={counts} />
			<p className="text-xs text-muted-foreground">
				{[
					counts.indexedByTraffic > 0 &&
						tl(
							`${formatNumber(counts.indexedByTraffic)} page(s) confirmée(s) par leurs impressions, sans consommer le quota.`,
							`${formatNumber(counts.indexedByTraffic)} page(s) confirmed by their impressions, at no quota cost.`,
						),
					counts.unchecked > 0 &&
						tl(
							`${formatNumber(counts.unchecked)} page(s) restent à vérifier : couverture complète d’ici ${view.nightsLeft} nuit(s).`,
							`${formatNumber(counts.unchecked)} page(s) left to check: full coverage within ${view.nightsLeft} night(s).`,
						),
					trend,
					view.bing &&
						tl(
							`Bing : ${formatNumber(view.bing.crawlErrors)} erreur(s) d’exploration, ${formatNumber(view.bing.blockedByRobots)} bloquée(s) par robots.txt.`,
							`Bing: ${formatNumber(view.bing.crawlErrors)} crawl error(s), ${formatNumber(view.bing.blockedByRobots)} blocked by robots.txt.`,
						),
				]
					.filter(Boolean)
					.join(" ")}
			</p>
		</>
	);
}

export function CoverageTab({ brandId }: { brandId: string }) {
	const [filter, setFilter] = useState<Filter>("problems");
	const [offset, setOffset] = useState(0);
	const queryClient = useQueryClient();
	const queryKey = ["seo-coverage", brandId, filter, offset];
	const {
		data: view,
		isPending,
		error,
	} = useQuery({
		queryKey,
		queryFn: () => getCoverageFn({ data: { brandId, filter, offset } }),
		placeholderData: (previous) => previous,
	});
	const refresh = () => queryClient.invalidateQueries({ queryKey: ["seo-coverage", brandId] });
	const { busy, notice, act } = useAction(refresh, googleMessage);

	if (isPending) return <Skeleton className="h-96 w-full" />;
	if (error || !view) return <p className="text-sm text-destructive">{error?.message}</p>;
	const linked = view.googleLinked || view.bingLinked;

	return (
		<Card>
			<CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
				<div className="space-y-1.5">
					<CardTitle>{tl("Indexation de tout votre site", "Indexing of your whole site")}</CardTitle>
					<CardDescription className="max-w-2xl">
						{tl(
							"Chaque page de votre sitemap, vérifiée auprès de Google et de Bing. Une page absente de leur index a peu de chances d’être citée par les IA.",
							"Every page of your sitemap, checked with Google and Bing. A page missing from their index is unlikely to be cited by AI.",
						)}
					</CardDescription>
				</div>
				{linked && (
					<div className="flex shrink-0 gap-2">
						<Button variant="outline" size="sm" onClick={() => downloadCsv(brandId)} disabled={view.counts.total === 0}>
							<IconDownload className="size-4" />
							CSV
						</Button>
						<Button
							variant="outline"
							size="sm"
							disabled={busy}
							onClick={() =>
								act(async () => {
									const result = await syncCoverageFn({ data: { brandId } });
									return result.google === "ok" || result.google === "skipped"
										? { ok: true }
										: { ok: false, code: result.google };
								})
							}
						>
							<IconRefresh className={cn("size-4", busy && "animate-spin")} />
							{tl("Vérifier maintenant", "Check now")}
						</Button>
					</div>
				)}
			</CardHeader>
			<CardContent className="space-y-5">
				{!linked ? (
					<p className="rounded-lg bg-muted p-3 text-sm">
						{tl(
							"Connectez Search Console ou Bing Webmaster Tools dans l’onglet « Connexions » : Mentazia vérifiera alors chaque page de votre sitemap, chaque nuit.",
							"Link Search Console or Bing Webmaster Tools in the “Connections” tab: Mentazia will then check every page of your sitemap, every night.",
						)}
					</p>
				) : (
					<>
						<NoticeLine notice={notice} />
						<p className="text-xs text-muted-foreground">
							{view.checkedAt
								? tl(
										`Dernière vérification : ${formatWhen(view.checkedAt)}. Jusqu’à 500 pages vérifiées chaque nuit (Google en autorise 2 000 par jour et par site), les pages nouvelles ou modifiées d’abord.`,
										`Last check: ${formatWhen(view.checkedAt)}. Up to 500 pages checked each night (Google allows 2,000 a day per site), new or changed pages first.`,
									)
								: tl("Première vérification cette nuit.", "First check tonight.")}
						</p>
						<Summary view={view} />
						<Section title={tl("Pages", "Pages")}>
							<PagesTable
								view={view}
								onFilter={(next) => {
									setFilter(next);
									setOffset(0);
								}}
								onPage={setOffset}
							/>
						</Section>
					</>
				)}
			</CardContent>
		</Card>
	);
}
