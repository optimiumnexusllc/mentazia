/**
 * Keyword positions on Google and Bing for any keyword and market, next to the
 * competitors' and with Google's AI Overview: is it there, does it cite the brand?
 * Independent of Search Console, which only reports queries the site already shows for.
 */

import { IconArrowDownRight, IconArrowUpRight, IconRefresh, IconSparkles, IconX } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { Textarea } from "@workspace/ui/components/textarea";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";
import {
	addKeywordsFn,
	checkRanksFn,
	getRanksFn,
	type RanksView,
	removeKeywordsFn,
	setRankMarketFn,
} from "@/server/seo-data-fn";
import { dataForSeoMessage, formatNumber, formatWhen, lang } from "./labels";
import { NoticeLine, Section, Stat, shortUrl, useAction } from "./ui-parts";

type KeywordRow = RanksView["keywords"][number];
type EngineRank = NonNullable<KeywordRow["google"]>;

function Position({ rank, depth }: { rank: EngineRank | null; depth: number }) {
	if (!rank) return <span className="text-muted-foreground">—</span>;
	const position = rank.position;
	return (
		<span className="inline-flex items-center gap-1 whitespace-nowrap">
			<span
				className={cn(
					"font-semibold",
					position === null ? "font-normal text-muted-foreground" : position <= 3 ? "text-emerald-700" : "",
				)}
			>
				{position === null ? `> ${depth}` : position}
			</span>
			{rank.change !== null && rank.change !== 0 && (
				<span
					className={cn("inline-flex items-center text-xs", rank.change > 0 ? "text-emerald-700" : "text-rose-700")}
				>
					{rank.change > 0 ? <IconArrowUpRight className="size-3" /> : <IconArrowDownRight className="size-3" />}
					{Math.abs(rank.change)}
				</span>
			)}
		</span>
	);
}

function Overview({ rank }: { rank: EngineRank | null }) {
	const overview = rank?.aiOverview;
	if (!rank) return <span className="text-muted-foreground">—</span>;
	if (!overview) return <span className="text-xs text-muted-foreground">{tl("Aucun", "None")}</span>;
	if (overview.cited) {
		return (
			<span
				className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-900"
				title={overview.citedUrl ?? ""}
			>
				{tl("Vous cite", "Cites you")}
			</span>
		);
	}
	return (
		<span
			className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900"
			title={overview.competitors.join(", ")}
		>
			{overview.competitors.length > 0
				? tl(`Cite ${overview.competitors.join(", ")}`, `Cites ${overview.competitors.join(", ")}`)
				: tl("Ne vous cite pas", "Doesn’t cite you")}
		</span>
	);
}

function bestRival(rank: EngineRank | null): string {
	const ranked = (rank?.competitors ?? []).filter((rival) => rival.position !== null);
	const best = ranked.sort((a, b) => (a.position ?? 99) - (b.position ?? 99))[0];
	return best ? `${best.name} (${best.position})` : "—";
}

function MarketPicker({
	brandId,
	view,
	onChanged,
}: {
	brandId: string;
	view: RanksView;
	onChanged: () => Promise<void>;
}) {
	const save = async (next: Partial<RanksView["market"]>) => {
		const market = { ...view.market, ...next };
		await setRankMarketFn({
			data: { brandId, country: market.code, language: market.language as "fr" | "en", device: market.device },
		});
		await onChanged();
	};
	const countries = Object.fromEntries(view.markets.map((market) => [market.code, market.name]));
	return (
		<div className="flex flex-wrap items-end gap-3">
			<div className="space-y-1.5">
				<Label htmlFor="rank-country">{tl("Pays", "Country")}</Label>
				<Select items={countries} value={view.market.code} onValueChange={(code) => save({ code: String(code) })}>
					<SelectTrigger id="rank-country" className="w-48">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{view.markets.map((market) => (
							<SelectItem key={market.code} value={market.code}>
								{market.name}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
			<div className="space-y-1.5">
				<Label htmlFor="rank-language">{tl("Langue", "Language")}</Label>
				<Select
					items={{ fr: "Français", en: "English" }}
					value={view.market.language}
					onValueChange={(language) => save({ language: String(language) })}
				>
					<SelectTrigger id="rank-language" className="w-32">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="fr">Français</SelectItem>
						<SelectItem value="en">English</SelectItem>
					</SelectContent>
				</Select>
			</div>
			<div className="space-y-1.5">
				<Label htmlFor="rank-device">{tl("Appareil", "Device")}</Label>
				<Select
					items={{ mobile: tl("Mobile", "Mobile"), desktop: tl("Ordinateur", "Desktop") }}
					value={view.market.device}
					onValueChange={(device) => save({ device: device as "mobile" | "desktop" })}
				>
					<SelectTrigger id="rank-device" className="w-36">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="mobile">{tl("Mobile", "Mobile")}</SelectItem>
						<SelectItem value="desktop">{tl("Ordinateur", "Desktop")}</SelectItem>
					</SelectContent>
				</Select>
			</div>
		</div>
	);
}

function addedText(result: { added: number; skipped: number; check: { ok: boolean; code?: string } | null }): string {
	const parts = [tl(`${result.added} mot(s)-clé(s) ajouté(s).`, `${result.added} keyword(s) added.`)];
	if (result.skipped > 0)
		parts.push(
			tl(
				`${result.skipped} déjà suivi(s) ou au-delà de la limite.`,
				`${result.skipped} already followed or over the limit.`,
			),
		);
	if (result.check && !result.check.ok) parts.push(dataForSeoMessage(result.check.code ?? null));
	return parts.join(" ");
}

function AddKeywords({
	brandId,
	view,
	onChanged,
}: {
	brandId: string;
	view: RanksView;
	onChanged: () => Promise<void>;
}) {
	const [text, setText] = useState("");
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
	const add = async (value: string, source: "manual" | "search-console") => {
		setBusy(true);
		setNotice(null);
		try {
			const result = await addKeywordsFn({ data: { brandId, text: value, source } });
			setNotice({ ok: !result.check || result.check.ok, text: addedText(result) });
			if (source === "manual") setText("");
			await onChanged();
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};
	return (
		<div className="space-y-3">
			<div className="flex flex-col gap-2 md:flex-row md:items-start">
				<Textarea
					value={text}
					onChange={(event) => setText(event.target.value)}
					placeholder={tl(
						"Un mot-clé par ligne, par exemple : crédit pme abidjan",
						"One keyword per line, for example: sme loan abidjan",
					)}
					className="min-h-20 md:max-w-xl"
					aria-label={tl("Mots-clés à ajouter", "Keywords to add")}
				/>
				<Button disabled={busy || !text.trim()} onClick={() => add(text, "manual")}>
					{busy ? tl("Ajout et relevé…", "Adding and checking…") : tl("Ajouter", "Add")}
				</Button>
			</div>
			{view.suggestions.length > 0 && (
				<div className="space-y-1.5">
					<p className="text-xs text-muted-foreground">
						<IconSparkles className="mr-1 inline size-3.5" />
						{tl(
							"Suggestions tirées de vos requêtes Search Console et Bing (hors nom de marque) :",
							"Suggestions from your Search Console and Bing queries (brand name excluded):",
						)}
					</p>
					<div className="flex flex-wrap gap-1.5">
						{view.suggestions.map((suggestion) => (
							<button
								key={suggestion}
								type="button"
								disabled={busy}
								onClick={() => add(suggestion, "search-console")}
								className="rounded-full border px-2.5 py-0.5 text-xs hover:bg-muted"
							>
								+ {suggestion}
							</button>
						))}
					</div>
				</div>
			)}
			<NoticeLine notice={notice} />
		</div>
	);
}

function summaryOf(keywords: KeywordRow[]) {
	const google = keywords.map((keyword) => keyword.google).filter((rank): rank is EngineRank => rank !== null);
	const positions = google.map((rank) => rank.position).filter((position): position is number => position !== null);
	const overviews = google.filter((rank) => rank.aiOverview);
	return {
		top3: positions.filter((position) => position <= 3).length,
		top10: positions.filter((position) => position <= 10).length,
		average: positions.length ? positions.reduce((sum, position) => sum + position, 0) / positions.length : null,
		overviews: overviews.length,
		cited: overviews.filter((rank) => rank.aiOverview?.cited).length,
		checked: google.length,
	};
}

function KeywordTable({
	brandId,
	view,
	onChanged,
}: {
	brandId: string;
	view: RanksView;
	onChanged: () => Promise<void>;
}) {
	const remove = async (id: string) => {
		await removeKeywordsFn({ data: { brandId, ids: [id] } });
		await onChanged();
	};
	return (
		<div className="overflow-auto rounded-lg border">
			<Table>
				<TableHeader>
					<TableRow>
						<TableHead>{tl("Mot-clé", "Keyword")}</TableHead>
						<TableHead>Google</TableHead>
						<TableHead>{tl("Page classée", "Ranking page")}</TableHead>
						<TableHead>Bing</TableHead>
						<TableHead>AI Overview</TableHead>
						<TableHead>{tl("Meilleur concurrent", "Best competitor")}</TableHead>
						<TableHead className="w-10" />
					</TableRow>
				</TableHeader>
				<TableBody>
					{view.keywords.map((keyword) => (
						<TableRow key={keyword.id}>
							<TableCell className="max-w-64 font-medium">{keyword.keyword}</TableCell>
							<TableCell>
								<Position rank={keyword.google} depth={view.depth} />
							</TableCell>
							<TableCell className="max-w-48 truncate text-sm text-muted-foreground" title={keyword.google?.url ?? ""}>
								{keyword.google?.url ? shortUrl(keyword.google.url) : "—"}
							</TableCell>
							<TableCell>
								<Position rank={keyword.bing} depth={view.depth} />
							</TableCell>
							<TableCell>
								<Overview rank={keyword.google} />
							</TableCell>
							<TableCell className="whitespace-nowrap text-sm text-muted-foreground">
								{bestRival(keyword.google)}
							</TableCell>
							<TableCell>
								<Button
									variant="ghost"
									size="icon"
									className="size-7"
									aria-label={tl(`Ne plus suivre « ${keyword.keyword} »`, `Stop following “${keyword.keyword}”`)}
									onClick={() => remove(keyword.id)}
								>
									<IconX className="size-4" />
								</Button>
							</TableCell>
						</TableRow>
					))}
				</TableBody>
			</Table>
		</div>
	);
}

function errorNotice(view: RanksView) {
	if (!view.error) return null;
	if (!view.error.startsWith("partial:")) return { ok: false, text: dataForSeoMessage(view.error) };
	const failed = view.error.slice("partial:".length).split(",");
	return {
		ok: false,
		text: failed
			.map((entry) => {
				const [engine, code] = entry.split("=");
				return `${engine === "bing" ? "Bing" : "Google"} : ${dataForSeoMessage(code ?? null)}`;
			})
			.join(" "),
	};
}

export function RanksTab({ brandId }: { brandId: string }) {
	const queryClient = useQueryClient();
	const queryKey = ["seo-ranks", brandId];
	const { data: view, isPending, error } = useQuery({ queryKey, queryFn: () => getRanksFn({ data: { brandId } }) });
	const refresh = () => queryClient.invalidateQueries({ queryKey });
	const { busy, notice, act } = useAction(refresh, dataForSeoMessage);

	if (isPending) return <Skeleton className="h-96 w-full" />;
	if (error || !view) return <p className="text-sm text-destructive">{error?.message}</p>;
	const summary = summaryOf(view.keywords);

	return (
		<Card>
			<CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
				<div className="space-y-1.5">
					<CardTitle>{tl("Positions sur vos mots-clés", "Positions on your keywords")}</CardTitle>
					<CardDescription className="max-w-2xl">
						{tl(
							`Les mots-clés de votre choix, relevés chaque semaine sur Google et Bing dans le pays visé (top ${view.depth}), face à vos concurrents. Et pour chacun : Google affiche-t-il un AI Overview, et vous cite-t-il ?`,
							`Keywords of your choice, checked weekly on Google and Bing in your target country (top ${view.depth}), against your competitors. And for each: does Google show an AI Overview, and does it cite you?`,
						)}
					</CardDescription>
				</div>
				{view.configured && view.keywords.length > 0 && (
					<Button
						variant="outline"
						size="sm"
						disabled={busy}
						className="shrink-0"
						onClick={() => act(() => checkRanksFn({ data: { brandId } }))}
					>
						<IconRefresh className={cn("size-4", busy && "animate-spin")} />
						{tl("Relever maintenant", "Check now")}
					</Button>
				)}
			</CardHeader>
			<CardContent className="space-y-5">
				{!view.configured && <p className="rounded-lg bg-muted p-3 text-sm">{dataForSeoMessage("not-configured")}</p>}
				<MarketPicker brandId={brandId} view={view} onChanged={refresh} />
				<Section
					title={tl(
						`Mots-clés suivis (${view.keywords.length} sur ${view.limit})`,
						`Followed keywords (${view.keywords.length} of ${view.limit})`,
					)}
				>
					<AddKeywords brandId={brandId} view={view} onChanged={refresh} />
				</Section>
				<NoticeLine notice={notice ?? errorNotice(view)} />
				{view.keywords.length > 0 && (
					<>
						<div className="grid grid-cols-2 gap-3 md:grid-cols-4">
							<Stat label={tl("Top 3 Google", "Google top 3")} value={formatNumber(summary.top3)} />
							<Stat label={tl("Top 10 Google", "Google top 10")} value={formatNumber(summary.top10)} />
							<Stat
								label={tl("Position moyenne (classés)", "Average position (ranked)")}
								value={
									summary.average === null
										? "—"
										: summary.average.toLocaleString(lang() === "en" ? "en-GB" : "fr-FR", { maximumFractionDigits: 1 })
								}
							/>
							<Stat
								label={tl("AI Overviews qui vous citent", "AI Overviews citing you")}
								value={`${formatNumber(summary.cited)} / ${formatNumber(summary.overviews)}`}
							/>
						</div>
						{view.checkedAt && (
							<p className="text-xs text-muted-foreground">
								{tl(
									`Dernier relevé : ${formatWhen(view.checkedAt)}. Prochain relevé automatique dans la semaine. Les flèches comparent au relevé précédent.`,
									`Last check: ${formatWhen(view.checkedAt)}. Next automatic check within the week. Arrows compare with the previous check.`,
								)}
							</p>
						)}
						<KeywordTable brandId={brandId} view={view} onChanged={refresh} />
					</>
				)}
			</CardContent>
		</Card>
	);
}
