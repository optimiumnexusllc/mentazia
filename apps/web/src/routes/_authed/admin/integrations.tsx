/**
 * /admin/integrations — whether every external service the instance depends on answers, in the format the app
 * expects: the latest result of each probe, its last runs, and buttons to run them again.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";
import type { CheckResult, CheckStatus } from "@workspace/lib/proof";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { useMemo, useState } from "react";
import { CheckStatusBadge } from "@/components/proof/check-status";
import { pageHead } from "@/lib/route-head";
import {
	getIntegrationStatusFn,
	type IntegrationDescriptor,
	type IntegrationStatusView,
	type RunView,
	runIntegrationChecksFn,
} from "@/server/integrations-fn";

export const Route = createFileRoute("/_authed/admin/integrations")({
	staticData: { crumb: "Intégrations" },
	head: pageHead({
		title: "Intégrations",
		description: "État des services externes de l’instance : IA, Google, Bing, DataForSEO, Stripe, Resend.",
	}),
	component: AdminIntegrations,
});

const QUERY_KEY = ["admin", "integrations"];
const HISTORY_RUNS = 14;

function dateTime(value: string): string {
	return new Date(value).toLocaleString(getLocale() === "en" ? "en-GB" : "fr-FR", {
		dateStyle: "short",
		timeStyle: "short",
	});
}

function sourceLabel(source: RunView["source"]): string {
	if (source === "cli") return tl("commande smoke", "smoke command");
	if (source === "worker") return tl("tâche quotidienne", "daily task");
	return tl("cette page", "this page");
}

interface Row {
	check: IntegrationDescriptor;
	latest: { result: CheckResult; run: RunView } | null;
	history: Array<{ run: RunView; status: CheckStatus | null }>;
}

function rowsFrom(view: IntegrationStatusView): Row[] {
	const recent = view.runs.slice(0, HISTORY_RUNS).reverse();
	return view.checks.map((check) => {
		const run = view.runs.find((candidate) => candidate.results.some((result) => result.id === check.id));
		const result = run?.results.find((candidate) => candidate.id === check.id);
		return {
			check,
			latest: run && result ? { run, result } : null,
			history: recent.map((candidate) => ({
				run: candidate,
				status: candidate.results.find((entry) => entry.id === check.id)?.status ?? null,
			})),
		};
	});
}

function AdminIntegrations() {
	const { data, isPending, error } = useQuery({ queryKey: QUERY_KEY, queryFn: () => getIntegrationStatusFn() });
	return (
		<div className="space-y-8">
			<div className="space-y-2">
				<h1 className="text-3xl font-bold tracking-tight">{tl("Intégrations", "Integrations")}</h1>
				<p className="max-w-3xl text-muted-foreground">
					{tl(
						"Chaque service externe est interrogé en lecture seule, au coût le plus bas, et sa réponse est comparée au format que Mentazia attend. Les essais gratuits tournent chaque jour ; une panne nouvelle vous est envoyée par e-mail.",
						"Each external service is queried read-only, at the lowest cost, and its answer is compared with the format Mentazia expects. Free checks run daily; a new failure is e-mailed to you.",
					)}
				</p>
			</div>
			{isPending ? (
				<Skeleton className="h-96 w-full" />
			) : error ? (
				<p className="text-sm text-destructive">{error.message}</p>
			) : (
				<IntegrationsBody view={data} />
			)}
		</div>
	);
}

function RunButtons() {
	const queryClient = useQueryClient();
	const [busy, setBusy] = useState<"free" | "paid" | null>(null);
	const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

	const run = async (includePaid: boolean) => {
		if (
			includePaid &&
			!window.confirm(
				tl(
					"Les essais des fournisseurs IA envoient une courte question à chacun : quelques centimes, et plusieurs minutes pour les moteurs lus en direct. Continuer ?",
					"AI provider checks send each one a short question: a few cents, and several minutes for engines read live. Continue?",
				),
			)
		) {
			return;
		}
		setBusy(includePaid ? "paid" : "free");
		setMessage(null);
		try {
			const result = await runIntegrationChecksFn({ data: { includePaid } });
			await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
			const failing = result.summary.ko ?? 0;
			setMessage({
				ok: failing === 0,
				text:
					failing === 0
						? tl(
								"Essais terminés : aucune intégration configurée en échec.",
								"Checks done: no configured integration is failing.",
							)
						: tl(
								`Essais terminés : ${failing} intégration(s) en échec.`,
								`Checks done: ${failing} integration(s) failing.`,
							),
			});
		} catch (err) {
			setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(null);
		}
	};

	return (
		<div className="space-y-2">
			<div className="flex flex-wrap gap-2">
				<Button onClick={() => run(false)} disabled={busy !== null}>
					{busy === "free"
						? tl("Essais en cours…", "Running Checks…")
						: tl("Lancer les Essais Gratuits", "Run Free Checks")}
				</Button>
				<Button variant="outline" onClick={() => run(true)} disabled={busy !== null}>
					{busy === "paid"
						? tl("Essais en cours…", "Running Checks…")
						: tl("Tester Aussi les Fournisseurs IA", "Also Test AI Providers")}
				</Button>
			</div>
			<p role="status" className={message?.ok === false ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
				{message?.text ?? ""}
			</p>
		</div>
	);
}

function IntegrationsBody({ view }: { view: IntegrationStatusView }) {
	const rows = useMemo(() => rowsFrom(view), [view]);
	const lastRun = view.runs[0];
	return (
		<div className="space-y-6">
			<Card>
				<CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
					<div className="space-y-1.5">
						<CardTitle>{tl("Dernier État Connu", "Last Known Status")}</CardTitle>
						<CardDescription>
							{lastRun
								? tl(
										`Dernier essai le ${dateTime(lastRun.startedAt)} (${sourceLabel(lastRun.source)}).`,
										`Last check on ${dateTime(lastRun.startedAt)} (${sourceLabel(lastRun.source)}).`,
									)
								: tl(
										"Aucun essai pour l’instant : lancez-en un, ou « deploy/mentazia.sh smoke » sur le serveur.",
										"No check yet: run one, or “deploy/mentazia.sh smoke” on the server.",
									)}
						</CardDescription>
					</div>
					<RunButtons />
				</CardHeader>
				<CardContent>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Service", "Service")}</TableHead>
								<TableHead>{tl("État", "Status")}</TableHead>
								<TableHead>{tl("Détail", "Detail")}</TableHead>
								<TableHead className="text-right">{tl("Durée", "Duration")}</TableHead>
								<TableHead>{tl("Derniers Essais", "Recent Checks")}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{rows.map((row) => (
								<IntegrationRow key={row.check.id} row={row} />
							))}
						</TableBody>
					</Table>
				</CardContent>
			</Card>
			<RunHistory runs={view.runs} />
		</div>
	);
}

function shapeNote(result: CheckResult): string | null {
	if (result.shape === "valid") return tl("Format de réponse conforme", "Response format as expected");
	if (result.shape === "invalid") return tl("Format de réponse modifié", "Response format changed");
	return null;
}

function IntegrationRow({ row }: { row: Row }) {
	const { check, latest } = row;
	const status: CheckStatus = check.missing ? "not-configured" : (latest?.result.status ?? "not-configured");
	const detail = check.missing ?? latest?.result.message ?? tl("Pas encore testé.", "Not checked yet.");
	const shape = latest && !check.missing ? shapeNote(latest.result) : null;
	return (
		<TableRow>
			<TableCell className="align-top">
				<p className="font-medium">{check.label}</p>
				<p className="text-xs text-muted-foreground">
					{check.cost === "paid"
						? tl("Payant, sur demande", "Paid, on demand")
						: tl("Gratuit, chaque jour", "Free, daily")}
				</p>
			</TableCell>
			<TableCell className="align-top">
				<CheckStatusBadge status={status} />
			</TableCell>
			<TableCell className="max-w-md align-top text-sm">
				<p className="break-words">{detail}</p>
				{shape ? <p className="text-xs text-muted-foreground">{shape}</p> : null}
				{latest && !check.missing ? (
					<p className="text-xs text-muted-foreground">{dateTime(latest.run.startedAt)}</p>
				) : null}
			</TableCell>
			<TableCell className="text-right align-top text-sm tabular-nums">
				{latest && !check.missing ? `${latest.result.durationMs} ms` : "—"}
			</TableCell>
			<TableCell className="align-top">
				<ol
					className="flex gap-0.5"
					aria-label={tl(
						"Résultats des derniers essais, du plus ancien au plus récent",
						"Recent results, oldest first",
					)}
				>
					{row.history.map(({ run, status: past }) => (
						<li key={run.id}>
							{past ? (
								<span title={`${dateTime(run.startedAt)} · ${past}`}>
									<CheckStatusBadge status={past} compact />
								</span>
							) : (
								<span
									className="inline-block w-6 text-center text-xs text-muted-foreground"
									title={dateTime(run.startedAt)}
								>
									<span aria-hidden>·</span>
									<span className="sr-only">{tl("non testé", "not checked")}</span>
								</span>
							)}
						</li>
					))}
				</ol>
			</TableCell>
		</TableRow>
	);
}

function downloadRun(run: RunView) {
	const blob = new Blob([JSON.stringify(run, null, 2)], { type: "application/json" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = `integrations-${run.startedAt.slice(0, 19).replace(/[:T]/g, "-")}.json`;
	link.click();
	URL.revokeObjectURL(url);
}

function RunHistory({ runs }: { runs: RunView[] }) {
	if (runs.length === 0) return null;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Historique des Essais", "Check History")}</CardTitle>
				<CardDescription>
					{tl(
						"Les 30 derniers essais, avec leur rapport complet en JSON.",
						"The last 30 runs, with their full JSON report.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{tl("Date", "Date")}</TableHead>
							<TableHead>{tl("Origine", "Source")}</TableHead>
							<TableHead className="text-right">OK</TableHead>
							<TableHead className="text-right">{tl("À Surveiller", "Attention")}</TableHead>
							<TableHead className="text-right">{tl("En Échec", "Failing")}</TableHead>
							<TableHead>{tl("Alerte", "Alert")}</TableHead>
							<TableHead>
								<span className="sr-only">{tl("Rapport", "Report")}</span>
							</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{runs.map((run) => (
							<TableRow key={run.id}>
								<TableCell>{dateTime(run.startedAt)}</TableCell>
								<TableCell>{sourceLabel(run.source)}</TableCell>
								<TableCell className="text-right tabular-nums">{run.summary.ok ?? 0}</TableCell>
								<TableCell className="text-right tabular-nums">{run.summary.warn ?? 0}</TableCell>
								<TableCell className="text-right tabular-nums">{run.summary.ko ?? 0}</TableCell>
								<TableCell className="text-sm text-muted-foreground">
									{run.alertedAt ? tl("E-mail envoyé", "E-mail sent") : "—"}
								</TableCell>
								<TableCell className="text-right">
									<Button variant="ghost" size="sm" onClick={() => downloadRun(run)}>
										{tl("Télécharger le JSON", "Download JSON")}
									</Button>
								</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			</CardContent>
		</Card>
	);
}
