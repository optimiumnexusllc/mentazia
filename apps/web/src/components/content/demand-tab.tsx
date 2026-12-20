/**
 * The demand behind each tracked prompt (estimated monthly volumes and their
 * trend), and prompt research: new prompts drawn from Search Console, Bing and
 * the searches assistants run.
 */

import { IconArrowDown, IconArrowUp, IconPlus, IconRefresh, IconSearch, IconX } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { useMemo, useState } from "react";
import { formatWhen } from "@/components/search-engines/labels";
import { type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import {
	addPromptIdeaFn,
	dismissPromptIdeaFn,
	getPromptDemandFn,
	getPromptIdeasFn,
	refreshPromptDemandFn,
	researchPromptIdeasFn,
} from "@/server/content-fn";
import { demandMessage, sourceLabel, volumeText } from "./labels";
import type { ContentOverview } from "./types";

type DemandRow = Awaited<ReturnType<typeof getPromptDemandFn>>[number];
type SortKey = "prompt" | "ai" | "google" | "change";

const SPARK_WIDTH = 72;
const SPARK_HEIGHT = 20;
const PERCENT = 100;
const MIN_SPARK_POINTS = 2;

export function Sparkline({ values, label }: { values: (number | null)[]; label: string }) {
	const points = values.filter((value): value is number => value !== null);
	if (points.length < MIN_SPARK_POINTS) return <span className="text-muted-foreground">—</span>;
	const max = Math.max(...points, 1);
	const step = SPARK_WIDTH / (points.length - 1);
	const path = points.map((value, index) => `${index * step},${SPARK_HEIGHT - (value / max) * SPARK_HEIGHT}`).join(" ");
	return (
		<svg width={SPARK_WIDTH} height={SPARK_HEIGHT} role="img" aria-label={label} className="text-primary">
			<title>{label}</title>
			<polyline points={path} fill="none" stroke="currentColor" strokeWidth={1.5} />
		</svg>
	);
}

function Change({ change }: { change: number | null }) {
	if (change === null) return <span className="text-muted-foreground">—</span>;
	const rounded = Math.round(change * PERCENT);
	if (rounded === 0) return <span>0 %</span>;
	return (
		<span className={rounded > 0 ? "text-emerald-700" : "text-rose-700"}>
			{rounded > 0 ? "+" : "−"}
			{Math.abs(rounded)} %
		</span>
	);
}

const SORTERS: Record<SortKey, (a: DemandRow, b: DemandRow) => number> = {
	prompt: (a, b) => a.value.localeCompare(b.value),
	ai: (a, b) => (a.aiVolume ?? -1) - (b.aiVolume ?? -1),
	google: (a, b) => (a.googleVolume ?? -1) - (b.googleVolume ?? -1),
	change: (a, b) => (a.change ?? -Infinity) - (b.change ?? -Infinity),
};

function SortHead({
	label,
	column,
	sort,
	onSort,
}: {
	label: string;
	column: SortKey;
	sort: { key: SortKey; desc: boolean };
	onSort: (key: SortKey) => void;
}) {
	const active = sort.key === column;
	const direction = sort.desc ? "descending" : "ascending";
	return (
		<TableHead aria-sort={active ? direction : "none"}>
			<button type="button" className="inline-flex items-center gap-1 font-medium" onClick={() => onSort(column)}>
				{label}
				{active && (sort.desc ? <IconArrowDown className="size-3" /> : <IconArrowUp className="size-3" />)}
			</button>
		</TableHead>
	);
}

function DemandTable({ rows }: { rows: DemandRow[] }) {
	const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "ai", desc: true });
	const sorted = useMemo(() => {
		const list = [...rows].sort(SORTERS[sort.key]);
		return sort.desc ? list.reverse() : list;
	}, [rows, sort]);
	const onSort = (key: SortKey) =>
		setSort((current) => ({ key, desc: current.key === key ? !current.desc : key !== "prompt" }));
	return (
		<div className="overflow-x-auto rounded-lg border">
			<Table>
				<TableHeader>
					<TableRow>
						<SortHead label={tl("Prompt", "Prompt")} column="prompt" sort={sort} onSort={onSort} />
						<TableHead>{tl("Mots-clés", "Keywords")}</TableHead>
						<SortHead label={tl("Demande IA / mois", "AI Demand / Month")} column="ai" sort={sort} onSort={onSort} />
						<SortHead label={tl("Google / mois", "Google / Month")} column="google" sort={sort} onSort={onSort} />
						<TableHead>{tl("12 mois", "12 Months")}</TableHead>
						<SortHead label={tl("Évolution", "Change")} column="change" sort={sort} onSort={onSort} />
					</TableRow>
				</TableHeader>
				<TableBody>
					{sorted.map((row) => (
						<TableRow key={row.promptId} className={row.enabled ? "" : "opacity-60"}>
							<TableCell className="max-w-80 whitespace-normal">
								{row.value}
								{!row.enabled && (
									<span className="ml-2 text-xs text-muted-foreground">{tl("(désactivé)", "(off)")}</span>
								)}
							</TableCell>
							<TableCell className="max-w-64 whitespace-normal text-xs text-muted-foreground">
								{row.keywords.join(" · ") || "—"}
							</TableCell>
							<TableCell className="font-semibold tabular-nums">{volumeText(row.aiVolume)}</TableCell>
							<TableCell className="tabular-nums">{volumeText(row.googleVolume)}</TableCell>
							<TableCell>
								<Sparkline
									values={row.trend.map((month) => month.volume)}
									label={tl(
										`Tendance sur 12 mois (${row.trendSource === "google" ? "Google" : "IA"})`,
										`12-month trend (${row.trendSource === "google" ? "Google" : "AI"})`,
									)}
								/>
							</TableCell>
							<TableCell className="tabular-nums">
								<Change change={row.change} />
							</TableCell>
						</TableRow>
					))}
				</TableBody>
			</Table>
		</div>
	);
}

function DemandCard({ brandId, overview }: { brandId: string; overview: ContentOverview }) {
	const queryClient = useQueryClient();
	const { data, isPending } = useQuery({
		queryKey: ["prompt-demand", brandId],
		queryFn: () => getPromptDemandFn({ data: { brandId } }),
	});
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice>(null);
	const refresh = async () => {
		setBusy(true);
		setNotice(null);
		try {
			const result = await refreshPromptDemandFn({ data: { brandId } });
			setNotice(
				result.ok
					? { ok: true, text: tl(`${result.prompts} prompt(s) mesuré(s).`, `${result.prompts} prompt(s) measured.`) }
					: { ok: false, text: demandMessage(result.code) },
			);
			await queryClient.invalidateQueries({ queryKey: ["prompt-demand", brandId] });
			await queryClient.invalidateQueries({ queryKey: ["content-overview", brandId] });
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};
	const prices = overview.prices;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Demande réelle derrière vos prompts", "Real Demand Behind Your Prompts")}</CardTitle>
				<CardDescription>
					{tl(
						`Volumes mensuels estimés par DataForSEO pour ${overview.market.name} (${overview.market.language}) : questions posées aux assistants IA (estimées à partir des « Autres questions posées » de Google) et recherches Google (Google Ads). Ce sont des estimations, pas des conversations réelles.`,
						`Monthly volumes estimated by DataForSEO for ${overview.market.name} (${overview.market.language}): questions asked to AI assistants (estimated from Google’s “People also ask”) and Google searches (Google Ads). These are estimates, not real conversations.`,
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{!overview.dataForSeo && <p className="text-sm text-amber-800">{demandMessage("not-configured")}</p>}
				{overview.dataForSeo && overview.demandError && (
					<p className="text-sm text-amber-800">{demandMessage(overview.demandError)}</p>
				)}
				<div className="flex flex-wrap items-center gap-3">
					<Button variant="outline" onClick={refresh} disabled={busy || !overview.dataForSeo}>
						<IconRefresh className={busy ? "animate-spin" : ""} />
						{tl("Mesurer maintenant", "Measure Now")}
					</Button>
					<span className="text-sm text-muted-foreground">
						{tl("Dernière mesure :", "Last measured:")} {formatWhen(overview.demandCheckedAt)}.{" "}
						{tl(
							`Mise à jour automatique chaque mois. Coût indicatif : ${prices.aiTask + prices.googleTask} $ par marque et par mois, plus ${prices.aiKeyword} $ par mot-clé.`,
							`Updated automatically every month. Indicative cost: $${prices.aiTask + prices.googleTask} per brand per month, plus $${prices.aiKeyword} per keyword.`,
						)}
					</span>
				</div>
				<NoticeLine notice={notice} />
				{isPending ? <Skeleton className="h-48 w-full" /> : <DemandTable rows={data ?? []} />}
			</CardContent>
		</Card>
	);
}

type Idea = Awaited<ReturnType<typeof getPromptIdeasFn>>[number];

function IdeaRow({ brandId, idea, onChanged }: { brandId: string; idea: Idea; onChanged: () => Promise<void> }) {
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice>(null);
	const add = async () => {
		setBusy(true);
		try {
			const result = await addPromptIdeaFn({ data: { brandId, ideaId: idea.id } });
			if (result.ok) await onChanged();
			else setNotice({ ok: false, text: result.message });
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};
	const dismiss = async () => {
		setBusy(true);
		setNotice(null);
		try {
			await dismissPromptIdeaFn({ data: { brandId, ideaId: idea.id } });
			await onChanged();
		} catch (err) {
			setNotice({
				ok: false,
				text:
					err instanceof Error ? err.message : tl("Impossible d’écarter cette idée.", "Couldn’t dismiss this idea."),
			});
		} finally {
			setBusy(false);
		}
	};
	return (
		<TableRow>
			<TableCell className="max-w-96 whitespace-normal">
				<p className="font-medium">{idea.prompt}</p>
				<p className="text-xs text-muted-foreground">
					{sourceLabel(idea.source)} : « {idea.query} »
				</p>
				<NoticeLine notice={notice} />
			</TableCell>
			<TableCell className="font-semibold tabular-nums">{volumeText(idea.aiVolume)}</TableCell>
			<TableCell className="tabular-nums">{volumeText(idea.googleVolume)}</TableCell>
			<TableCell>
				<div className="flex gap-1">
					<Button size="sm" onClick={add} disabled={busy}>
						<IconPlus />
						{tl("Suivre", "Track")}
					</Button>
					<Button size="sm" variant="ghost" onClick={dismiss} disabled={busy} aria-label={tl("Écarter", "Dismiss")}>
						<IconX />
					</Button>
				</div>
			</TableCell>
		</TableRow>
	);
}

function IdeasCard({ brandId, overview }: { brandId: string; overview: ContentOverview }) {
	const queryClient = useQueryClient();
	const { data, isPending } = useQuery({
		queryKey: ["prompt-ideas", brandId],
		queryFn: () => getPromptIdeasFn({ data: { brandId } }),
	});
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice>(null);
	const changed = async () => {
		await queryClient.invalidateQueries({ queryKey: ["prompt-ideas", brandId] });
		await queryClient.invalidateQueries({ queryKey: ["prompt-demand", brandId] });
	};
	const research = async () => {
		setBusy(true);
		setNotice(null);
		try {
			const result = await researchPromptIdeasFn({ data: { brandId } });
			setNotice({
				ok: result.volumes,
				text: [
					tl(`${result.ideas} idée(s) trouvée(s).`, `${result.ideas} idea(s) found.`),
					result.volumeError ? demandMessage(result.volumeError) : "",
				].join(" "),
			});
			await changed();
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Recherche de prompts", "Prompt Research")}</CardTitle>
				<CardDescription>
					{tl(
						"Des questions que vous ne suivez pas encore, tirées de vos requêtes Search Console et Bing et des recherches que lancent les IA pour vous répondre. Les doublons de vos prompts sont écartés. Chaque ajout compte dans la limite de prompts de votre offre.",
						"Questions you don’t track yet, drawn from your Search Console and Bing queries and from the searches AI assistants run to answer you. Duplicates of your prompts are left out. Each one you add counts toward your plan’s prompt limit.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="flex flex-wrap items-center gap-3">
					<Button onClick={research} disabled={busy}>
						<IconSearch className={busy ? "animate-pulse" : ""} />
						{tl("Chercher des idées", "Find Ideas")}
					</Button>
					<span className="text-sm text-muted-foreground">
						{tl("Dernière recherche :", "Last research:")} {formatWhen(overview.ideasCheckedAt)}
					</span>
				</div>
				<NoticeLine notice={notice} />
				{isPending && <Skeleton className="h-32 w-full" />}
				{!isPending && (data ?? []).length === 0 && (
					<p className="text-sm text-muted-foreground">
						{tl(
							"Aucune idée pour l’instant. Reliez Search Console ou Bing (page Référencement) pour en obtenir davantage.",
							"No ideas yet. Link Search Console or Bing (Search engines page) to get more.",
						)}
					</p>
				)}
				{(data ?? []).length > 0 && (
					<div className="overflow-x-auto rounded-lg border">
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{tl("Prompt proposé", "Suggested Prompt")}</TableHead>
									<TableHead>{tl("Demande IA / mois", "AI Demand / Month")}</TableHead>
									<TableHead>{tl("Google / mois", "Google / Month")}</TableHead>
									<TableHead>
										<span className="sr-only">{tl("Actions", "Actions")}</span>
									</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{(data ?? []).map((idea) => (
									<IdeaRow key={idea.id} brandId={brandId} idea={idea} onChanged={changed} />
								))}
							</TableBody>
						</Table>
					</div>
				)}
			</CardContent>
		</Card>
	);
}

export function DemandTab({ brandId, overview }: { brandId: string; overview: ContentOverview }) {
	return (
		<div className="space-y-6">
			<DemandCard brandId={brandId} overview={overview} />
			<IdeasCard brandId={brandId} overview={overview} />
		</div>
	);
}
