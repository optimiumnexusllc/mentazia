/** The analyses of the "Live" tab: alerts, what to fix, page freshness, status codes and robots.txt. */

import { IconAlertTriangle, IconCircleCheck, IconInfoCircle } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import type { AiTrafficLive, Recommendation, RobotsReport } from "@workspace/lib/ai-bots";
import { UNIDENTIFIABLE_AGENTS } from "@workspace/lib/ai-bots/catalog";
import { crawlerInfo } from "@workspace/lib/ai-bots/classify";
import { Badge } from "@workspace/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import type { ReactNode } from "react";
import { CodeBlock, InlineCode } from "@/components/code-block";
import type { AiTrafficAlert } from "@/server/ai-traffic-fn";
import { shortDay } from "./daily-stack-chart";
import { formatNumber, kindLabel } from "./format";

const PERCENT = 100;
const DAY_LENGTH = 10;
const dayOf = (iso: string) => iso.slice(0, DAY_LENGTH);
type Severity = "critical" | "warning" | "info";

const SEVERITY_LABEL: Record<Severity, () => string> = {
	critical: () => tl("Urgent", "Urgent"),
	warning: () => tl("À surveiller", "Watch"),
	info: () => tl("Info", "Info"),
};

function SeverityBadge({ severity }: { severity: string }) {
	const known = (severity in SEVERITY_LABEL ? severity : "info") as Severity;
	const Icon = known === "info" ? IconInfoCircle : IconAlertTriangle;
	return (
		<Badge variant={known === "critical" ? "destructive" : "secondary"} className="shrink-0 gap-1">
			<Icon className="size-3.5" aria-hidden />
			{SEVERITY_LABEL[known]()}
		</Badge>
	);
}

const crawlerName = (id: string) => crawlerInfo(id).userAgent;
const detail = (alert: AiTrafficAlert, key: string) => Number(alert.details[key] ?? 0);

/** One sentence per alert, in the reader's language. */
export function describeBotAlert(alert: AiTrafficAlert, assistantLabel: (id: string) => string): string {
	const name = crawlerName(alert.subject);
	const texts: Record<string, () => string> = {
		"answer-drop": () =>
			tl(
				`${name} passe beaucoup moins : ${formatNumber(detail(alert, "current"))} passages cette semaine contre ${formatNumber(detail(alert, "previous"))} la précédente.`,
				`${name} comes much less often: ${formatNumber(detail(alert, "current"))} visits this week against ${formatNumber(detail(alert, "previous"))} the week before.`,
			),
		"answer-blocked": () =>
			alert.details.source === "robots"
				? tl(
						`Votre robots.txt interdit tout le site à ${name}.`,
						`Your robots.txt shuts ${name} out of the whole site.`,
					)
				: tl(
						`${name} est refoulé par votre pare-feu : ${formatNumber(detail(alert, "blocked"))} refus (403, 429 ou défi) sur ${formatNumber(detail(alert, "hits"))} demandes.`,
						`Your firewall turns ${name} away: ${formatNumber(detail(alert, "blocked"))} refusals (403, 429 or challenge) out of ${formatNumber(detail(alert, "hits"))} requests.`,
					),
		"error-spike": () =>
			tl(
				`Pic d’erreurs servies aux robots IA : ${Math.round(detail(alert, "rate") * PERCENT)} % des demandes (${formatNumber(detail(alert, "errors"))}), contre ${Math.round(detail(alert, "previousRate") * PERCENT)} % la semaine précédente.`,
				`Surge of errors served to AI crawlers: ${Math.round(detail(alert, "rate") * PERCENT)}% of requests (${formatNumber(detail(alert, "errors"))}), against ${Math.round(detail(alert, "previousRate") * PERCENT)}% the week before.`,
			),
		"new-source": () =>
			tl(
				`Nouvelle source de visites : ${assistantLabel(alert.subject)} vous a envoyé ${formatNumber(detail(alert, "visits"))} visite(s) cette semaine.`,
				`New source of visits: ${assistantLabel(alert.subject)} sent you ${formatNumber(detail(alert, "visits"))} visit(s) this week.`,
			),
	};
	return texts[alert.kind]?.() ?? alert.kind;
}

export function AlertsCard({ alerts, live }: { alerts: AiTrafficAlert[]; live: AiTrafficLive }) {
	const labels = new Map(live.assistants.map((assistant) => [assistant.id, assistant.label]));
	const assistantLabel = (id: string) => labels.get(id) ?? id;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Alertes", "Alerts")}</CardTitle>
				<CardDescription>
					{tl(
						"Vérifiées chaque nuit sur les 7 derniers jours. Une alerte qui dure n’est signalée qu’une fois ; elle se ferme d’elle-même quand le problème disparaît.",
						"Checked every night over the last 7 days. An alert that lasts is reported once; it closes by itself when the problem goes away.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				{alerts.length === 0 ? (
					<p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
						<IconCircleCheck className="size-4" aria-hidden />
						{tl("Aucune alerte ces quatre dernières semaines.", "No alert in the last four weeks.")}
					</p>
				) : (
					<ul className="space-y-3">
						{alerts.map((alert) => (
							<li key={alert.id} className={alert.resolvedAt ? "flex gap-3 text-muted-foreground" : "flex gap-3"}>
								{alert.resolvedAt ? (
									<Badge variant="outline" className="shrink-0">
										{tl("Résolue", "Resolved")}
									</Badge>
								) : (
									<SeverityBadge severity={alert.severity} />
								)}
								<div className="space-y-0.5 text-sm">
									<p>{describeBotAlert(alert, assistantLabel)}</p>
									<p className="text-xs text-muted-foreground">
										{tl("Depuis le ", "Since ")}
										{shortDay(dayOf(alert.firstSeenAt))}
										{alert.resolvedAt &&
											tl(
												` · résolue le ${shortDay(dayOf(alert.resolvedAt))}`,
												` · resolved ${shortDay(dayOf(alert.resolvedAt))}`,
											)}
									</p>
								</div>
							</li>
						))}
					</ul>
				)}
			</CardContent>
		</Card>
	);
}

function names(list: string[]): string {
	return list.join(", ");
}

const RECOMMENDATION_TEXT: Record<Recommendation["kind"], (r: Recommendation) => { title: string; body: string }> = {
	"firewall-block": (r) => ({
		title: tl(`Votre pare-feu bloque ${names(r.crawlers)}`, `Your firewall blocks ${names(r.crawlers)}`),
		body: tl(
			`${formatNumber(r.count)} demande(s) refusée(s) (403, 429 ou défi). Ces robots alimentent les réponses des IA : laissez-les passer avec cette règle Cloudflare (Sécurité → WAF → Règles personnalisées, action « Ignorer »). Elle ne vaut que pour les robots que Cloudflare a vérifiés, les imitations restent bloquées. Ailleurs (Sucuri, Wordfence, hébergeur), ajoutez une exception équivalente.`,
			`${formatNumber(r.count)} request(s) refused (403, 429 or challenge). These crawlers feed AI answers: let them through with this Cloudflare rule (Security → WAF → Custom rules, action “Skip”). It only applies to crawlers Cloudflare has verified; impostors stay blocked. Elsewhere (Sucuri, Wordfence, your host), add an equivalent exception.`,
		),
	}),
	"robots-block": (r) => ({
		title: tl(
			`Votre robots.txt ferme la porte à ${names(r.crawlers)}`,
			`Your robots.txt shuts out ${names(r.crawlers)}`,
		),
		body: tl(
			"Ces robots lisent les pages pour les réponses des IA. Ajoutez ces lignes en tête de /robots.txt (l’audit du site propose aussi un robots.txt complet).",
			"These crawlers read pages for AI answers. Add these lines at the top of /robots.txt (the site audit also offers a complete robots.txt).",
		),
	}),
	"server-errors": (r) => ({
		title: tl("Des pages plantent quand les robots IA les lisent", "Pages crash when AI crawlers read them"),
		body: tl(
			`${formatNumber(r.count)} erreur(s) serveur (5xx). Une IA qui ne peut pas lire une page ne la cite pas : vérifiez les journaux d’erreurs de ces pages.`,
			`${formatNumber(r.count)} server error(s) (5xx). An AI that can’t read a page won’t cite it: check these pages’ error logs.`,
		),
	}),
	"missing-pages": (r) => ({
		title: tl("Des robots IA demandent des pages introuvables", "AI crawlers ask for pages that don’t exist"),
		body: tl(
			`${formatNumber(r.count)} demande(s) en 4xx. Redirigez (301) les anciennes adresses vers la page qui les remplace : les IA les ont en mémoire.`,
			`${formatNumber(r.count)} 4xx request(s). Redirect (301) old addresses to the page that replaces them: AI remembers them.`,
		),
	}),
	redirects: (r) => ({
		title: tl("Des robots IA passent par des redirections", "AI crawlers go through redirects"),
		body: tl(
			`${formatNumber(r.count)} redirection(s). Mettez à jour vos liens internes et votre sitemap vers l’adresse finale, pour épargner un aller-retour aux robots.`,
			`${formatNumber(r.count)} redirect(s). Point internal links and the sitemap to the final address, to save crawlers a round trip.`,
		),
	}),
	"stale-pages": (r) => ({
		title: tl("Des pages ont changé depuis le dernier passage des IA", "Pages changed since AI last read them"),
		body: tl(
			`${formatNumber(r.count)} page(s). Les IA répondent encore avec l’ancienne version : gardez la date de modification du sitemap à jour et, pour Bing et Copilot, signalez-les par IndexNow.`,
			`${formatNumber(r.count)} page(s). AI still answers from the old version: keep the sitemap’s lastmod up to date and, for Bing and Copilot, submit them with IndexNow.`,
		),
	}),
	"never-read": (r) => ({
		title: tl(
			"Des pages du sitemap ne sont jamais lues par les robots de réponse",
			"Sitemap pages never read by answer crawlers",
		),
		body: tl(
			`${formatNumber(r.count)} page(s) sur la période. Reliez-les depuis des pages souvent lues et ajoutez-les à llms.txt.`,
			`${formatNumber(r.count)} page(s) in this period. Link to them from pages that are read often and add them to llms.txt.`,
		),
	}),
	slow: (r) => ({
		title: tl(`Réponses lentes pour ${names(r.crawlers)}`, `Slow answers for ${names(r.crawlers)}`),
		body: tl(
			`Jusqu’à ${formatNumber(r.count)} ms en moyenne. Les robots de réponse abandonnent les pages lentes : mettez ces pages en cache.`,
			`Up to ${formatNumber(r.count)} ms on average. Answer crawlers give up on slow pages: cache these pages.`,
		),
	}),
	impostors: (r) => ({
		title: tl(`Des robots se font passer pour ${names(r.crawlers)}`, `Bots pose as ${names(r.crawlers)}`),
		body: tl(
			`${formatNumber(r.count)} demande(s) d’imitateurs, exclues des chiffres. Vous pouvez les bloquer sans gêner les vrais robots :`,
			`${formatNumber(r.count)} impostor request(s), left out of the figures. You can block them without hindering the real crawlers:`,
		),
	}),
};

export function RecommendationsCard({ items }: { items: Recommendation[] }) {
	if (items.length === 0) return null;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("À corriger en priorité", "Fix First")}</CardTitle>
				<CardDescription>
					{tl(
						"Tiré de ce que les robots ont réellement reçu sur la période, et de votre robots.txt.",
						"Drawn from what crawlers actually received in this period, and from your robots.txt.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<ul className="space-y-5">
					{items.map((item) => {
						const text = RECOMMENDATION_TEXT[item.kind](item);
						return (
							<li key={item.kind} className="space-y-2">
								<div className="flex items-start gap-3">
									<SeverityBadge severity={item.severity} />
									<div className="space-y-1 text-sm">
										<p className="font-medium">{text.title}</p>
										<p className="text-muted-foreground">{text.body}</p>
										{item.paths.length > 0 && (
											<p className="flex flex-wrap gap-1.5">
												{item.paths.map((path) => (
													<InlineCode key={path}>{path}</InlineCode>
												))}
											</p>
										)}
									</div>
								</div>
								{item.fix && <CodeBlock code={item.fix.content} />}
							</li>
						);
					})}
				</ul>
			</CardContent>
		</Card>
	);
}

function DaySpan({ day }: { day: string | null }) {
	return <>{day ? shortDay(day) : "—"}</>;
}

export function FreshnessCard({ live }: { live: AiTrafficLive }) {
	const f = live.freshness;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Fraîcheur des pages pour les IA", "Page Freshness for AI")}</CardTitle>
				<CardDescription>
					{f.sitemapPages > 0
						? tl(
								`Dernier passage d’un robot de réponse (hors entraînement) comparé à la date de modification du sitemap. ${formatNumber(f.staleCount)} page(s) ont changé depuis.`,
								`Last visit of an answer crawler (training excluded) against the sitemap’s modification date. ${formatNumber(f.staleCount)} page(s) changed since.`,
							)
						: tl(
								"Reliez Search Console (page Référencement) pour comparer avec les dates de modification de votre sitemap.",
								"Link Search Console (SEO page) to compare with your sitemap’s modification dates.",
							)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{f.pages.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						{tl("Aucune page lue par un robot de réponse.", "No page read by an answer crawler.")}
					</p>
				) : (
					<div className="overflow-x-auto">
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>Page</TableHead>
									<TableHead className="text-right">{tl("Passages", "Visits")}</TableHead>
									<TableHead className="text-right">{tl("Robots", "Crawlers")}</TableHead>
									<TableHead>{tl("Dernier passage", "Last Visit")}</TableHead>
									<TableHead>{tl("Modifiée le", "Modified")}</TableHead>
									<TableHead>{tl("État", "Status")}</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{f.pages.map((page) => (
									<TableRow key={page.path}>
										<TableCell className="max-w-64 truncate font-mono text-xs">{page.path}</TableCell>
										<TableCell className="text-right tabular-nums">{formatNumber(page.hits)}</TableCell>
										<TableCell className="text-right tabular-nums">{formatNumber(page.crawlers)}</TableCell>
										<TableCell className="text-sm">
											<DaySpan day={page.lastCrawl || null} />
										</TableCell>
										<TableCell className="text-sm">
											<DaySpan day={page.lastmod} />
										</TableCell>
										<TableCell>
											{page.stale ? (
												<Badge variant="secondary">{tl("À relire", "Out of Date")}</Badge>
											) : (
												<span className="text-sm text-muted-foreground">{tl("À jour", "Up to Date")}</span>
											)}
										</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					</div>
				)}
				{f.neverReadCount > 0 && (
					<div className="space-y-2 border-t pt-3">
						<p className="text-sm font-medium">
							{tl(
								`${formatNumber(f.neverReadCount)} page(s) du sitemap jamais lue(s) par un robot de réponse sur la période`,
								`${formatNumber(f.neverReadCount)} sitemap page(s) never read by an answer crawler in this period`,
							)}
						</p>
						<ul className="space-y-1 text-sm">
							{f.neverRead.map((page) => (
								<li key={page.path} className="flex justify-between gap-3">
									<span className="truncate font-mono text-xs">{page.path}</span>
									<span className="shrink-0 text-xs text-muted-foreground">
										<DaySpan day={page.lastmod} />
									</span>
								</li>
							))}
						</ul>
					</div>
				)}
			</CardContent>
		</Card>
	);
}

function PathRows({ rows }: { rows: Array<{ path: string; status: number; hits: number }> }) {
	return (
		<ul className="space-y-1.5 text-sm">
			{rows.map((row) => (
				<li key={`${row.status}${row.path}`} className="flex items-center justify-between gap-3">
					<span className="truncate font-mono text-xs">
						{row.status} {row.path}
					</span>
					<span className="shrink-0 font-semibold tabular-nums">{formatNumber(row.hits)}</span>
				</li>
			))}
		</ul>
	);
}

export function StatusCard({ live }: { live: AiTrafficLive }) {
	const total = live.statusClasses.reduce((sum, row) => sum + row.hits, 0);
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Réponses servies aux robots IA", "Responses Served to AI Crawlers")}</CardTitle>
				<CardDescription>
					{tl(
						"Par famille de code HTTP, imitations exclues. Les redirections coûtent un aller-retour ; les erreurs empêchent la lecture.",
						"By HTTP status family, impostors excluded. Redirects cost a round trip; errors prevent reading.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{tl("Code", "Status")}</TableHead>
							<TableHead className="text-right">{tl("Passages", "Visits")}</TableHead>
							<TableHead className="text-right">{tl("Part", "Share")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{live.statusClasses.map((row) => (
							<TableRow key={row.status}>
								<TableCell className="font-mono text-xs">{row.status}</TableCell>
								<TableCell className="text-right tabular-nums">{formatNumber(row.hits)}</TableCell>
								<TableCell className="text-right tabular-nums">
									{total ? `${formatNumber((row.hits / total) * PERCENT)} %` : "—"}
								</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
				{live.redirectPages.length > 0 && (
					<div className="space-y-2 border-t pt-3">
						<p className="text-xs font-medium text-muted-foreground uppercase">
							{tl("Redirections les plus suivies", "Most Followed Redirects")}
						</p>
						<PathRows rows={live.redirectPages} />
					</div>
				)}
			</CardContent>
		</Card>
	);
}

function Section({ title, children }: { title: string; children: ReactNode }) {
	return (
		<div className="space-y-1.5">
			<p className="text-xs font-medium text-muted-foreground uppercase">{title}</p>
			{children}
		</div>
	);
}

export function RobotsCard({ robots, live }: { robots: RobotsReport; live: AiTrafficLive }) {
	const agents = live.crawlers.filter((crawler) => crawler.kind === "agent");
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Accès des robots et des agents IA", "AI Crawler and Agent Access")}</CardTitle>
				<CardDescription>
					{tl(
						"Votre robots.txt lu avec les règles de chaque robot, et les agents navigateurs qui agissent pour une personne (ChatGPT Agent, Claude, Gemini…).",
						"Your robots.txt read with each crawler’s rules, and the browser agents that act for a person (ChatGPT Agent, Claude, Gemini…).",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4 text-sm">
				<Section title="robots.txt">
					{robots.findings.length === 0 ? (
						<p className="text-muted-foreground">
							{robots.found
								? tl("Aucun robot IA n’est bloqué.", "No AI crawler is blocked.")
								: tl("Aucun robots.txt lisible : tout est permis.", "No readable robots.txt: everything is allowed.")}
						</p>
					) : (
						<ul className="space-y-1">
							{robots.findings.map((finding) => (
								<li key={finding.crawlerId} className="flex flex-wrap items-center gap-2">
									<span className="font-medium">{finding.name}</span>
									<span className="text-xs text-muted-foreground">{kindLabel(finding.kind)}</span>
									<span>
										{finding.blockedAll
											? tl("bloqué sur tout le site", "blocked from the whole site")
											: tl(
													`bloqué sur ${finding.blockedPaths.length} page(s) lue(s)`,
													`blocked from ${finding.blockedPaths.length} page(s) it reads`,
												)}
									</span>
								</li>
							))}
						</ul>
					)}
					{robots.optedOut.length > 0 && (
						<p className="text-xs text-muted-foreground">
							{tl(
								`Usages refusés (jetons sans robot propre) : ${robots.optedOut.join(", ")}.`,
								`Uses refused (tokens with no crawler of their own): ${robots.optedOut.join(", ")}.`,
							)}
						</p>
					)}
				</Section>
				<Section title={tl("Agents navigateurs", "Browser Agents")}>
					{agents.length === 0 ? (
						<p className="text-muted-foreground">
							{tl("Aucun agent identifié sur la période.", "No agent identified in this period.")}
						</p>
					) : (
						<ul className="space-y-1">
							{agents.map((agent) => (
								<li key={agent.id} className="flex justify-between gap-3">
									<span>
										{agent.name} · {agent.owner}
									</span>
									<span className="tabular-nums">
										{formatNumber(agent.hits)}
										{agent.signed > 0 &&
											tl(` (${formatNumber(agent.signed)} signés)`, ` (${formatNumber(agent.signed)} signed)`)}
									</span>
								</li>
							))}
						</ul>
					)}
					<p className="text-xs text-muted-foreground">
						{tl(
							`Invisibles faute d’identification publiée : ${UNIDENTIFIABLE_AGENTS.map((a) => a.product).join(", ")}.`,
							`Invisible for lack of a published identification: ${UNIDENTIFIABLE_AGENTS.map((a) => a.product).join(", ")}.`,
						)}
					</p>
				</Section>
			</CardContent>
		</Card>
	);
}
