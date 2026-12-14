/**
 * /admin/instance — the server behind the instance: version, services, disk, backups, certificates, the last
 * go-live report and the alerts in progress, as the host's monitoring last saw them.
 */

import { IconAlertTriangle, IconBan, IconCircleCheck, IconSquare } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";
import type { CheckStatus } from "@workspace/lib/proof";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { cn } from "@workspace/ui/lib/utils";
import type { ReactNode } from "react";
import { CheckStatusBadge } from "@/components/proof/check-status";
import { currentAlerts, type GoLiveReport, type HostCheck, type HostState } from "@/lib/instance-state";
import { pageHead } from "@/lib/route-head";
import { getInstanceStatusFn, type InstanceStatusView } from "@/server/instance-fn";

export const Route = createFileRoute("/_authed/admin/instance")({
	staticData: { crumb: "Instance" },
	head: pageHead({
		title: "Instance",
		description: "État du serveur : version, services, disque, sauvegardes, certificats et mise en service.",
	}),
	component: AdminInstance,
});

const QUERY_KEY = ["admin", "instance"];
const REFRESH_MS = 60_000;
const DOCTOR = "sudo ./deploy/mentazia.sh doctor";

function dateTime(value: string | null | undefined): string {
	if (!value) return "—";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return value;
	return date.toLocaleString(getLocale() === "en" ? "en-GB" : "fr-FR", { dateStyle: "medium", timeStyle: "short" });
}

function Time({ value }: { value: string | null | undefined }) {
	return value ? <time dateTime={value}>{dateTime(value)}</time> : <>—</>;
}

function hostStatus(status: HostCheck["status"]): CheckStatus {
	if (status === "fail") return "ko";
	if (status === "skip") return "not-configured";
	return status;
}

function AdminInstance() {
	const { data, isPending, error, refetch, isFetching } = useQuery({
		queryKey: QUERY_KEY,
		queryFn: () => getInstanceStatusFn(),
		refetchInterval: REFRESH_MS,
	});
	return (
		<div className="space-y-8">
			<div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
				<div className="space-y-2">
					<h1 className="text-3xl font-bold tracking-tight">{tl("Instance", "Instance")}</h1>
					<p className="max-w-3xl text-muted-foreground">
						{tl(
							"L’état du serveur tel que la supervision l’a relevé à son dernier passage (toutes les 5 minutes), et la base de données lue à l’instant. Le détail complet s’obtient sur le serveur avec « doctor ».",
							"The server’s state as monitoring last recorded it (every 5 minutes), and the database read just now. Run “doctor” on the server for the full detail.",
						)}
					</p>
				</div>
				<Button variant="outline" onClick={() => refetch()} disabled={isFetching}>
					{isFetching ? tl("Actualisation…", "Refreshing…") : tl("Actualiser", "Refresh")}
				</Button>
			</div>
			<InstanceContent view={data} pending={isPending} error={error} />
		</div>
	);
}

function InstanceContent({
	view,
	pending,
	error,
}: {
	view: InstanceStatusView | undefined;
	pending: boolean;
	error: Error | null;
}) {
	if (pending) return <Skeleton className="h-96 w-full" />;
	if (error || !view) {
		return (
			<p role="alert" className="text-sm text-destructive">
				{error?.message ?? tl("État indisponible.", "Status unavailable.")}
			</p>
		);
	}
	return <InstanceBody view={view} />;
}

function InstanceBody({ view }: { view: InstanceStatusView }) {
	return (
		<div className="space-y-6">
			<HostNotice view={view} />
			{view.host ? <AlertsCard state={view.host} /> : null}
			<div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
				<VersionCard view={view} />
				<MigrationsCard view={view} />
				<BackupCard state={view.host} />
				<MonitoringCard state={view.host} />
			</div>
			{view.host ? (
				<>
					<ChecksCard state={view.host} />
					<div className="grid gap-6 lg:grid-cols-2">
						<CertificatesCard state={view.host} />
						<DisksCard state={view.host} />
					</div>
				</>
			) : null}
			<GoLiveCard report={view.goLive} />
		</div>
	);
}

function Notice({ tone, title, children }: { tone: "warn" | "info"; title: string; children: ReactNode }) {
	return (
		<div
			role="status"
			className={cn(
				"rounded-lg border p-4 text-sm",
				tone === "warn" ? "border-amber-300 bg-amber-50 text-amber-950" : "border-slate-200 bg-slate-50 text-slate-800",
			)}
		>
			<p className="flex items-center gap-2 font-medium">
				{tone === "warn" ? <IconAlertTriangle className="size-4" aria-hidden /> : null}
				{title}
			</p>
			<div className="mt-1 space-y-1">{children}</div>
		</div>
	);
}

function HostNotice({ view }: { view: InstanceStatusView }) {
	if (view.hostProblem === "missing") {
		return (
			<Notice tone="info" title={tl("Aucun état du serveur pour l’instant", "No Server State Yet")}>
				<p>
					{tl(
						`La supervision n’a encore rien écrit dans ${view.stateDir}. Sur le serveur, lancez « sudo ./deploy/mentazia.sh monitor install », et vérifiez que ce dossier est monté (en lecture seule) dans le conteneur web.`,
						`Monitoring has not written anything to ${view.stateDir} yet. On the server, run “sudo ./deploy/mentazia.sh monitor install”, and check that this folder is mounted (read-only) into the web container.`,
					)}
				</p>
			</Notice>
		);
	}
	if (view.hostProblem === "unreadable") {
		return (
			<Notice tone="warn" title={tl("État du serveur illisible", "Server State Unreadable")}>
				<p>
					{tl(
						`Le fichier state.json de ${view.stateDir} n’a pas pu être lu. Lancez « ${DOCTOR} » sur le serveur : il le réécrit.`,
						`state.json in ${view.stateDir} could not be read. Run “${DOCTOR}” on the server: it rewrites it.`,
					)}
				</p>
			</Notice>
		);
	}
	if (view.stale && view.host) {
		return (
			<Notice tone="warn" title={tl("État du serveur ancien", "Server State Out of Date")}>
				<p>
					{tl(
						`Dernier passage de la supervision : ${dateTime(view.host.generatedAt)}. Elle devrait passer toutes les 5 minutes : la tâche programmée ou le serveur est peut-être arrêté. Ce qui suit peut ne plus être vrai.`,
						`Monitoring last ran on ${dateTime(view.host.generatedAt)}. It should run every 5 minutes: the scheduled task or the server may have stopped. What follows may no longer be true.`,
					)}
				</p>
			</Notice>
		);
	}
	return null;
}

function alertsDescription(state: HostState, count: number): string {
	if (count === 0) {
		return tl(
			`Aucune alerte au dernier passage (${dateTime(state.generatedAt)}).`,
			`No alert at the last run (${dateTime(state.generatedAt)}).`,
		);
	}
	if (!state.monitor.alertingSince) {
		return tl(
			"Pas encore signalées par e-mail : une alerte part quand un état se confirme sur deux passages.",
			"Not e-mailed yet: an alert goes out once a state holds for two runs.",
		);
	}
	return tl(
		`Signalées depuis le ${dateTime(state.monitor.alertingSince)} ; e-mail envoyé le ${dateTime(state.monitor.notifiedAt)}.`,
		`Reported since ${dateTime(state.monitor.alertingSince)}; e-mail sent on ${dateTime(state.monitor.notifiedAt)}.`,
	);
}

function AlertsCard({ state }: { state: HostState }) {
	const alerts = currentAlerts(state);
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Alertes en Cours", "Current Alerts")}</CardTitle>
				<CardDescription>{alertsDescription(state, alerts.length)}</CardDescription>
			</CardHeader>
			{alerts.length > 0 ? (
				<CardContent>
					<ul className="space-y-3">
						{alerts.map((check) => (
							<li key={check.id} className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-3">
								<CheckStatusBadge status={hostStatus(check.status)} />
								<p className="text-sm">
									<span className="font-medium">{check.label}</span>
									<span className="text-muted-foreground"> — {check.detail}</span>
								</p>
							</li>
						))}
					</ul>
				</CardContent>
			) : null}
		</Card>
	);
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="flex justify-between gap-3 text-sm">
			<dt className="text-muted-foreground">{label}</dt>
			<dd className="text-right font-medium">{children}</dd>
		</div>
	);
}

function SummaryCard({ title, children }: { title: string; children: ReactNode }) {
	return (
		<Card>
			<CardHeader className="pb-2">
				<CardTitle className="text-base">{title}</CardTitle>
			</CardHeader>
			<CardContent>
				<dl className="space-y-2">{children}</dl>
			</CardContent>
		</Card>
	);
}

function VersionCard({ view }: { view: InstanceStatusView }) {
	const host = view.host?.version;
	const newer =
		host?.available && host.current && host.available !== host.current && !host.current.startsWith("source");
	return (
		<SummaryCard title={tl("Version", "Version")}>
			<Fact label={tl("En service", "Running")}>{host?.current ?? view.app.version}</Fact>
			<Fact label={tl("Disponible", "Available")}>
				{host?.available ?? "—"}
				{newer ? (
					<span className="block text-xs font-normal text-amber-800">
						{tl("Mise à jour possible", "Update Available")}
					</span>
				) : null}
			</Fact>
			<Fact label={tl("En service depuis", "Running Since")}>
				<Time value={host?.runningSince} />
			</Fact>
			<Fact label={tl("Code de l’application", "Application Build")}>{view.app.version}</Fact>
		</SummaryCard>
	);
}

function maintenanceLabel(active: boolean | null | undefined): string {
	if (active == null) return "—";
	return active ? tl("Activée", "On") : tl("Désactivée", "Off");
}

function roleLabel(superuser: boolean | null | undefined): string {
	if (superuser == null) return "—";
	return superuser ? tl("Superutilisateur (à restreindre)", "Superuser (Restrict It)") : tl("Restreint", "Restricted");
}

function MigrationsCard({ view }: { view: InstanceStatusView }) {
	const facts = view.app.facts;
	const pending = view.host?.migrations.pending;
	return (
		<SummaryCard title={tl("Base de Données", "Database")}>
			<Fact label={tl("Migrations appliquées", "Migrations Applied")}>{facts?.migrationsApplied ?? "—"}</Fact>
			<Fact label={tl("Migrations en attente", "Pending Migrations")}>{pending ?? "—"}</Fact>
			<Fact label={tl("Dernière tâche de fond", "Last Background Job")}>
				<Time value={facts?.workerLastJobAt} />
			</Fact>
			<Fact label={tl("Rôle de l’application", "Application Role")}>{roleLabel(facts?.databaseSuperuser)}</Fact>
			<Fact label={tl("Maintenance", "Maintenance")}>{maintenanceLabel(facts?.maintenance)}</Fact>
		</SummaryCard>
	);
}

function verifyLabel(ok: boolean | null | undefined): string {
	if (ok === true) return tl("Réussie", "Passed");
	if (ok === false) return tl("En échec", "Failed");
	return "—";
}

function BackupCard({ state }: { state: HostState | null }) {
	return (
		<SummaryCard title={tl("Sauvegardes", "Backups")}>
			<Fact label={tl("Dernière réussie", "Last Successful")}>
				<Time value={state?.backup.lastOkAt} />
			</Fact>
			<Fact label={tl("Dernière vérification", "Last Verification")}>
				<Time value={state?.backup.verifiedAt} />
			</Fact>
			<Fact label={tl("Résultat", "Result")}>{verifyLabel(state?.backup.verifyOk)}</Fact>
		</SummaryCard>
	);
}

type MonitorState = HostState["monitor"] | undefined;

function scheduledLabel(monitor: MonitorState): string {
	if (!monitor) return "—";
	return monitor.scheduled ? tl("Oui", "Yes") : tl("Non programmée", "Not Scheduled");
}

function pingLabel(monitor: MonitorState): string {
	if (!monitor) return "—";
	if (!monitor.pingConfigured) return tl("Non configuré", "Not Configured");
	if (!monitor.lastPingAt) return tl("Pas encore envoyé", "Not Sent Yet");
	return `HTTP ${monitor.lastPingCode ?? "?"} · ${dateTime(monitor.lastPingAt)}`;
}

function MonitoringCard({ state }: { state: HostState | null }) {
	const monitor = state?.monitor;
	return (
		<SummaryCard title={tl("Supervision", "Monitoring")}>
			<Fact label={tl("Dernier passage", "Last Run")}>
				<Time value={state?.generatedAt} />
			</Fact>
			<Fact label={tl("Toutes les 5 minutes", "Every 5 Minutes")}>{scheduledLabel(monitor)}</Fact>
			<Fact label={tl("Ping externe", "External Ping")}>{pingLabel(monitor)}</Fact>
		</SummaryCard>
	);
}

function ChecksCard({ state }: { state: HostState }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Services et Ressources", "Services and Resources")}</CardTitle>
				<CardDescription>
					{tl(`Relevé le ${dateTime(state.generatedAt)}.`, `Recorded on ${dateTime(state.generatedAt)}.`)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{tl("Point", "Check")}</TableHead>
							<TableHead>{tl("État", "Status")}</TableHead>
							<TableHead>{tl("Détail", "Detail")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{state.checks.map((check) => (
							<TableRow key={check.id}>
								<TableCell className="align-top font-medium">{check.label}</TableCell>
								<TableCell className="align-top">
									<CheckStatusBadge status={hostStatus(check.status)} />
								</TableCell>
								<TableCell className="max-w-xl align-top text-sm break-words">{check.detail}</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			</CardContent>
		</Card>
	);
}

function CertificatesCard({ state }: { state: HostState }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Certificats HTTPS", "HTTPS Certificates")}</CardTitle>
				<CardDescription>
					{tl(
						"Renouvelés automatiquement par Let’s Encrypt environ 30 jours avant leur fin.",
						"Renewed automatically by Let’s Encrypt about 30 days before they end.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{tl("Nom", "Name")}</TableHead>
							<TableHead>{tl("Expire le", "Expires On")}</TableHead>
							<TableHead className="text-right">{tl("Jours restants", "Days Left")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{state.certificates.map((certificate) => (
							<TableRow key={certificate.host}>
								<TableCell className="font-medium">{certificate.host}</TableCell>
								<TableCell>
									{certificate.expiresAt ? <Time value={certificate.expiresAt} /> : tl("Illisible", "Unreadable")}
								</TableCell>
								<TableCell className="text-right tabular-nums">{certificate.daysLeft ?? "—"}</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			</CardContent>
		</Card>
	);
}

function DisksCard({ state }: { state: HostState }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Disque", "Disk")}</CardTitle>
				<CardDescription>
					{tl("Alerte à 80 %, échec à 90 % (espace ou inodes).", "Warning at 80%, failure at 90% (space or inodes).")}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{tl("Point de montage", "Mount Point")}</TableHead>
							<TableHead className="text-right">{tl("Espace utilisé", "Space Used")}</TableHead>
							<TableHead className="text-right">{tl("Inodes utilisés", "Inodes Used")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{state.disks.map((disk) => (
							<TableRow key={disk.mount}>
								<TableCell className="font-medium">{disk.mount}</TableCell>
								<TableCell className="text-right tabular-nums">
									{disk.usedPercent == null ? "—" : `${disk.usedPercent} %`}
								</TableCell>
								<TableCell className="text-right tabular-nums">
									{disk.inodesPercent == null ? "—" : `${disk.inodesPercent} %`}
								</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			</CardContent>
		</Card>
	);
}

type GoLiveStatus = GoLiveReport["items"][number]["status"];

const GO_LIVE_STYLE: Record<GoLiveStatus, { icon: typeof IconCircleCheck; tone: string }> = {
	ok: { icon: IconCircleCheck, tone: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
	todo: { icon: IconSquare, tone: "bg-amber-50 text-amber-900 ring-amber-200" },
	blocker: { icon: IconBan, tone: "bg-red-50 text-red-800 ring-red-200" },
};

function goLiveLabel(status: GoLiveStatus): string {
	if (status === "ok") return tl("OK", "OK");
	if (status === "todo") return tl("À faire", "To Do");
	return tl("Bloquant", "Blocking");
}

function GoLiveBadge({ status }: { status: GoLiveStatus }) {
	const { icon: Icon, tone } = GO_LIVE_STYLE[status];
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
				tone,
			)}
		>
			<Icon className="size-3.5" aria-hidden />
			{goLiveLabel(status)}
		</span>
	);
}

function GoLiveCard({ report }: { report: GoLiveReport | null }) {
	const open = report?.items.filter((item) => item.status !== "ok") ?? [];
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Mise en Service", "Go-Live")}</CardTitle>
				<CardDescription>
					{report
						? tl(
								`Dernier rapport le ${dateTime(report.generatedAt)} : ${report.counts.ok} OK, ${report.counts.todo} à faire, ${report.counts.blocker} bloquant(s). Fichier ${report.report} sur le serveur.`,
								`Last report on ${dateTime(report.generatedAt)}: ${report.counts.ok} OK, ${report.counts.todo} to do, ${report.counts.blocker} blocking. File ${report.report} on the server.`,
							)
						: tl(
								"Aucun rapport : lancez « sudo ./deploy/mentazia.sh go-live » sur le serveur.",
								"No report yet: run “sudo ./deploy/mentazia.sh go-live” on the server.",
							)}
				</CardDescription>
			</CardHeader>
			{report && open.length > 0 ? (
				<CardContent>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("État", "Status")}</TableHead>
								<TableHead>{tl("Point", "Item")}</TableHead>
								<TableHead>{tl("Que faire", "What to Do")}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{open.map((item) => (
								<TableRow key={item.id}>
									<TableCell className="align-top">
										<GoLiveBadge status={item.status} />
									</TableCell>
									<TableCell className="align-top text-sm">
										<p className="font-medium">{item.title}</p>
										<p className="text-muted-foreground">{item.detail}</p>
									</TableCell>
									<TableCell className="max-w-md align-top text-sm break-words">
										{item.action ? <code className="text-xs whitespace-pre-wrap">{item.action}</code> : "—"}
									</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				</CardContent>
			) : null}
		</Card>
	);
}
