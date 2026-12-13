import {
	IconAlertTriangleFilled,
	IconCircleCheckFilled,
	IconCircleXFilled,
	IconMinus,
	IconRefresh,
} from "@tabler/icons-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { getLocale, tl } from "@workspace/i18n";
import type { JourneyReport, ReadinessCheck, ReadinessResult } from "@workspace/lib/agentic";
import { journeyCopy, readinessCopy } from "@workspace/lib/agentic/copy";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { cn } from "@workspace/ui/lib/utils";
import { type FormEvent, useState } from "react";
import { ScoreRing } from "@/components/site-audit/site-audit-report";
import { type AgentsPageData, runJourneyFn, runReadinessFn } from "@/server/agentic-fn";

type Status = "pass" | "warn" | "fail" | "skip";

const STATUS_ORDER: Record<Status, number> = Object.fromEntries(
	(["fail", "warn", "pass", "skip"] as const).map((status, index) => [status, index]),
) as Record<Status, number>;
const MIN_QUERY_CHARS = 2;

function statusLabel(status: Status): string {
	const labels: Record<Status, () => string> = {
		pass: () => tl("Réussi", "Passed"),
		warn: () => tl("À améliorer", "To improve"),
		fail: () => tl("Bloquant", "Failing"),
		skip: () => tl("Non concerné", "Not applicable"),
	};
	return labels[status]();
}

export function AgentStatusIcon({ status, className }: { status: Status; className?: string }) {
	const label = statusLabel(status);
	if (status === "pass")
		return <IconCircleCheckFilled aria-label={label} className={cn("size-5 text-green-600", className)} />;
	if (status === "warn")
		return <IconAlertTriangleFilled aria-label={label} className={cn("size-5 text-amber-500", className)} />;
	if (status === "fail")
		return <IconCircleXFilled aria-label={label} className={cn("size-5 text-red-600", className)} />;
	return <IconMinus aria-label={label} className={cn("size-5 text-muted-foreground", className)} />;
}

function formatDate(value: string): string {
	return new Date(value).toLocaleString(getLocale() === "en" ? "en-US" : "fr-FR");
}

function CheckRow({ check }: { check: ReadinessCheck }) {
	const copy = readinessCopy(check);
	return (
		<li className="flex gap-3 py-4">
			<AgentStatusIcon status={check.status} className="mt-0.5 shrink-0" />
			<div className="min-w-0 space-y-1">
				<div className="flex flex-wrap items-baseline gap-x-2">
					<span className="font-medium">{copy.title}</span>
					<span className="sr-only">{statusLabel(check.status)}</span>
					<span className="break-words text-sm text-muted-foreground">{copy.finding}</span>
				</div>
				<p className="text-sm text-muted-foreground">{copy.why}</p>
				{(check.status === "warn" || check.status === "fail") && (
					<p className="text-sm">
						<span className="font-medium">{tl("À faire : ", "Fix: ")}</span>
						{copy.fix}
					</p>
				)}
			</div>
		</li>
	);
}

function ReadinessSummary({ result, createdAt }: { result: ReadinessResult; createdAt: string }) {
	const counted = result.checks.filter((check) => check.status !== "skip");
	const passed = counted.filter((check) => check.status === "pass").length;
	return (
		<Card>
			<CardContent className="flex flex-col items-center gap-6 pt-6 sm:flex-row">
				<ScoreRing score={result.score} />
				<div className="space-y-2 text-center sm:text-left">
					<div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
						<span className="text-2xl font-semibold">
							{tl("Note", "Grade")} {result.grade}
						</span>
						<Badge variant="secondary">
							{result.ecommerce ? tl("Boutique en ligne", "Online shop") : tl("Site de services", "Services site")}
						</Badge>
					</div>
					<p className="text-sm text-muted-foreground">
						{tl(
							`${passed} contrôles réussis sur ${counted.length}. Les contrôles sans objet pour votre site ne comptent pas.`,
							`${passed} of ${counted.length} checks passed. Checks that don’t apply to your site don’t count.`,
						)}
					</p>
					<p className="break-all text-sm text-muted-foreground">{result.finalUrl ?? result.url}</p>
					<p className="text-xs text-muted-foreground">
						{tl("Audité le", "Audited on")} {formatDate(createdAt)}
					</p>
				</div>
			</CardContent>
		</Card>
	);
}

function ReadinessReport({ result, createdAt }: { result: ReadinessResult; createdAt: string }) {
	const checks = [...result.checks].sort(
		(a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.weight - a.weight,
	);
	return (
		<div className="space-y-6">
			<ReadinessSummary result={result} createdAt={createdAt} />
			<Card>
				<CardHeader>
					<CardTitle>{tl("Contrôles", "Checks")}</CardTitle>
					<CardDescription>
						{tl(
							"Les points bloquants d’abord, classés par impact sur la capacité d’un agent IA à acheter ou réserver chez vous.",
							"Failing items first, ordered by their impact on an AI agent’s ability to buy or book from you.",
						)}
					</CardDescription>
				</CardHeader>
				<CardContent>
					<ul className="divide-y">
						{checks.map((check) => (
							<CheckRow key={check.id} check={check} />
						))}
					</ul>
				</CardContent>
			</Card>
		</div>
	);
}

function JourneyResult({ report }: { report: JourneyReport }) {
	return (
		<div className="space-y-3">
			<p className="text-sm">
				<span className="font-medium">{tl("Score du parcours :", "Journey score:")}</span> {report.score} / 100
			</p>
			<ol className="divide-y rounded-lg border">
				{report.steps.map((step, index) => {
					const copy = journeyCopy(step);
					return (
						<li key={step.id} className="flex gap-3 p-3">
							<AgentStatusIcon status={step.status} className="mt-0.5 shrink-0" />
							<div className="min-w-0">
								<p className="font-medium">
									{index + 1}. {copy.title}
									<span className="sr-only"> ({statusLabel(step.status)})</span>
								</p>
								<p className="text-sm text-muted-foreground">{copy.finding}</p>
								{step.url && <p className="break-all text-xs text-muted-foreground">{step.url}</p>}
							</div>
						</li>
					);
				})}
			</ol>
		</div>
	);
}

function JourneyCard({ brandId, last }: { brandId: string; last: AgentsPageData["journey"] }) {
	const [query, setQuery] = useState(last?.result.query ?? "");
	const [report, setReport] = useState<JourneyReport | null>(last?.result ?? null);
	const run = useMutation({
		mutationFn: () => runJourneyFn({ data: { brandId, query } }),
		onSuccess: setReport,
	});
	const submit = (event: FormEvent) => {
		event.preventDefault();
		run.mutate();
	};
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Simulation d’un agent", "Agent Simulation")}</CardTitle>
				<CardDescription>
					{tl(
						"Un agent cherche une offre sur votre site et veut l’acheter ou la réserver. Nous refaisons son trajet en lisant les pages comme lui, sans exécuter JavaScript et sans rien envoyer : ni commande, ni formulaire.",
						"An agent looks for an offer on your site and wants to buy or book it. We retrace its path by reading pages as it would, without running JavaScript and without sending anything: no order, no form.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-end">
					<div className="flex-1 space-y-1.5">
						<Label htmlFor="journey-query">{tl("Ce que cherche l’agent", "What the Agent Looks For")}</Label>
						<Input
							id="journey-query"
							value={query}
							maxLength={120}
							placeholder={tl(
								"Par exemple : sac en wax, chambre double, coupe homme",
								"For example: leather bag, double room, haircut",
							)}
							onChange={(event) => setQuery(event.target.value)}
						/>
					</div>
					<Button type="submit" disabled={run.isPending || query.trim().length < MIN_QUERY_CHARS}>
						{run.isPending ? tl("Simulation…", "Simulating…") : tl("Lancer la simulation", "Run Simulation")}
					</Button>
				</form>
				{run.error && (
					<p role="alert" className="text-sm text-destructive">
						{run.error.message}
					</p>
				)}
				{report && <JourneyResult report={report} />}
				<p className="text-xs text-muted-foreground">
					{tl(
						"Limite : un vrai agent navigateur exécute JavaScript et peut aller plus loin. Si une étape échoue ici, elle reste fragile pour les agents qui lisent le HTML, et pour les moteurs qui indexent vos offres.",
						"Limit: a real browser agent runs JavaScript and may get further. A step that fails here stays fragile for agents that read HTML, and for engines that index your offers.",
					)}
				</p>
			</CardContent>
		</Card>
	);
}

export function ReadinessTab({ brandId, data }: { brandId: string; data: AgentsPageData }) {
	const queryClient = useQueryClient();
	const run = useMutation({
		mutationFn: () => runReadinessFn({ data: { brandId } }),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agents", brandId] }),
	});
	return (
		<div className="space-y-6">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<p className="max-w-2xl text-sm text-muted-foreground">
					{tl(
						"Les agents IA (ChatGPT agent, Comet de Perplexity, Gemini) achètent et réservent déjà pour leurs utilisateurs. Ce score mesure s’ils y arrivent chez vous.",
						"AI agents (ChatGPT agent, Perplexity’s Comet, Gemini) already buy and book for their users. This score measures whether they can do it on your site.",
					)}
				</p>
				<Button variant="outline" size="sm" onClick={() => run.mutate()} disabled={run.isPending}>
					<IconRefresh className={run.isPending ? "animate-spin" : undefined} />
					{data.readiness ? tl("Relancer l’audit", "Run Again") : tl("Lancer l’audit", "Run Audit")}
				</Button>
			</div>
			{run.error && (
				<p role="alert" className="text-sm text-destructive">
					{run.error.message}
				</p>
			)}
			{data.readiness ? (
				<ReadinessReport result={data.readiness.result} createdAt={data.readiness.createdAt} />
			) : (
				<div className="rounded-xl border px-6 py-10 text-center text-sm text-muted-foreground">
					{run.isPending
						? tl("Lecture de votre site en cours…", "Reading your site…")
						: tl(
								"Lancez l’audit pour savoir si un agent IA peut trouver vos offres, lire vos conditions et passer commande.",
								"Run the audit to see whether an AI agent can find your offers, read your terms and place an order.",
							)}
				</div>
			)}
			<JourneyCard brandId={brandId} last={data.journey} />
		</div>
	);
}
