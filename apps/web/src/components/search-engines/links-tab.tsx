/**
 * Inbound links from three sources: the pages AI assistants cite (read directly,
 * free), DataForSEO's index of the whole web (referring domains, gains and losses,
 * competitors, link gap), and what Bing Webmaster Tools reports.
 */

import { IconRefresh } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { cn } from "@workspace/ui/lib/utils";
import { getLinksFn, type LinksView, syncBacklinksFn, syncCitedSourcesFn } from "@/server/seo-data-fn";
import { dataForSeoMessage, formatNumber, formatWhen } from "./labels";
import { NoticeLine, Section, Stat, shortUrl, useAction } from "./ui-parts";

type Cited = NonNullable<LinksView["cited"]>["sources"][number];
type Backlinks = NonNullable<LinksView["backlinks"]>;

const VERDICTS: Record<Cited["verdict"], { text: () => string; tone: string }> = {
	link: { text: () => tl("Lien vers vous", "Links to you"), tone: "bg-emerald-100 text-emerald-900" },
	mention: { text: () => tl("Vous cite sans lien", "Names you, no link"), tone: "bg-sky-100 text-sky-900" },
	absent: { text: () => tl("Ne vous cite pas", "Doesn’t name you"), tone: "bg-rose-100 text-rose-900" },
	unreachable: { text: () => tl("Illisible", "Unreadable"), tone: "bg-muted text-muted-foreground" },
};

function CitedSources({
	brandId,
	view,
	onChanged,
}: {
	brandId: string;
	view: LinksView;
	onChanged: () => Promise<void>;
}) {
	const { busy, notice, act } = useAction(onChanged, () => "");
	const sources = view.cited?.sources ?? [];
	const count = (verdict: Cited["verdict"]) => sources.filter((source) => source.verdict === verdict).length;
	const targets = sources.filter((source) => source.verdict === "absent" && source.competitors.length > 0).length;
	return (
		<Card>
			<CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
				<div className="space-y-1.5">
					<CardTitle>{tl("Les pages que les IA citent sur vos sujets", "The pages AI cites on your topics")}</CardTitle>
					<CardDescription className="max-w-2xl">
						{tl(
							"Les liens qui comptent le plus pour le GEO : ceux des pages que ChatGPT, Perplexity ou Gemini citent quand on leur pose vos questions. Mentazia lit chacune et vérifie si elle parle de vous, et de vos concurrents.",
							"The links that matter most for GEO: those on the pages ChatGPT, Perplexity or Gemini cite when asked your questions. Mentazia reads each one and checks whether it names you, and your competitors.",
						)}
					</CardDescription>
				</div>
				<Button
					variant="outline"
					size="sm"
					disabled={busy}
					className="shrink-0"
					onClick={() => act(() => syncCitedSourcesFn({ data: { brandId } }))}
				>
					<IconRefresh className={cn("size-4", busy && "animate-spin")} />
					{view.cited ? tl("Relire les pages", "Read again") : tl("Analyser", "Analyze")}
				</Button>
			</CardHeader>
			<CardContent className="space-y-4">
				<NoticeLine notice={notice} />
				{!view.cited ? (
					<p className="text-sm text-muted-foreground">
						{tl(
							"Première analyse cette semaine, ou maintenant avec le bouton.",
							"First analysis this week, or now with the button.",
						)}
					</p>
				) : sources.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						{tl(
							`Aucune page extérieure citée par les IA sur les ${view.cited.periodDays} derniers jours.`,
							`No outside page cited by AI in the last ${view.cited.periodDays} days.`,
						)}
					</p>
				) : (
					<>
						<div className="grid grid-cols-2 gap-3 md:grid-cols-4">
							<Stat label={tl("Pages analysées", "Pages read")} value={formatNumber(sources.length)} />
							<Stat label={tl("Avec un lien vers vous", "Linking to you")} value={formatNumber(count("link"))} />
							<Stat label={tl("Vous citent sans lien", "Naming you, no link")} value={formatNumber(count("mention"))} />
							<Stat
								label={tl("Citent un concurrent, pas vous", "Name a competitor, not you")}
								value={formatNumber(targets)}
							/>
						</div>
						<p className="text-xs text-muted-foreground">
							{tl(
								`Pages citées par les IA sur ${view.cited.periodDays} jours, lues le ${formatWhen(view.cited.fetchedAt)}. Priorité : celles qui citent un concurrent mais pas vous, puis celles qui vous citent sans lien.`,
								`Pages cited by AI over ${view.cited.periodDays} days, read ${formatWhen(view.cited.fetchedAt)}. Priority: those naming a competitor but not you, then those naming you without a link.`,
							)}
						</p>
						<div className="max-h-[32rem] overflow-auto rounded-lg border">
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{tl("Page citée", "Cited page")}</TableHead>
										<TableHead className="text-right">{tl("Citations", "Citations")}</TableHead>
										<TableHead>{tl("Vous", "You")}</TableHead>
										<TableHead>{tl("Concurrents présents", "Competitors present")}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{sources.map((source) => {
										const verdict = VERDICTS[source.verdict];
										return (
											<TableRow key={source.url}>
												<TableCell className="max-w-80">
													<a
														href={source.url}
														target="_blank"
														rel="noreferrer"
														className="block truncate font-medium hover:underline"
														title={source.url}
													>
														{source.title || shortUrl(source.url)}
													</a>
													<span className="text-xs text-muted-foreground">{source.domain}</span>
												</TableCell>
												<TableCell className="text-right">{formatNumber(source.citations)}</TableCell>
												<TableCell>
													<span
														className={cn(
															"whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium",
															verdict.tone,
														)}
													>
														{verdict.text()}
													</span>
												</TableCell>
												<TableCell className="text-sm text-muted-foreground">
													{source.competitors.join(", ") || "—"}
												</TableCell>
											</TableRow>
										);
									})}
								</TableBody>
							</Table>
						</div>
					</>
				)}
			</CardContent>
		</Card>
	);
}

function DomainList({
	items,
	empty,
	date,
}: {
	items: Backlinks["top"];
	empty: string;
	date?: "firstSeen" | "lostDate";
}) {
	if (items.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
	return (
		<ul className="max-h-80 divide-y overflow-auto rounded-lg border text-sm">
			{items.slice(0, 25).map((item) => (
				<li key={item.domain} className="flex justify-between gap-3 px-3 py-2">
					<span className="truncate">{item.domain}</span>
					<span className="shrink-0 text-muted-foreground">
						{date ? formatWhen(item[date]).split(",")[0] : tl(`autorité ${item.rank}`, `authority ${item.rank}`)}
					</span>
				</li>
			))}
		</ul>
	);
}

function Comparison({ data }: { data: Backlinks }) {
	const rows = [
		{ ...data.brand, name: tl("Vous", "You"), own: true },
		...data.competitors.map((rival) => ({ ...rival, own: false })),
	];
	return (
		<div className="overflow-auto rounded-lg border">
			<Table>
				<TableHeader>
					<TableRow>
						<TableHead>{tl("Site", "Site")}</TableHead>
						<TableHead className="text-right">{tl("Domaines référents", "Referring domains")}</TableHead>
						<TableHead className="text-right">{tl("Liens", "Links")}</TableHead>
						<TableHead className="text-right">{tl("Autorité /100", "Authority /100")}</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{rows.map((row) => (
						<TableRow key={`${row.name}-${row.target}`} className={row.own ? "bg-muted/50 font-medium" : ""}>
							<TableCell>
								{row.name} <span className="text-xs text-muted-foreground">{row.target}</span>
							</TableCell>
							<TableCell className="text-right">
								{formatNumber(row.referringMainDomains || row.referringDomains)}
							</TableCell>
							<TableCell className="text-right">{formatNumber(row.backlinks)}</TableCell>
							<TableCell className="text-right">{row.rank}</TableCell>
						</TableRow>
					))}
				</TableBody>
			</Table>
		</div>
	);
}

function LinkIndex({ brandId, view, onChanged }: { brandId: string; view: LinksView; onChanged: () => Promise<void> }) {
	const { busy, notice, act } = useAction(onChanged, dataForSeoMessage);
	const data = view.backlinks;
	return (
		<Card>
			<CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
				<div className="space-y-1.5">
					<CardTitle>{tl("Liens entrants sur tout le web", "Inbound links across the web")}</CardTitle>
					<CardDescription className="max-w-2xl">
						{tl(
							"Les sites qui font un lien vers vous, ceux gagnés et perdus ce mois-ci, la comparaison avec vos concurrents, et surtout les sites qui leur font un lien mais pas à vous. Source : l’index de liens DataForSEO, mis à jour chaque semaine.",
							"The sites linking to you, those gained and lost this month, how you compare with competitors, and above all the sites linking to them but not to you. Source: DataForSEO’s link index, refreshed weekly.",
						)}
					</CardDescription>
				</div>
				{view.configured && (
					<Button
						variant="outline"
						size="sm"
						disabled={busy}
						className="shrink-0"
						onClick={() => act(() => syncBacklinksFn({ data: { brandId } }))}
					>
						<IconRefresh className={cn("size-4", busy && "animate-spin")} />
						{data ? tl("Actualiser", "Refresh") : tl("Analyser mes liens", "Analyze my links")}
					</Button>
				)}
			</CardHeader>
			<CardContent className="space-y-5">
				{!view.configured && <p className="rounded-lg bg-muted p-3 text-sm">{dataForSeoMessage("not-configured")}</p>}
				<NoticeLine
					notice={notice ?? (view.backlinksError ? { ok: false, text: dataForSeoMessage(view.backlinksError) } : null)}
				/>
				{view.configured && !data && (
					<p className="text-sm text-muted-foreground">
						{tl(
							"Lancez une première analyse : elle sera ensuite renouvelée chaque semaine.",
							"Run a first analysis: it is then renewed every week.",
						)}
					</p>
				)}
				{data && (
					<>
						<div className="grid grid-cols-2 gap-3 md:grid-cols-4">
							<Stat
								label={tl("Domaines référents", "Referring domains")}
								value={formatNumber(data.brand.referringMainDomains || data.brand.referringDomains)}
							/>
							<Stat label={tl("Liens", "Links")} value={formatNumber(data.brand.backlinks)} />
							<Stat label={tl("Autorité /100", "Authority /100")} value={String(data.brand.rank)} />
							<Stat
								label={tl("Gagnés / perdus (30 j)", "Gained / lost (30 d)")}
								value={`+${data.gained.length} / −${data.lost.length}`}
							/>
						</div>
						<p className="text-xs text-muted-foreground">
							{tl(`Relevé le ${formatWhen(data.fetchedAt)}.`, `Fetched ${formatWhen(data.fetchedAt)}.`)}
							{data.brand.brokenBacklinks > 0 &&
								tl(
									` ${formatNumber(data.brand.brokenBacklinks)} lien(s) pointent vers des pages en erreur : redirigez-les pour ne pas les perdre.`,
									` ${formatNumber(data.brand.brokenBacklinks)} link(s) point to broken pages: redirect them so they are not lost.`,
								)}
						</p>
						{data.competitors.length > 0 && (
							<Section title={tl("Vous et vos concurrents", "You and your competitors")}>
								<Comparison data={data} />
							</Section>
						)}
						<Section
							title={tl(
								"Sites qui font un lien vers vos concurrents, pas vers vous",
								"Sites linking to your competitors, not to you",
							)}
						>
							{data.gap.length === 0 ? (
								<p className="text-sm text-muted-foreground">
									{data.competitors.length === 0
										? tl(
												"Ajoutez des concurrents avec leur site pour voir ces opportunités.",
												"Add competitors with their site to see these opportunities.",
											)
										: tl("Aucun écart notable.", "No notable gap.")}
								</p>
							) : (
								<ul className="max-h-96 divide-y overflow-auto rounded-lg border text-sm">
									{data.gap.map((item) => (
										<li key={item.domain} className="flex justify-between gap-3 px-3 py-2">
											<span className="truncate font-medium">{item.domain}</span>
											<span className="shrink-0 text-muted-foreground">
												{item.competitors.join(", ")} · {tl(`autorité ${item.rank}`, `authority ${item.rank}`)}
											</span>
										</li>
									))}
								</ul>
							)}
						</Section>
						<div className="grid gap-6 lg:grid-cols-3">
							<Section title={tl("Vos meilleurs domaines référents", "Your best referring domains")}>
								<DomainList items={data.top} empty={tl("Aucun lien connu.", "No known link.")} />
							</Section>
							<Section title={tl("Gagnés ce mois-ci", "Gained this month")}>
								<DomainList
									items={data.gained}
									date="firstSeen"
									empty={tl("Aucun nouveau domaine.", "No new domain.")}
								/>
							</Section>
							<Section title={tl("Perdus ce mois-ci", "Lost this month")}>
								<DomainList items={data.lost} date="lostDate" empty={tl("Aucun domaine perdu.", "No domain lost.")} />
							</Section>
						</div>
					</>
				)}
			</CardContent>
		</Card>
	);
}

function BingLinks({ view }: { view: LinksView }) {
	if (!view.bingLinked || !view.bing) return null;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Ce que Bing voit", "What Bing sees")}</CardTitle>
				<CardDescription>
					{tl(
						"Vos pages qui reçoivent le plus de liens, selon Bing Webmaster Tools.",
						"Your pages receiving the most links, according to Bing Webmaster Tools.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				{view.bing.pages.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						{tl("Aucun lien entrant connu de Bing.", "No inbound link known to Bing.")}
					</p>
				) : (
					<ul className="divide-y rounded-lg border text-sm">
						{view.bing.pages.slice(0, 10).map((page) => (
							<li key={page.url} className="flex justify-between gap-3 px-3 py-2">
								<span className="truncate" title={page.url}>
									{shortUrl(page.url)}
								</span>
								<span className="shrink-0 font-medium">
									{formatNumber(page.links)} {tl("liens", "links")}
								</span>
							</li>
						))}
					</ul>
				)}
			</CardContent>
		</Card>
	);
}

export function LinksTab({ brandId }: { brandId: string }) {
	const queryClient = useQueryClient();
	const queryKey = ["seo-links", brandId];
	const { data: view, isPending, error } = useQuery({ queryKey, queryFn: () => getLinksFn({ data: { brandId } }) });
	const refresh = () => queryClient.invalidateQueries({ queryKey });
	if (isPending) return <Skeleton className="h-96 w-full" />;
	if (error || !view) return <p className="text-sm text-destructive">{error?.message}</p>;
	return (
		<div className="space-y-6">
			<CitedSources brandId={brandId} view={view} onChanged={refresh} />
			<LinkIndex brandId={brandId} view={view} onChanged={refresh} />
			<BingLinks view={view} />
		</div>
	);
}
