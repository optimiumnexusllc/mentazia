/** "Live": what the continuous collection gathered, day by day. */

import { IconAlertTriangle, IconShieldCheck } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import type { AiTrafficLive, Recommendation, RobotsReport } from "@workspace/lib/ai-bots";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import type { ReactNode } from "react";
import { AI_TRAFFIC_WINDOWS } from "@/lib/ai-traffic-windows";
import type { AiTrafficAlert } from "@/server/ai-traffic-fn";
import { DailyStackChart, type Series, shortDay } from "./daily-stack-chart";
import { changeLabel, formatBytes, formatNumber, formatValues, kindLabel } from "./format";
import { AlertsCard, FreshnessCard, RecommendationsCard, RobotsCard, StatusCard } from "./insights-cards";

const PERCENT = 100;

function Change({ current, previous }: { current: number; previous: number }) {
	if (!previous) return null;
	return (
		<span className="text-sm font-medium text-muted-foreground">
			<span className="sr-only">{tl("Par rapport à la période précédente : ", "Against the previous period: ")}</span>
			{changeLabel(current, previous)}
		</span>
	);
}

function Tile({ label, value, hint, change }: { label: string; value: string; hint?: ReactNode; change?: ReactNode }) {
	return (
		<Card>
			<CardContent className="space-y-1 pt-5">
				<p className="text-xs font-medium text-muted-foreground uppercase">{label}</p>
				<p className="flex items-baseline gap-2 text-3xl font-bold tabular-nums">
					{value}
					{change}
				</p>
				{hint && <div className="text-xs text-muted-foreground">{hint}</div>}
			</CardContent>
		</Card>
	);
}

function WindowPicker({ days, onChange }: { days: number; onChange: (days: number) => void }) {
	return (
		<fieldset className="flex items-center gap-1">
			<legend className="sr-only">{tl("Période", "Period")}</legend>
			{AI_TRAFFIC_WINDOWS.map((n) => (
				<Button
					key={n}
					size="sm"
					variant={n === days ? "default" : "outline"}
					aria-pressed={n === days}
					onClick={() => onChange(n)}
				>
					{tl(`${n} jours`, `${n} Days`)}
				</Button>
			))}
		</fieldset>
	);
}

function CrawlerTable({ live }: { live: AiTrafficLive }) {
	if (live.crawlers.length === 0) {
		return (
			<p className="text-sm text-muted-foreground">
				{tl("Aucun passage de robot IA sur la période.", "No AI crawler visit in this period.")}
			</p>
		);
	}
	return (
		<div className="overflow-x-auto">
			<Table>
				<TableHeader>
					<TableRow>
						<TableHead>Robot</TableHead>
						<TableHead>{tl("Rôle", "Role")}</TableHead>
						<TableHead className="text-right">{tl("Passages", "Visits")}</TableHead>
						<TableHead className="text-right">{tl("Vérifiés", "Verified")}</TableHead>
						<TableHead className="text-right">{tl("Période préc.", "Previous")}</TableHead>
						<TableHead className="text-right">{tl("Redirections", "Redirects")}</TableHead>
						<TableHead className="text-right">{tl("Erreurs", "Errors")}</TableHead>
						<TableHead className="text-right">{tl("Bloqués", "Blocked")}</TableHead>
						<TableHead className="text-right">{tl("Poids moyen", "Avg. Size")}</TableHead>
						<TableHead className="text-right">{tl("Temps moyen", "Avg. Time")}</TableHead>
						<TableHead className="text-right">{tl("Imitations", "Impostors")}</TableHead>
						<TableHead>{tl("Dernier passage", "Last Visit")}</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{live.crawlers.map((c) => (
						<TableRow key={c.id}>
							<TableCell>
								<p className="font-medium">{c.name}</p>
								<p className="text-xs text-muted-foreground">{c.owner}</p>
							</TableCell>
							<TableCell>
								<Badge variant={c.kind === "training" ? "secondary" : "default"}>{kindLabel(c.kind)}</Badge>
							</TableCell>
							<TableCell className="text-right tabular-nums">{formatNumber(c.hits)}</TableCell>
							<TableCell className="text-right tabular-nums">
								{formatNumber(c.verified)}
								{c.signed > 0 && (
									<span className="block text-xs text-muted-foreground">
										{tl(`${formatNumber(c.signed)} signés`, `${formatNumber(c.signed)} signed`)}
									</span>
								)}
							</TableCell>
							<TableCell className="text-right tabular-nums">{formatNumber(c.previousHits)}</TableCell>
							<TableCell className="text-right tabular-nums">{formatNumber(c.redirects)}</TableCell>
							<TableCell
								className={c.errors > 0 ? "text-right text-destructive tabular-nums" : "text-right tabular-nums"}
							>
								{formatNumber(c.errors)}
							</TableCell>
							<TableCell
								className={c.blocked > 0 ? "text-right text-destructive tabular-nums" : "text-right tabular-nums"}
							>
								{formatNumber(c.blocked)}
							</TableCell>
							<TableCell className="text-right tabular-nums">{formatBytes(c.avgBytes)}</TableCell>
							<TableCell className="text-right tabular-nums">
								{c.avgMs === null ? "—" : `${formatNumber(c.avgMs)} ms`}
							</TableCell>
							<TableCell className="text-right tabular-nums">{formatNumber(c.spoofed)}</TableCell>
							<TableCell className="text-sm">{c.lastDay ? shortDay(c.lastDay) : "—"}</TableCell>
						</TableRow>
					))}
				</TableBody>
			</Table>
		</div>
	);
}

function PathList({ rows, empty }: { rows: Array<{ label: string; count: number }>; empty: string }) {
	if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
	return (
		<ul className="space-y-1.5 text-sm">
			{rows.map((row) => (
				<li key={row.label} className="flex items-center justify-between gap-3">
					<span className="truncate font-mono text-xs">{row.label}</span>
					<span className="shrink-0 font-semibold tabular-nums">{formatNumber(row.count)}</span>
				</li>
			))}
		</ul>
	);
}

function LandingTable({ live }: { live: AiTrafficLive }) {
	if (live.landingPages.length === 0) {
		return (
			<p className="text-sm text-muted-foreground">{tl("Aucune visite venue d’une IA.", "No visit from an AI.")}</p>
		);
	}
	const withGoogle = live.landingPages.some((page) => page.googleClicks !== null);
	return (
		<Table>
			<TableHeader>
				<TableRow>
					<TableHead>Page</TableHead>
					<TableHead className="text-right">{tl("Visites IA", "AI Visits")}</TableHead>
					{withGoogle && <TableHead className="text-right">{tl("Clics Google", "Google Clicks")}</TableHead>}
					{withGoogle && <TableHead className="text-right">{tl("Part IA", "AI Share")}</TableHead>}
				</TableRow>
			</TableHeader>
			<TableBody>
				{live.landingPages.map((page) => (
					<TableRow key={page.path}>
						<TableCell className="max-w-56 truncate font-mono text-xs">{page.path}</TableCell>
						<TableCell className="text-right tabular-nums">{formatNumber(page.visits)}</TableCell>
						{withGoogle && (
							<TableCell className="text-right tabular-nums">
								{page.googleClicks === null ? "—" : formatNumber(page.googleClicks)}
							</TableCell>
						)}
						{withGoogle && (
							<TableCell className="text-right tabular-nums">
								{page.share === null ? "—" : `${formatNumber(page.share * PERCENT)} %`}
							</TableCell>
						)}
					</TableRow>
				))}
			</TableBody>
		</Table>
	);
}

function AssistantTable({ live }: { live: AiTrafficLive }) {
	if (live.assistants.length === 0) {
		return (
			<p className="text-sm text-muted-foreground">
				{tl("Aucune visite venue d’une IA sur la période.", "No visit from an AI in this period.")}
			</p>
		);
	}
	return (
		<Table>
			<TableHeader>
				<TableRow>
					<TableHead>{tl("Assistant", "Assistant")}</TableHead>
					<TableHead className="text-right">{tl("Visites", "Visits")}</TableHead>
					<TableHead className="text-right">{tl("Évolution", "Change")}</TableHead>
					<TableHead className="text-right">{tl("Conversions", "Conversions")}</TableHead>
					<TableHead className="text-right">{tl("Taux", "Rate")}</TableHead>
					<TableHead className="text-right">{tl("Valeur", "Value")}</TableHead>
				</TableRow>
			</TableHeader>
			<TableBody>
				{live.assistants.map((a) => (
					<TableRow key={a.id}>
						<TableCell className="font-medium">{a.label}</TableCell>
						<TableCell className="text-right tabular-nums">{formatNumber(a.visits)}</TableCell>
						<TableCell className="text-right tabular-nums">{changeLabel(a.visits, a.previousVisits)}</TableCell>
						<TableCell className="text-right tabular-nums">{formatNumber(a.conversions)}</TableCell>
						<TableCell className="text-right tabular-nums">
							{a.visits > 0 ? `${formatNumber((a.conversions / a.visits) * PERCENT)} %` : "—"}
						</TableCell>
						<TableCell className="text-right tabular-nums">{formatValues(a.values)}</TableCell>
					</TableRow>
				))}
			</TableBody>
		</Table>
	);
}

function Ga4Card({ live }: { live: AiTrafficLive }) {
	if (live.ga4.length === 0) return null;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Google Analytics 4", "Google Analytics 4")}</CardTitle>
				<CardDescription>
					{tl(
						"Sessions et événements clés que GA4 attribue à une source IA (28 derniers jours au plus, actualisés chaque nuit).",
						"Sessions and key events GA4 attributes to an AI source (last 28 days at most, refreshed nightly).",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{tl("Source", "Source")}</TableHead>
							<TableHead className="text-right">{tl("Sessions", "Sessions")}</TableHead>
							<TableHead className="text-right">{tl("Événements clés", "Key Events")}</TableHead>
							<TableHead className="text-right">{tl("Revenu", "Revenue")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{live.ga4.map((row) => (
							<TableRow key={row.id}>
								<TableCell className="font-medium">{row.label}</TableCell>
								<TableCell className="text-right tabular-nums">{formatNumber(row.sessions)}</TableCell>
								<TableCell className="text-right tabular-nums">{formatNumber(row.keyEvents)}</TableCell>
								<TableCell className="text-right tabular-nums">{formatNumber(row.revenue)}</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
				<p className="mt-2 text-xs text-muted-foreground">
					{tl("Le revenu est dans la devise de votre propriété GA4.", "Revenue is in your GA4 property’s currency.")}
				</p>
			</CardContent>
		</Card>
	);
}

function crawlerSeries(): Series[] {
	return [
		{ key: "live", label: kindLabel("live") },
		{ key: "index", label: kindLabel("index") },
		{ key: "training", label: kindLabel("training") },
		{ key: "agent", label: kindLabel("agent") },
	];
}

function visitSeries(live: AiTrafficLive): Series[] {
	const labels = new Map(live.assistants.map((a) => [a.id, a.label]));
	return live.visitSeries.map((key) => ({
		key,
		label: key === "other" ? tl("Autres", "Other") : (labels.get(key) ?? key),
	}));
}

function Summary({ live }: { live: AiTrafficLive }) {
	const t = live.totals;
	const errorRate = t.crawlerHits > 0 ? Math.round((t.errorHits / t.crawlerHits) * PERCENT) : 0;
	const values = live.assistants.flatMap((a) => a.values);
	const merged = [
		...values.reduce((map, v) => map.set(v.currency, (map.get(v.currency) ?? 0) + v.amount), new Map<string, number>()),
	].map(([currency, amount]) => ({ currency, amount }));
	return (
		<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
			<Tile
				label={tl("Passages de robots IA", "AI Crawler Visits")}
				value={formatNumber(t.crawlerHits)}
				change={<Change current={t.crawlerHits} previous={live.previous.crawlerHits} />}
				hint={
					<span className="inline-flex items-center gap-1">
						<IconShieldCheck className="size-3.5" aria-hidden />
						{tl(
							`${formatNumber(t.verifiedHits)} vérifiés par leur adresse IP`,
							`${formatNumber(t.verifiedHits)} verified by IP address`,
						)}
					</span>
				}
			/>
			<Tile
				label={tl("Visites venues des IA", "Visits From AI")}
				value={formatNumber(t.visits)}
				change={<Change current={t.visits} previous={live.previous.visits} />}
				hint={tl("ChatGPT, Perplexity, Gemini, Copilot…", "ChatGPT, Perplexity, Gemini, Copilot…")}
			/>
			<Tile
				label={tl("Conversions attribuées", "Attributed Conversions")}
				value={formatNumber(t.conversions)}
				change={<Change current={t.conversions} previous={live.previous.conversions} />}
				hint={merged.length > 0 ? formatValues(merged) : tl("Aucune valeur déclarée", "No value reported")}
			/>
			<Tile
				label={tl("Erreurs servies aux robots", "Errors Served to Crawlers")}
				value={`${errorRate} %`}
				hint={
					t.spoofedHits > 0 ? (
						<span className="inline-flex items-center gap-1">
							<IconAlertTriangle className="size-3.5" aria-hidden />
							{tl(
								`${formatNumber(t.spoofedHits)} imitations écartées`,
								`${formatNumber(t.spoofedHits)} impostors left out`,
							)}
						</span>
					) : (
						tl(`${formatNumber(t.errorHits)} pages illisibles`, `${formatNumber(t.errorHits)} unreadable pages`)
					)
				}
			/>
		</div>
	);
}

export function LiveTab({
	live,
	alerts,
	robots,
	recommendations,
	days,
	onDaysChange,
	hasData,
	onSetup,
}: {
	live: AiTrafficLive;
	alerts: AiTrafficAlert[];
	robots: RobotsReport;
	recommendations: Recommendation[];
	days: number;
	onDaysChange: (days: number) => void;
	hasData: boolean;
	onSetup: () => void;
}) {
	if (!hasData) {
		return (
			<Card>
				<CardContent className="space-y-3 pt-6">
					<p className="font-medium">{tl("Aucune donnée reçue pour l’instant.", "No data received yet.")}</p>
					<p className="text-sm text-muted-foreground">
						{tl(
							"Installez l’extension WordPress, le script ou l’envoi de journaux : les passages des robots IA et les visites venues des IA s’afficheront ici, jour par jour.",
							"Install the WordPress plugin, the script or the log upload: AI crawler visits and visits from AI will show here, day by day.",
						)}
					</p>
					<Button onClick={onSetup}>{tl("Voir l’installation", "See Installation")}</Button>
				</CardContent>
			</Card>
		);
	}
	return (
		<div className="space-y-6">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<p className="text-sm text-muted-foreground">
					{tl(
						`Du ${shortDay(live.from)} au ${shortDay(live.to)} (UTC).`,
						`${shortDay(live.from)} to ${shortDay(live.to)} (UTC).`,
					)}
				</p>
				<WindowPicker days={days} onChange={onDaysChange} />
			</div>
			<Summary live={live} />
			<div className="grid gap-6 xl:grid-cols-2">
				<AlertsCard alerts={alerts} live={live} />
				<RobotsCard robots={robots} live={live} />
			</div>
			<RecommendationsCard items={recommendations} />
			<div className="grid gap-6 xl:grid-cols-2">
				<Card>
					<CardHeader>
						<CardTitle>{tl("Passages des robots IA par jour", "AI Crawler Visits per Day")}</CardTitle>
						<CardDescription>
							{tl(
								"Réponse en direct : une IA lit votre page pour répondre à quelqu’un maintenant. Indexation : elle l’ajoute à son moteur de recherche. Entraînement : elle nourrit un futur modèle.",
								"Live answers: an AI reads your page to answer someone now. Indexing: it adds it to its search engine. Training: it feeds a future model.",
							)}
						</CardDescription>
					</CardHeader>
					<CardContent>
						<DailyStackChart
							data={live.crawlerDays}
							series={crawlerSeries()}
							caption={tl("Passages des robots IA par jour et par rôle", "AI crawler visits per day and role")}
						/>
					</CardContent>
				</Card>
				<Card>
					<CardHeader>
						<CardTitle>{tl("Visites venues des IA par jour", "Visits From AI per Day")}</CardTitle>
						<CardDescription>
							{tl(
								"Des personnes qui ont cliqué vers votre site depuis la réponse d’un assistant.",
								"People who clicked through to your site from an assistant’s answer.",
							)}
						</CardDescription>
					</CardHeader>
					<CardContent>
						{live.visitSeries.length === 0 ? (
							<p className="text-sm text-muted-foreground">
								{tl("Aucune visite venue d’une IA sur la période.", "No visit from an AI in this period.")}
							</p>
						) : (
							<DailyStackChart
								data={live.visitDays}
								series={visitSeries(live)}
								caption={tl("Visites venues des IA par jour et par assistant", "Visits from AI per day and assistant")}
							/>
						)}
					</CardContent>
				</Card>
			</div>
			<Card>
				<CardHeader>
					<CardTitle>{tl("Robots IA", "AI Crawlers")}</CardTitle>
					<CardDescription>
						{tl(
							"« Vérifiés » : l’adresse IP appartient aux plages publiées par l’éditeur du robot. « Imitations » : un robot se fait passer pour un autre ; il est exclu des totaux.",
							"“Verified”: the IP address is in the ranges the crawler’s owner publishes. “Impostors”: a bot posing as another; left out of the totals.",
						)}
					</CardDescription>
				</CardHeader>
				<CardContent>
					<CrawlerTable live={live} />
				</CardContent>
			</Card>
			<div className="grid gap-6 lg:grid-cols-2">
				<Card>
					<CardHeader>
						<CardTitle>{tl("Pages les plus lues par les IA", "Pages AI Reads Most")}</CardTitle>
					</CardHeader>
					<CardContent>
						<PathList
							rows={live.topPages.map((p) => ({ label: p.path, count: p.hits }))}
							empty={tl("Aucune page lue.", "No page read.")}
						/>
					</CardContent>
				</Card>
				<Card className={live.errorPages.length > 0 ? "border-destructive/40" : undefined}>
					<CardHeader>
						<CardTitle>{tl("Erreurs servies aux robots IA", "Errors Served to AI Crawlers")}</CardTitle>
						<CardDescription>
							{tl(
								"Les robots ont demandé ces pages et reçu une erreur : corrigez-les ou redirigez-les en priorité.",
								"Crawlers asked for these pages and got an error: fix or redirect them first.",
							)}
						</CardDescription>
					</CardHeader>
					<CardContent>
						<PathList
							rows={live.errorPages.map((p) => ({ label: `${p.status} ${p.path}`, count: p.hits }))}
							empty={tl("Aucune erreur : bravo.", "No errors: well done.")}
						/>
					</CardContent>
				</Card>
				<Card>
					<CardHeader>
						<CardTitle>{tl("Visites et conversions par assistant", "Visits and Conversions by Assistant")}</CardTitle>
					</CardHeader>
					<CardContent className="space-y-3">
						<AssistantTable live={live} />
						{live.totals.unattributedConversions > 0 && (
							<p className="text-xs text-muted-foreground">
								{tl(
									`${formatNumber(live.totals.unattributedConversions)} conversion(s) reçue(s) sans visite venue d’une IA : non comptées ici.`,
									`${formatNumber(live.totals.unattributedConversions)} conversion(s) received without a visit from an AI: not counted here.`,
								)}
							</p>
						)}
					</CardContent>
				</Card>
				<Card>
					<CardHeader>
						<CardTitle>{tl("Pages d’arrivée depuis les IA", "Landing Pages From AI")}</CardTitle>
					</CardHeader>
					<CardContent className="space-y-4">
						<LandingTable live={live} />
						{live.conversions.length > 0 && (
							<div className="space-y-2 border-t pt-3">
								<p className="text-xs font-medium text-muted-foreground uppercase">
									{tl("Conversions", "Conversions")}
								</p>
								<ul className="space-y-1.5 text-sm">
									{live.conversions.map((c) => (
										<li key={`${c.name}-${c.assistant}`} className="flex justify-between gap-3">
											<span className="truncate">
												{c.name} · {c.label}
											</span>
											<span className="shrink-0 font-semibold tabular-nums">
												{formatNumber(c.conversions)} · {formatValues(c.values)}
											</span>
										</li>
									))}
								</ul>
							</div>
						)}
					</CardContent>
				</Card>
			</div>
			<div className="grid gap-6 xl:grid-cols-2">
				<FreshnessCard live={live} />
				<StatusCard live={live} />
			</div>
			<Ga4Card live={live} />
		</div>
	);
}
