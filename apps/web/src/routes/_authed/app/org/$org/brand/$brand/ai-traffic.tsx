/**
 * AI traffic: which AI crawlers read the brand's site, which pages fail for them,
 * and how many visitors AI assistants send. Read from the site's own access
 * logs, parsed in the browser so the logs never leave the user's machine.
 */

import { IconFileUpload, IconLoader2, IconLock } from "@tabler/icons-react";
import { createFileRoute } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";
import type { AiTrafficReport } from "@workspace/lib/ai-traffic";
import { Badge } from "@workspace/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Progress } from "@workspace/ui/components/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { analyzeLogFiles } from "@/lib/read-log-files";
import { pageHead } from "@/lib/route-head";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/ai-traffic")({
	staticData: { crumb: "Trafic IA" },
	head: pageHead({
		description: "Les robots IA qui lisent votre site et les visiteurs envoyés par les assistants IA.",
	}),
	component: AiTrafficPage,
});

function formatNumber(value: number): string {
	return new Intl.NumberFormat(getLocale() === "en" ? "en-US" : "fr-FR").format(value);
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
	return (
		<Card>
			<CardContent className="space-y-1 pt-5">
				<p className="text-xs font-medium text-muted-foreground uppercase">{label}</p>
				<p className="text-3xl font-bold">{value}</p>
				{hint && <p className="text-xs text-muted-foreground">{hint}</p>}
			</CardContent>
		</Card>
	);
}

function PageList({ rows, empty }: { rows: Array<{ key: string; count: number }>; empty: string }) {
	if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
	return (
		<ul className="space-y-1.5 text-sm">
			{rows.map((row) => (
				<li key={row.key} className="flex items-center justify-between gap-3">
					<span className="truncate font-mono text-xs">{row.key}</span>
					<span className="shrink-0 font-semibold">{formatNumber(row.count)}</span>
				</li>
			))}
		</ul>
	);
}

function DayBars({ report }: { report: AiTrafficReport }) {
	const days = report.days.slice(-60);
	if (days.length < 2) return null;
	const max = Math.max(1, ...days.map((d) => d.crawlerHits));
	const maxVisits = Math.max(1, ...days.map((d) => d.referralVisits));
	return (
		<Card>
			<CardHeader>
				<CardTitle>Jour par jour</CardTitle>
				<CardDescription>
					{tl(
						"En indigo, les passages des robots IA ; en or, les visiteurs envoyés par une IA.",
						"Indigo: AI crawler requests; gold: visitors sent by an AI.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<div className="flex h-40 items-end gap-0.5">
					{days.map((d) => (
						<div
							key={d.day}
							className="flex h-full flex-1 flex-col justify-end gap-0.5"
							title={`${d.day} · ${d.crawlerHits} / ${d.referralVisits}`}
						>
							<div className="rounded-sm bg-amber-400" style={{ height: `${(d.referralVisits / maxVisits) * 30}%` }} />
							<div className="rounded-sm bg-indigo-600" style={{ height: `${(d.crawlerHits / max) * 68}%` }} />
						</div>
					))}
				</div>
				<div className="mt-1 flex justify-between text-xs text-muted-foreground">
					<span>{days[0].day}</span>
					<span>{days.at(-1)?.day}</span>
				</div>
			</CardContent>
		</Card>
	);
}

function Report({ report }: { report: AiTrafficReport }) {
	const errorRate = report.crawlerHits > 0 ? Math.round((report.crawlerErrors / report.crawlerHits) * 100) : 0;
	return (
		<div className="space-y-6">
			<p className="text-sm text-muted-foreground">
				{tl(
					`${formatNumber(report.parsed)} requêtes lues sur ${formatNumber(report.lines)} lignes, du ${report.firstDay || "?"} au ${report.lastDay || "?"}.`,
					`${formatNumber(report.parsed)} requests read from ${formatNumber(report.lines)} lines, ${report.firstDay || "?"} to ${report.lastDay || "?"}.`,
				)}
			</p>
			<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
				<Tile
					label={tl("Visiteurs envoyés par les IA", "Visitors sent by AI")}
					value={formatNumber(report.referralVisits)}
					hint={tl("ChatGPT, Perplexity, Gemini, Copilot…", "ChatGPT, Perplexity, Gemini, Copilot…")}
				/>
				<Tile
					label={tl("Lectures par les robots de réponse", "Answer-crawler reads")}
					value={formatNumber(report.answerHits)}
					hint={tl("Les IA qui lisent vos pages pour répondre", "AIs reading your pages to answer")}
				/>
				<Tile
					label={tl("Lectures pour l’entraînement", "Training reads")}
					value={formatNumber(report.trainingHits)}
					hint={tl("GPTBot, ClaudeBot, CCBot…", "GPTBot, ClaudeBot, CCBot…")}
				/>
				<Tile
					label={tl("Erreurs servies aux robots IA", "Errors served to AI crawlers")}
					value={`${errorRate}${getLocale() === "fr" ? " %" : "%"}`}
					hint={tl(
						`${formatNumber(report.crawlerErrors)} pages illisibles`,
						`${formatNumber(report.crawlerErrors)} unreadable pages`,
					)}
				/>
			</div>

			<DayBars report={report} />

			<div className="grid gap-6 lg:grid-cols-2">
				<Card>
					<CardHeader>
						<CardTitle>Robots IA</CardTitle>
					</CardHeader>
					<CardContent>
						{report.crawlers.length === 0 ? (
							<p className="text-sm text-muted-foreground">Aucun robot IA dans ces journaux.</p>
						) : (
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>Robot</TableHead>
										<TableHead>{tl("Rôle", "Role")}</TableHead>
										<TableHead className="text-right">{tl("Lectures", "Reads")}</TableHead>
										<TableHead className="text-right">{tl("Erreurs", "Errors")}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{report.crawlers.map((c) => (
										<TableRow key={c.id}>
											<TableCell>
												<p className="font-medium">{c.userAgent}</p>
												<p className="text-xs text-muted-foreground">{c.product}</p>
											</TableCell>
											<TableCell>
												<Badge variant={c.role === "answers" ? "default" : "secondary"}>
													{c.role === "answers" ? tl("Réponses", "Answers") : tl("Entraînement", "Training")}
												</Badge>
											</TableCell>
											<TableCell className="text-right">{formatNumber(c.hits)}</TableCell>
											<TableCell className={c.errors > 0 ? "text-right text-destructive" : "text-right"}>
												{formatNumber(c.errors)}
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						)}
					</CardContent>
				</Card>
				<Card>
					<CardHeader>
						<CardTitle>Visiteurs envoyés par les IA</CardTitle>
						<CardDescription>
							{tl(
								"Des personnes qui ont cliqué sur votre site dans la réponse d’un assistant.",
								"People who clicked through to your site from an assistant’s answer.",
							)}
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-4">
						{report.sources.length === 0 ? (
							<p className="text-sm text-muted-foreground">Aucune visite venue d’une IA dans ces journaux.</p>
						) : (
							<ul className="space-y-1.5 text-sm">
								{report.sources.map((s) => (
									<li key={s.id} className="flex justify-between">
										<span>{s.label}</span>
										<span className="font-semibold">{formatNumber(s.visits)}</span>
									</li>
								))}
							</ul>
						)}
						{report.landingPages.length > 0 && (
							<div className="space-y-2 border-t pt-3">
								<p className="text-xs font-medium text-muted-foreground uppercase">Pages d’arrivée</p>
								<PageList rows={report.landingPages.slice(0, 8)} empty="" />
							</div>
						)}
					</CardContent>
				</Card>
				<Card>
					<CardHeader>
						<CardTitle>Pages les plus lues par les IA</CardTitle>
					</CardHeader>
					<CardContent>
						<PageList rows={report.pagesRead} empty={tl("Aucune page lue.", "No page read.")} />
					</CardContent>
				</Card>
				<Card className={report.failingPages.length > 0 ? "border-destructive/40" : undefined}>
					<CardHeader>
						<CardTitle>Pages en erreur pour les IA</CardTitle>
						<CardDescription>
							{tl(
								"Les robots IA ont essayé de les lire et ont reçu une erreur : corrigez-les ou redirigez-les en priorité.",
								"AI crawlers tried to read these and got an error: fix or redirect them first.",
							)}
						</CardDescription>
					</CardHeader>
					<CardContent>
						<PageList rows={report.failingPages} empty={tl("Aucune erreur : bravo.", "No errors: well done.")} />
					</CardContent>
				</Card>
			</div>
			<p className="text-xs text-muted-foreground">
				{tl(
					"Les robots sont reconnus à leur signature (user-agent). Un robot malveillant peut imiter une signature : les chiffres sont une mesure fiable de tendance, pas une preuve légale.",
					"Crawlers are recognized by their user-agent. A malicious bot can fake one: treat the figures as a reliable trend, not legal proof.",
				)}
			</p>
		</div>
	);
}

function AiTrafficPage() {
	const [progress, setProgress] = useState<number | null>(null);
	const [report, setReport] = useState<AiTrafficReport | null>(null);
	const [error, setError] = useState<string | null>(null);

	async function analyze(list: FileList | null) {
		const files = list ? [...list] : [];
		if (files.length === 0) return;
		setError(null);
		setReport(null);
		setProgress(0);
		try {
			const result = await analyzeLogFiles(files, setProgress);
			if (result.parsed === 0) {
				setError(
					tl(
						"Aucune ligne reconnue. Formats acceptés : journaux Nginx ou Apache (format « combined »), Caddy et Cloudflare (JSON), compressés en .gz ou non.",
						"No line recognized. Accepted: Nginx or Apache logs (combined format), Caddy and Cloudflare (JSON), gzipped or not.",
					),
				);
			} else {
				setReport(result);
			}
		} catch {
			setError(tl("Lecture du fichier impossible.", "The file couldn’t be read."));
		} finally {
			setProgress(null);
		}
	}

	return (
		<PageHeader
			title="Trafic IA"
			subtitle="Les robots IA qui lisent votre site et les visiteurs envoyés par les assistants IA."
			infoContent={tl(
				"Analyse les journaux d’accès de votre serveur : passages de GPTBot, ChatGPT-User, ClaudeBot, PerplexityBot, Google et Bing, pages en erreur pour eux, et visites venues de ChatGPT, Perplexity, Gemini, Copilot ou Claude.",
				"Analyzes your server’s access logs: visits from GPTBot, ChatGPT-User, ClaudeBot, PerplexityBot, Google and Bing, pages failing for them, and visits coming from ChatGPT, Perplexity, Gemini, Copilot or Claude.",
			)}
		>
			<div className="space-y-6">
				<Card>
					<CardContent className="space-y-4 pt-6">
						<label
							htmlFor="log-files"
							className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed p-8 text-center hover:bg-muted/40"
						>
							<IconFileUpload className="size-8 text-muted-foreground" />
							<span className="font-medium">Choisir les journaux d’accès de votre site</span>
							<span className="text-sm text-muted-foreground">
								access.log, access.log.1, access.log.2.gz… (Nginx, Apache, Caddy, Cloudflare)
							</span>
							<input
								id="log-files"
								type="file"
								multiple
								accept=".log,.txt,.gz,.json,.jsonl,text/plain,application/gzip"
								className="sr-only"
								onChange={(e) => analyze(e.target.files)}
							/>
						</label>
						<p className="flex items-center gap-1.5 text-xs text-muted-foreground">
							<IconLock className="size-3.5" />
							Analyse dans votre navigateur : vos journaux ne sont jamais envoyés à Mentazia.
						</p>
						{progress !== null && (
							<div className="space-y-1.5">
								<p className="flex items-center gap-2 text-sm">
									<IconLoader2 className="size-4 animate-spin" />
									{tl(`Analyse… ${Math.round(progress * 100)} %`, `Analyzing… ${Math.round(progress * 100)}%`)}
								</p>
								<Progress value={Math.round(progress * 100)} />
							</div>
						)}
						{error && <p className="text-sm text-destructive">{error}</p>}
						<details className="text-sm text-muted-foreground">
							<summary className="cursor-pointer">Où trouver ces fichiers ?</summary>
							<ul className="mt-2 list-disc space-y-1 pl-5">
								<li>Nginx : /var/log/nginx/access.log (et les fichiers .1, .2.gz pour les jours précédents).</li>
								<li>Apache : /var/log/apache2/access.log ou /var/log/httpd/access_log.</li>
								<li>cPanel / o2switch / OVH mutualisé : rubrique « Logs » ou « Raw Access Logs ».</li>
								<li>Cloudflare : Logpush (jeu de données « HTTP requests », format JSON).</li>
								<li>Serveur Caddy en Docker : docker compose logs --no-log-prefix caddy &gt; access.log</li>
							</ul>
						</details>
					</CardContent>
				</Card>
				{report && <Report report={report} />}
			</div>
		</PageHeader>
	);
}
